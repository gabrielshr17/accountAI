import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import yauzl from "yauzl";
import { BATCH_SIZE, HEADERS_TIMEOUT_MS, MAX_SKIPPED_RATIO, MAX_TXT_BYTES, MAX_ZIP_BYTES, MIN_ROWS, PADRON_URL, TOTAL_TIMEOUT_MS } from "./padronConfig";
import { parsePadronLine } from "./parsePadronLine";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = DatabaseSyncType;

export interface PadronMeta {
  file: string;
  etag: string | null;
  lastModified: string | null;
  importedAt: number;
  checkedAt: number;
  rows: number;
  skipped: number;
}

export interface ZipEntry {
  stream: NodeJS.ReadableStream;
  size: number;
  close: () => void;
}

export type OpenZipEntry = (zipPath: string) => Promise<ZipEntry>;

export interface ImporterDeps {
  fetchImpl: typeof fetch;
  now: () => number;
  dataDir: string;
  minRows?: number;
  openZipEntry?: OpenZipEntry;
  url?: string;
}

export type RefreshOutcome = { kind: "not_modified" } | { kind: "unchanged" } | { kind: "imported"; meta: PadronMeta };

export class PadronImportError extends Error {
  constructor(
    message: string,
    public reason: string,
  ) {
    super(message);
  }
}

export function openZipEntryWithYauzl(zipPath: string): Promise<ZipEntry> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false }, (openError, zip) => {
      if (openError || !zip) {
        reject(new PadronImportError("zip unreadable", "zip_unreadable"));
        return;
      }
      const texts: yauzl.Entry[] = [];
      zip.on("entry", (entry: yauzl.Entry) => {
        if (/\.txt$/i.test(entry.fileName)) texts.push(entry);
        zip.readEntry();
      });
      zip.on("error", () => reject(new PadronImportError("zip unreadable", "zip_unreadable")));
      zip.on("end", () => {
        const only = texts[0];
        if (texts.length !== 1 || !only) {
          zip.close();
          reject(new PadronImportError("zip must contain exactly one txt entry", "zip_entries"));
          return;
        }
        if (only.uncompressedSize > MAX_TXT_BYTES) {
          zip.close();
          reject(new PadronImportError("txt entry too large", "txt_too_large"));
          return;
        }
        zip.openReadStream(only, (streamError, stream) => {
          if (streamError || !stream) {
            zip.close();
            reject(new PadronImportError("zip entry unreadable", "zip_unreadable"));
            return;
          }
          resolve({ stream, size: only.uncompressedSize, close: () => zip.close() });
        });
      });
      zip.readEntry();
    });
  });
}

function limitBytes(max: number, reason: string): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen > max) callback(new PadronImportError("size limit exceeded", reason));
      else callback(null, chunk);
    },
  });
}

function createGenerationDb(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE padron (id TEXT PRIMARY KEY, name TEXT NOT NULL, activity TEXT NOT NULL, estado TEXT NOT NULL) WITHOUT ROWID");
  return db;
}

async function importText(entry: ZipEntry, db: DatabaseSync): Promise<{ rows: number; skipped: number; lines: number }> {
  const insert = db.prepare("INSERT OR REPLACE INTO padron (id, name, activity, estado) VALUES (?, ?, ?, ?)");
  const decoder = new TextDecoder("latin1");
  let parsed = 0;
  let skipped = 0;
  let pending = 0;
  let carry = "";
  let bytes = 0;

  const flush = async (): Promise<void> => {
    db.exec("COMMIT");
    pending = 0;
    await new Promise<void>((resolve) => setImmediate(resolve));
    db.exec("BEGIN");
  };

  const handleLine = async (line: string): Promise<void> => {
    const record = parsePadronLine(line);
    if (!record) {
      skipped += 1;
      return;
    }
    insert.run(record.id, record.name, record.activity, record.estado);
    parsed += 1;
    pending += 1;
    if (pending >= BATCH_SIZE) await flush();
  };

  db.exec("BEGIN");
  try {
    for await (const chunk of entry.stream as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > MAX_TXT_BYTES) throw new PadronImportError("txt entry too large", "txt_too_large");
      carry += decoder.decode(chunk, { stream: true });
      const lines = carry.split("\n");
      carry = lines.pop() ?? "";
      for (const raw of lines) await handleLine(raw.endsWith("\r") ? raw.slice(0, -1) : raw);
    }
    carry += decoder.decode();
    if (carry !== "") await handleLine(carry.endsWith("\r") ? carry.slice(0, -1) : carry);
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch (rollbackError) {
      console.error("padron rollback failed", { reason: rollbackError instanceof Error ? rollbackError.name : "unknown" });
    }
    throw error;
  }
  const counted = db.prepare("SELECT COUNT(*) AS n FROM padron").get() as { n: number };
  return { rows: counted.n, skipped, lines: parsed + skipped };
}

function discard(...files: string[]): void {
  for (const file of files) fs.rmSync(file, { force: true });
}

export async function refreshPadron(deps: ImporterDeps, current: PadronMeta | null): Promise<RefreshOutcome> {
  const { fetchImpl, now, dataDir } = deps;
  const minRows = deps.minRows ?? MIN_ROWS;
  const openEntry = deps.openZipEntry ?? openZipEntryWithYauzl;
  const dir = path.join(dataDir, "padron");
  fs.mkdirSync(dir, { recursive: true });

  const headers: Record<string, string> = {};
  if (current?.etag) headers["If-None-Match"] = current.etag;
  if (current?.lastModified) headers["If-Modified-Since"] = current.lastModified;

  const headersTimer = new AbortController();
  const timer = setTimeout(() => headersTimer.abort(), HEADERS_TIMEOUT_MS);
  const signal = AbortSignal.any([headersTimer.signal, AbortSignal.timeout(TOTAL_TIMEOUT_MS)]);
  let response: Response;
  try {
    response = await fetchImpl(deps.url ?? PADRON_URL, { headers, cache: "no-store", signal });
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 304) {
    await response.body?.cancel();
    return { kind: "not_modified" };
  }
  if (!response.ok || !response.body) throw new PadronImportError(`unexpected status ${response.status}`, `status_${response.status}`);

  const etag = response.headers.get("etag");
  const lastModified = response.headers.get("last-modified");
  const sameEtag = etag !== null && etag === current?.etag;
  const sameModified = etag === null && lastModified !== null && lastModified === current?.lastModified;
  if (current && (sameEtag || sameModified)) {
    await response.body.cancel();
    return { kind: "unchanged" };
  }
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_ZIP_BYTES) {
    await response.body.cancel();
    throw new PadronImportError("zip too large", "zip_too_large");
  }

  const stamp = now();
  const zipPath = path.join(dir, `padron-${stamp}.zip.tmp`);
  const dbFile = `padron-${stamp}.db`;
  const dbPath = path.join(dir, dbFile);
  let entry: ZipEntry | null = null;
  let db: DatabaseSync | null = null;
  try {
    await pipeline(Readable.fromWeb(response.body as never), limitBytes(MAX_ZIP_BYTES, "zip_too_large"), fs.createWriteStream(zipPath, { mode: 0o600 }));
    entry = await openEntry(zipPath);
    db = createGenerationDb(dbPath);
    const started = Date.now();
    const { rows, skipped, lines: total } = await importText(entry, db);
    if (rows < minRows) throw new PadronImportError("too few rows", "too_few_rows");
    if (total > 0 && skipped / total > MAX_SKIPPED_RATIO) throw new PadronImportError("too many skipped lines", "too_many_skipped");
    db.close();
    db = null;
    fs.chmodSync(dbPath, 0o600);
    console.info("padron imported", { rows, skipped, ms: Date.now() - started });
    return { kind: "imported", meta: { file: dbFile, etag, lastModified, importedAt: stamp, checkedAt: stamp, rows, skipped } };
  } catch (error) {
    try {
      db?.close();
    } catch (closeError) {
      console.error("padron close failed", { reason: closeError instanceof Error ? closeError.name : "unknown" });
    }
    discard(dbPath, `${dbPath}-journal`, `${dbPath}-wal`, `${dbPath}-shm`);
    throw error;
  } finally {
    entry?.close();
    discard(zipPath);
  }
}
