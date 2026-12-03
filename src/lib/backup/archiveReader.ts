import fs from "node:fs";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import { ServiceError } from "../serviceError";
import { MAX_DB_BYTES, MAX_ENTRIES, MAX_MANIFEST_BYTES, MAX_TOTAL_UNCOMPRESSED_BYTES, MAX_UPLOAD_ENTRY_BYTES } from "./backupConfig";
import { classifyEntry, foldEntryName, type EntryKind } from "./entryName";
import { sha256Tap } from "./hashStream";

const NOT_ALLOWED = "El respaldo contiene entradas no permitidas";

const TOO_MANY = "El respaldo tiene demasiadas entradas";

const TOO_BIG = "El respaldo contiene archivos demasiado grandes";

const MISSING = "Falta accountai.db o manifest.json en el respaldo";

const NOT_ARCHIVE = "El archivo no es un respaldo de AccountAI";

const DAMAGED = "El respaldo está dañado";

const BAD_MANIFEST = "El manifiesto del respaldo no es válido";

const SYMLINK = 0o120000;

const FILE_TYPE_MASK = 0o170000;

export interface ArchiveEntry {
  name: string;
  size: number;
  kind: EntryKind;
  method: number;
}

export interface OpenedArchive {
  entries: ArchiveEntry[];
  readManifest: () => Promise<unknown>;
  extractEntry: (name: string, destination: string) => Promise<{ sha256: string; bytes: number }>;
  close: () => void;
}

function capFor(kind: EntryKind): number {
  if (kind.kind === "db") return MAX_DB_BYTES;
  if (kind.kind === "manifest") return MAX_MANIFEST_BYTES;
  return MAX_UPLOAD_ENTRY_BYTES;
}

function refuse(message: string): ServiceError {
  return new ServiceError(message, 400);
}

export function openArchive(zipPath: string): Promise<OpenedArchive> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true }, (openError, zip) => {
      if (openError || !zip) {
        reject(refuse(NOT_ARCHIVE));
        return;
      }
      if (zip.entryCount > MAX_ENTRIES) {
        zip.close();
        reject(refuse(TOO_MANY));
        return;
      }
      const entries: ArchiveEntry[] = [];
      const raw = new Map<string, yauzl.Entry>();
      const seen = new Set<string>();
      let total = 0;
      let settled = false;
      const fail = (message: string): void => {
        if (settled) return;
        settled = true;
        zip.close();
        reject(refuse(message));
      };
      zip.on("error", () => fail(NOT_ALLOWED));
      zip.on("entry", (entry: yauzl.Entry) => {
        const kind = classifyEntry(entry.fileName);
        if (!kind) return fail(NOT_ALLOWED);
        if (entry.isEncrypted() || (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)) return fail(NOT_ALLOWED);
        if (((entry.externalFileAttributes >>> 16) & FILE_TYPE_MASK) === SYMLINK) return fail(NOT_ALLOWED);
        const folded = foldEntryName(entry.fileName);
        if (seen.has(folded)) return fail(NOT_ALLOWED);
        seen.add(folded);
        total += entry.uncompressedSize;
        if (entry.uncompressedSize > capFor(kind) || total > MAX_TOTAL_UNCOMPRESSED_BYTES) return fail(TOO_BIG);
        entries.push({ name: entry.fileName, size: entry.uncompressedSize, kind, method: entry.compressionMethod });
        raw.set(entry.fileName, entry);
        zip.readEntry();
      });
      zip.on("end", () => {
        if (settled) return;
        const hasDb = entries.some((entry) => entry.kind.kind === "db");
        const hasManifest = entries.some((entry) => entry.kind.kind === "manifest");
        if (!hasDb || !hasManifest) return fail(MISSING);
        settled = true;
        resolve({
          entries,
          close: () => zip.close(),
          readManifest: () => readManifest(zip, raw.get("manifest.json")),
          extractEntry: (name, destination) => extractEntry(zip, raw.get(name), destination),
        });
      });
      zip.readEntry();
    });
  });
}

function openStream(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) reject(refuse(DAMAGED));
      else resolve(stream);
    });
  });
}

async function readManifest(zip: yauzl.ZipFile, entry: yauzl.Entry | undefined): Promise<unknown> {
  if (!entry) throw refuse(MISSING);
  const stream = await openStream(zip, entry);
  const parts: Buffer[] = [];
  let length = 0;
  try {
    await pipeline(
      stream,
      new Writable({
        write(chunk: Buffer, _encoding, callback) {
          length += chunk.length;
          if (length > MAX_MANIFEST_BYTES) callback(refuse(TOO_BIG));
          else {
            parts.push(chunk);
            callback();
          }
        },
      }),
    );
  } catch (error) {
    throw error instanceof ServiceError ? error : refuse(DAMAGED);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
  } catch {
    throw refuse(BAD_MANIFEST);
  }
}

async function extractEntry(zip: yauzl.ZipFile, entry: yauzl.Entry | undefined, destination: string): Promise<{ sha256: string; bytes: number }> {
  if (!entry) throw refuse(DAMAGED);
  const stream = await openStream(zip, entry);
  const tap = sha256Tap(entry.uncompressedSize);
  try {
    await pipeline(stream, tap.stream, fs.createWriteStream(destination, { flags: "wx", mode: 0o600 }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") fs.rmSync(destination, { force: true });
    if ((error as NodeJS.ErrnoException).code === "LIMIT") throw refuse(TOO_BIG);
    throw refuse(DAMAGED);
  }
  return { sha256: tap.digest(), bytes: tap.bytes() };
}
