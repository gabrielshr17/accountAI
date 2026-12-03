import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Writable } from "node:stream";
import { recordAudit } from "../audit";
import { SCHEMA_VERSION, getDataDir, getDb, getUploadDir } from "../db";
import { ServiceError } from "../serviceError";
import { EXPORT_READY_MS, MAX_ARCHIVE_BYTES, MAX_DB_BYTES, MAX_ENTRIES, MAX_TOTAL_UNCOMPRESSED_BYTES, MAX_UPLOAD_ENTRY_BYTES, OPERATION_IDLE_MS } from "./backupConfig";
import { isValidStoredName } from "./entryName";
import { buildManifest, type ManifestTables } from "./manifest";
import { acquireOperation, findOperation, releaseOperation, touchOperation, type Operation } from "./operation";
import { PassphraseError, assertPassphrase, createEncryptStream } from "./passphraseStream";
import { writeZip, type ArchiveFile } from "./zipWriter";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

const MIB = 1024 * 1024;

const FAILED = "No se pudo generar el respaldo";

const DISK_FULL = "No hay espacio suficiente en el disco para generar el respaldo";

export interface BackupOwner {
  id: string;
  email: string;
}

export interface ExportHooks {
  afterSnapshot?: () => void | Promise<void>;
  afterList?: () => void | Promise<void>;
}

export interface ExportLimits {
  maxDbBytes: number;
  maxEntries: number;
  maxArchiveBytes: number;
  maxTotalBytes: number;
  maxUploadBytes: number;
}

const TOO_BIG = "Los datos superan el tamaño que esta aplicación puede restaurar; no confíe en este respaldo y contacte a soporte";

export interface ExportDeps {
  now?: () => Date;
  limits?: Partial<ExportLimits>;
  statfs?: (dir: string) => Promise<{ bavail: number; bsize: number }>;
  hooks?: ExportHooks;
}

interface ExportFiles {
  zipPath: string;
  snapshotPath: string;
  filename: string;
  abort: () => void;
}

const exportFiles = new Map<string, ExportFiles>();

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function archiveFilename(at: Date, protectedArchive: boolean): string {
  const date = `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`;
  const time = `${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`;
  return `accountai-backup-${date}-${time}.${protectedArchive ? "aibk" : "zip"}`;
}

function megabytes(bytes: number): number {
  return Math.ceil(bytes / MIB);
}

interface UploadListing {
  names: { name: string; size: number }[];
  skipped: number;
}

async function listUploads(uploadDir: string): Promise<UploadListing> {
  const names: { name: string; size: number }[] = [];
  let skipped = 0;
  let dirents: fs.Dirent[] = [];
  try {
    dirents = await fs.promises.readdir(uploadDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  for (const dirent of dirents) {
    if (!dirent.isFile() || !isValidStoredName(dirent.name)) {
      skipped += 1;
      continue;
    }
    try {
      names.push({ name: dirent.name, size: (await fs.promises.stat(path.join(uploadDir, dirent.name))).size });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      skipped += 1;
    }
  }
  names.sort((a, b) => a.name.localeCompare(b.name));
  return { names, skipped };
}

function sqlPath(file: string): string {
  return file.replace(/'/g, "''");
}

function createSnapshot(snapshotPath: string): void {
  getDb().exec(`VACUUM INTO '${sqlPath(snapshotPath)}'`);
  const copy = new DatabaseSync(snapshotPath);
  try {
    copy.exec("DELETE FROM sessions");
    copy.exec("VACUUM");
    copy.exec("PRAGMA journal_mode = DELETE");
    copy.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  } finally {
    copy.close();
  }
}

function readSnapshot(snapshotPath: string): { tables: ManifestTables; referenced: string[]; unreadable: number } {
  const db = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    const count = (table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    const tables: ManifestTables = {
      clients: count("clients"),
      users: count("users"),
      audit_log: count("audit_log"),
      client_assignments: count("client_assignments"),
      compliance_records: count("compliance_records"),
    };
    const referenced = new Set<string>();
    let unreadable = 0;
    for (const row of db.prepare("SELECT data FROM clients").all() as { data: string }[]) {
      let data: { attachments?: { storedName?: unknown }[]; certificateFile?: { storedName?: unknown } | null };
      try {
        data = JSON.parse(row.data) as typeof data;
      } catch {
        unreadable += 1;
        continue;
      }
      for (const attachment of data.attachments ?? []) if (typeof attachment.storedName === "string") referenced.add(attachment.storedName);
      if (typeof data.certificateFile?.storedName === "string") referenced.add(data.certificateFile.storedName);
    }
    return { tables, referenced: [...referenced], unreadable };
  } finally {
    db.close();
  }
}

async function defaultStatfs(dir: string): Promise<{ bavail: number; bsize: number }> {
  const stats = await fs.promises.statfs(dir);
  return { bavail: Number(stats.bavail), bsize: Number(stats.bsize) };
}

function removeFiles(...files: string[]): void {
  for (const file of files) fs.rmSync(file, { force: true });
}

async function build(op: Operation, files: ExportFiles, owner: BackupOwner, passphrase: string | undefined, deps: ExportDeps, uploadDir: string): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const started = Date.now();
  op.phase = "Preparando la base de datos";
  createSnapshot(files.snapshotPath);
  const { tables, referenced, unreadable } = readSnapshot(files.snapshotPath);
  if (unreadable > 0) console.error("backup export found unreadable clients", { count: unreadable });
  const alive = (): boolean => op.state === "preparing";
  const discard = (): void => removeFiles(files.zipPath, files.snapshotPath);
  await deps.hooks?.afterSnapshot?.();
  if (!alive()) return discard();
  op.phase = "Revisando documentos";
  const listing = await listUploads(uploadDir);
  await deps.hooks?.afterList?.();
  if (!alive()) return discard();
  const snapshotSize = fs.statSync(files.snapshotPath).size;
  const uploadBytes = listing.names.reduce((sum, item) => sum + item.size, 0);
  const limits: ExportLimits = {
    maxDbBytes: MAX_DB_BYTES,
    maxEntries: MAX_ENTRIES,
    maxArchiveBytes: MAX_ARCHIVE_BYTES,
    maxTotalBytes: MAX_TOTAL_UNCOMPRESSED_BYTES,
    maxUploadBytes: MAX_UPLOAD_ENTRY_BYTES,
    ...deps.limits,
  };
  if (
    snapshotSize > limits.maxDbBytes ||
    listing.names.length + 2 > limits.maxEntries ||
    snapshotSize + uploadBytes > Math.min(limits.maxArchiveBytes, limits.maxTotalBytes) ||
    listing.names.some((item) => item.size > limits.maxUploadBytes)
  ) {
    throw new ServiceError(TOO_BIG, 413);
  }
  op.bytesTotal = snapshotSize + uploadBytes;
  const archiveFiles: ArchiveFile[] = [
    { name: "accountai.db", method: "deflate", open: async () => fs.createReadStream(files.snapshotPath) },
    ...listing.names.map((item): ArchiveFile => ({
      name: `uploads/${item.name}`,
      method: "store",
      open: async () => {
        try {
          const handle = await fs.promises.open(path.join(uploadDir, item.name), "r");
          return handle.createReadStream();
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw error;
        }
      },
    })),
  ];
  op.phase = "Agregando documentos";
  const fileStream = fs.createWriteStream(files.zipPath, { mode: 0o600 });
  let target: Writable = fileStream;
  let sealed: Promise<void> = Promise.resolve();
  if (passphrase !== undefined) {
    const encrypt = createEncryptStream(passphrase);
    sealed = pipeline(encrypt, fileStream);
    sealed.catch(() => undefined);
    target = encrypt;
  }
  const abort = (): void => {
    target.destroy();
    fileStream.destroy();
  };
  files.abort = abort;
  const result = await writeZip(
    target,
    archiveFiles,
    (entries, skipped) =>
      Buffer.from(JSON.stringify(buildManifest({ schemaVersion: SCHEMA_VERSION, createdAt: now(), tables, skippedFiles: listing.skipped + skipped.length, entries }))),
    (entry) => {
      op.bytesDone += entry.size;
    },
  );
  if (!alive()) return discard();
  op.phase = "Finalizando";
  await sealed;
  if (passphrase === undefined) await new Promise<void>((resolve) => (fileStream.writableFinished ? resolve() : fileStream.once("finish", () => resolve())));
  if (!alive()) return discard();
  const size = fs.statSync(files.zipPath).size;
  removeFiles(files.snapshotPath);
  const written = new Set(result.entries.map((entry) => entry.name));
  const missingReferenced = referenced.filter((name) => !written.has(`uploads/${name}`)).length;
  const uploads = result.entries.filter((entry) => entry.name.startsWith("uploads/")).length;
  const skipped = listing.skipped + result.skipped.length;
  recordAudit(
    owner,
    "backup.export",
    "backup",
    op.id,
    `entries=${result.entries.length + 1} uploads=${uploads} archiveBytes=${size} passphrase=${passphrase === undefined ? "no" : "yes"} skipped=${skipped} missingReferenced=${missingReferenced}`,
  );
  console.info("backup exported", { entries: result.entries.length + 1, bytes: size, ms: Date.now() - started });
  op.result = { size, filename: files.filename, passphrase: passphrase !== undefined, uploads, skipped, missingReferenced };
  op.bytesDone = op.bytesTotal;
  op.phase = "Listo";
  op.state = "ready";
  touchOperation(op, now().getTime(), EXPORT_READY_MS);
}

export async function startExport(owner: BackupOwner, options: { passphrase?: string }, deps: ExportDeps = {}): Promise<{ operationId: string }> {
  const now = deps.now ?? (() => new Date());
  getDb();
  if (options.passphrase !== undefined) {
    try {
      assertPassphrase(options.passphrase);
    } catch (error) {
      if (error instanceof PassphraseError) throw new ServiceError(error.message, 400);
      throw error;
    }
  }
  const dataDir = getDataDir();
  const tmpDir = path.join(dataDir, "tmp");
  const uploadDir = getUploadDir();
  const cleanupPaths: string[] = [];
  const op = await acquireOperation({
    kind: "export",
    ownerId: owner.id,
    now: now().getTime(),
    ttlMs: OPERATION_IDLE_MS,
    cleanup: async () => {
      exportFiles.get(op.id)?.abort();
      exportFiles.delete(op.id);
      removeFiles(...cleanupPaths);
    },
  });
  try {
    const statfs = deps.statfs ?? defaultStatfs;
    const listing = await listUploads(uploadDir);
    const dbBytes = [path.join(dataDir, "accountai.db"), path.join(dataDir, "accountai.db-wal")].reduce((sum, file) => sum + (fs.existsSync(file) ? fs.statSync(file).size : 0), 0);
    const needed = Math.ceil(1.1 * (dbBytes + listing.names.reduce((sum, item) => sum + item.size, 0))) + 16 * MIB;
    fs.mkdirSync(dataDir, { recursive: true });
    const free = await statfs(dataDir);
    const available = free.bavail * free.bsize;
    if (available < needed) throw new ServiceError(`${DISK_FULL} (se necesitan ${megabytes(needed)} MB y hay ${Math.floor(available / MIB)} MB libres)`, 507);
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
  } catch (error) {
    await releaseOperation(op.id, "failed");
    throw error;
  }
  const files: ExportFiles = {
    zipPath: path.join(tmpDir, `export-${op.id}.zip`),
    snapshotPath: path.join(tmpDir, `export-${op.id}.db`),
    filename: archiveFilename(now(), options.passphrase !== undefined),
    abort: () => undefined,
  };
  cleanupPaths.push(files.zipPath, files.snapshotPath);
  exportFiles.set(op.id, files);
  void build(op, files, owner, options.passphrase, deps, uploadDir).catch(async (error: unknown) => {
    if (op.state === "cancelled" || op.state === "expired") return;
    const code = (error as NodeJS.ErrnoException).code;
    console.error("backup export failed", { reason: error instanceof Error ? error.name : "unknown", code });
    op.error = error instanceof ServiceError ? error.message : code === "ENOSPC" ? DISK_FULL : FAILED;
    await releaseOperation(op.id, "failed");
  });
  return { operationId: op.id };
}

export function openExportFile(operationId: string, ownerId: string, nowMs: number): { path: string; size: number; filename: string } | null {
  const op = findExportOperation(operationId, ownerId, nowMs);
  const files = exportFiles.get(operationId);
  if (!op || op.state !== "ready" || !files || !fs.existsSync(files.zipPath)) return null;
  return { path: files.zipPath, size: fs.statSync(files.zipPath).size, filename: files.filename };
}

export async function completeExportDownload(operationId: string): Promise<void> {
  await releaseOperation(operationId, "done");
}

export async function cancelExport(op: Operation): Promise<void> {
  await releaseOperation(op.id, "cancelled");
}

function findExportOperation(id: string, ownerId: string, nowMs: number): Operation | null {
  const op = findOperation(id, ownerId, nowMs);
  return op && op.kind === "export" ? op : null;
}
