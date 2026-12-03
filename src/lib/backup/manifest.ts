import { APP_VERSION } from "../appVersion";
import { encryptText } from "../crypto";
import { ServiceError } from "../serviceError";
import { MAX_DB_BYTES, MAX_ENTRIES, MAX_UPLOAD_ENTRY_BYTES } from "./backupConfig";
import { classifyEntry, foldEntryName } from "./entryName";

export const KEY_CHECK_PLAINTEXT = "accountai-backup-key-check-v1";

export const FORMAT_VERSION = 1;

const NEWER = "El archivo fue creado por una versión más nueva de la aplicación";

const INVALID = "El manifiesto del respaldo no es válido";

const HEX_64 = /^[0-9a-f]{64}$/;

const MAX_VERSION_TEXT = 64;

const MAX_KEY_CHECK_TEXT = 400;

export interface ManifestTables {
  clients: number;
  users: number;
  audit_log: number;
  client_assignments: number;
  compliance_records: number;
}

export interface ManifestEntry {
  name: string;
  size: number;
  sha256: string;
}

export interface BackupManifest {
  formatVersion: 1;
  appVersion: string;
  schemaVersion: number;
  createdAt: string;
  keyCheck: string;
  tables: ManifestTables;
  uploads: { count: number; bytes: number; skippedFiles: number };
  entries: ManifestEntry[];
}

export interface ManifestInput {
  schemaVersion: number;
  createdAt: Date;
  tables: ManifestTables;
  skippedFiles: number;
  entries: ManifestEntry[];
}

const TABLE_KEYS: (keyof ManifestTables)[] = ["clients", "users", "audit_log", "client_assignments", "compliance_records"];

function uploadTotals(entries: ManifestEntry[]): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  for (const entry of entries) {
    if (entry.name.startsWith("uploads/")) {
      count += 1;
      bytes += entry.size;
    }
  }
  return { count, bytes };
}

export function buildManifest(input: ManifestInput): BackupManifest {
  const totals = uploadTotals(input.entries);
  return {
    formatVersion: FORMAT_VERSION,
    appVersion: APP_VERSION,
    schemaVersion: input.schemaVersion,
    createdAt: input.createdAt.toISOString(),
    keyCheck: encryptText(KEY_CHECK_PLAINTEXT),
    tables: { ...input.tables },
    uploads: { count: totals.count, bytes: totals.bytes, skippedFiles: input.skippedFiles },
    entries: input.entries.map((entry) => ({ name: entry.name, size: entry.size, sha256: entry.sha256 })),
  };
}

function invalid(): ServiceError {
  return new ServiceError(INVALID, 400);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}

function parseTables(value: unknown): ManifestTables {
  const record = asRecord(value);
  const tables = {} as ManifestTables;
  for (const key of TABLE_KEYS) {
    const count = record[key];
    if (!isCount(count)) throw invalid();
    tables[key] = count;
  }
  return tables;
}

function parseEntries(value: unknown): ManifestEntry[] {
  if (!Array.isArray(value) || value.length > MAX_ENTRIES) throw invalid();
  const seen = new Set<string>();
  const entries: ManifestEntry[] = [];
  let databases = 0;
  for (const raw of value) {
    const record = asRecord(raw);
    const { name, size, sha256 } = record;
    if (typeof name !== "string" || !isCount(size) || typeof sha256 !== "string" || !HEX_64.test(sha256)) throw invalid();
    const kind = classifyEntry(name);
    if (!kind || kind.kind === "manifest") throw invalid();
    const folded = foldEntryName(name);
    if (seen.has(folded)) throw invalid();
    seen.add(folded);
    if (kind.kind === "db") {
      databases += 1;
      if (size > MAX_DB_BYTES) throw invalid();
    } else if (size > MAX_UPLOAD_ENTRY_BYTES) throw invalid();
    entries.push({ name, size, sha256 });
  }
  if (databases !== 1) throw invalid();
  return entries;
}

export function validateManifest(raw: unknown, maxSchemaVersion: number): BackupManifest {
  const record = asRecord(raw);
  const { formatVersion, schemaVersion, appVersion, createdAt, keyCheck } = record;
  if (typeof formatVersion === "number" && formatVersion > FORMAT_VERSION) throw new ServiceError(NEWER, 400);
  if (formatVersion !== FORMAT_VERSION) throw invalid();
  if (!isCount(schemaVersion)) throw invalid();
  if (schemaVersion > maxSchemaVersion) throw new ServiceError(NEWER, 400);
  if (typeof appVersion !== "string" || appVersion.length > MAX_VERSION_TEXT) throw invalid();
  if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt) throw invalid();
  if (typeof keyCheck !== "string" || !keyCheck.startsWith("enc:v1:") || keyCheck.length > MAX_KEY_CHECK_TEXT) throw invalid();
  const tables = parseTables(record.tables);
  const entries = parseEntries(record.entries);
  const uploads = asRecord(record.uploads);
  const totals = uploadTotals(entries);
  if (!isCount(uploads.count) || !isCount(uploads.bytes) || !isCount(uploads.skippedFiles)) throw invalid();
  if (uploads.count !== totals.count || uploads.bytes !== totals.bytes) throw invalid();
  return {
    formatVersion: FORMAT_VERSION,
    appVersion,
    schemaVersion,
    createdAt,
    keyCheck,
    tables,
    uploads: { count: totals.count, bytes: totals.bytes, skippedFiles: uploads.skippedFiles },
    entries,
  };
}
