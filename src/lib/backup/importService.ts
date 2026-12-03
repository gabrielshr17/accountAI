import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { recordAudit } from "../audit";
import { SCHEMA_VERSION, getDataDir, getDb, getUploadDir } from "../db";
import { ServiceError } from "../serviceError";
import { openArchive } from "./archiveReader";
import { CHUNK_BYTES, MAX_ARCHIVE_BYTES, OPERATION_IDLE_MS } from "./backupConfig";
import { migrateStagedDatabase, validateStagedDatabase } from "./dbValidation";
import type { BackupOwner } from "./exportService";
import { validateManifest, type BackupManifest } from "./manifest";
import { acquireOperation, findOperation, releaseOperation, touchOperation, type Operation } from "./operation";
import { PassphraseError, createDecryptStream, isPassphraseArchive } from "./passphraseStream";

const MIB = 1024 * 1024;

const NOT_FOUND = "Operación no encontrada";

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

const FAILED = "No se pudo validar el respaldo";

const archiveSizes = new Map<string, number>();

export function archiveBytesOf(operationId: string): number {
  return archiveSizes.get(operationId) ?? 0;
}

function declaredBytes(op: Operation): number {
  return archiveSizes.get(op.id) ?? op.bytesTotal;
}

export class ChunkOffsetError extends ServiceError {
  constructor(public received: number) {
    super("El fragmento no coincide con lo recibido hasta ahora", 409);
  }
}

export interface ImportDeps {
  now?: () => Date;
  statfs?: (dir: string) => Promise<{ bavail: number; bsize: number }>;
}

export function importPaths(operationId: string): { root: string; upload: string; archive: string; staging: string; stagedDb: string; stagedUploads: string } {
  const root = path.join(getDataDir(), "tmp", `import-${operationId}`);
  const staging = path.join(root, "staging");
  return {
    root,
    upload: path.join(root, "upload.bin"),
    archive: path.join(root, "archive.zip"),
    staging,
    stagedDb: path.join(staging, "accountai.db"),
    stagedUploads: path.join(staging, "uploads"),
  };
}

async function defaultStatfs(dir: string): Promise<{ bavail: number; bsize: number }> {
  const stats = await fs.promises.statfs(dir);
  return { bavail: Number(stats.bavail), bsize: Number(stats.bsize) };
}

function findImport(operationId: string, ownerId: string, nowMs: number): Operation {
  const op = findOperation(operationId, ownerId, nowMs);
  if (!op || op.kind !== "import") throw new ServiceError(NOT_FOUND, 404);
  return op;
}

export async function startImport(owner: BackupOwner, size: number, deps: ImportDeps = {}): Promise<{ operationId: string; chunkBytes: number; maxBytes: number }> {
  const now = deps.now ?? (() => new Date());
  if (!Number.isSafeInteger(size) || size <= 0) throw new ServiceError("El tamaño del archivo no es válido", 400);
  if (size > MAX_ARCHIVE_BYTES) throw new ServiceError("El archivo supera el tamaño máximo permitido", 413);
  getDb();
  const dataDir = getDataDir();
  let paths = importPaths("pending");
  const op = await acquireOperation({
    kind: "import",
    ownerId: owner.id,
    now: now().getTime(),
    ttlMs: OPERATION_IDLE_MS,
    cleanup: async () => {
      archiveSizes.delete(op.id);
      fs.rmSync(paths.root, { recursive: true, force: true });
    },
  });
  paths = importPaths(op.id);
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const free = await (deps.statfs ?? defaultStatfs)(dataDir);
    const available = free.bavail * free.bsize;
    const needed = Math.ceil(2.2 * size);
    if (available < needed) {
      throw new ServiceError(
        `No hay espacio suficiente en el disco para restaurar (se necesitan ${Math.ceil(needed / MIB)} MB y hay ${Math.floor(available / MIB)} MB libres)`,
        507,
      );
    }
    fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  } catch (error) {
    await releaseOperation(op.id, "failed");
    throw error;
  }
  op.state = "receiving";
  op.phase = "Subiendo el archivo";
  op.bytesTotal = size;
  return { operationId: op.id, chunkBytes: CHUNK_BYTES, maxBytes: MAX_ARCHIVE_BYTES };
}

function writeAt(file: string, position: number, body: Buffer): void {
  const fd = fs.openSync(file, fs.existsSync(file) ? "r+" : "w", 0o600);
  try {
    fs.ftruncateSync(fd, position);
    fs.writeSync(fd, body, 0, body.length, position);
  } finally {
    fs.closeSync(fd);
  }
}

export async function receiveChunk(operationId: string, ownerId: string, offset: number, body: Buffer, deps: ImportDeps = {}): Promise<{ received: number }> {
  const now = (deps.now ?? (() => new Date()))().getTime();
  const op = findImport(operationId, ownerId, now);
  if (op.state !== "receiving") throw new ServiceError("La operación no está recibiendo datos", 409);
  if (body.length === 0) throw new ServiceError("El fragmento está vacío", 400);
  if (body.length > CHUNK_BYTES) throw new ServiceError("El fragmento excede el tamaño permitido", 413);
  if (!Number.isSafeInteger(offset) || offset !== op.bytesDone) throw new ChunkOffsetError(op.bytesDone);
  if (op.bytesDone + body.length > op.bytesTotal) throw new ServiceError("El archivo supera el tamaño declarado", 413);
  writeAt(importPaths(op.id).upload, op.bytesDone, body);
  op.bytesDone += body.length;
  op.error = null;
  touchOperation(op, now, OPERATION_IDLE_MS);
  return { received: op.bytesDone };
}

function sniff(file: string): Buffer {
  const handle = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(4);
    const read = fs.readSync(handle, head, 0, 4, 0);
    return head.subarray(0, read);
  } finally {
    fs.closeSync(handle);
  }
}

export async function validateImport(owner: BackupOwner, operationId: string, passphrase: string | undefined, deps: ImportDeps = {}): Promise<{ operationId: string }> {
  const now = (deps.now ?? (() => new Date()))().getTime();
  const op = findImport(operationId, owner.id, now);
  if (op.state !== "receiving") throw new ServiceError("La operación no está lista para validarse", 409);
  if (op.bytesDone !== op.bytesTotal) throw new ServiceError("El archivo todavía no se terminó de subir", 409);
  const paths = importPaths(op.id);
  const head = sniff(paths.upload);
  const sealed = isPassphraseArchive(head);
  if (sealed && (typeof passphrase !== "string" || passphrase === "")) throw new ServiceError("El archivo está protegido con frase de contraseña", 400);
  if (!archiveSizes.has(op.id)) archiveSizes.set(op.id, op.bytesTotal);
  op.state = "validating";
  op.error = null;
  op.phase = "Validando el respaldo";
  void runValidation(op, owner, sealed ? (passphrase as string) : undefined, sealed, head, deps).catch((error: unknown) => {
    console.error("backup validation crashed", { reason: error instanceof Error ? error.name : "unknown" });
  });
  return { operationId: op.id };
}

function fail(op: Operation, owner: BackupOwner, stage: string, reason: string, message: string): Promise<void> {
  op.error = message;
  try {
    recordAudit(owner, "backup.import_failed", "backup", op.id, `stage=${stage} reason=${reason} bytesReceived=${declaredBytes(op)}`);
  } catch (error) {
    console.error("backup audit failed", { reason: error instanceof Error ? error.name : "unknown" });
  }
  console.error("backup import failed", { stage, reason });
  return releaseOperation(op.id, "failed");
}

async function runValidation(op: Operation, owner: BackupOwner, passphrase: string | undefined, sealed: boolean, head: Buffer, deps: ImportDeps): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const paths = importPaths(op.id);
  let stage = "format";
  try {
    let zipPath = paths.upload;
    if (sealed && passphrase !== undefined) {
      stage = "decrypt";
      op.phase = "Descifrando el archivo";
      try {
        await pipeline(fs.createReadStream(paths.upload), createDecryptStream(passphrase), fs.createWriteStream(paths.archive, { mode: 0o600 }));
      } catch (error) {
        fs.rmSync(paths.archive, { force: true });
        if (error instanceof PassphraseError) {
          if (op.state === "cancelled" || op.state === "expired") return;
          op.state = "receiving";
          op.error = error.message;
          try {
            recordAudit(owner, "backup.import_failed", "backup", op.id, `stage=decrypt reason=passphrase bytesReceived=${declaredBytes(op)}`);
          } catch (auditError) {
            console.error("backup audit failed", { reason: auditError instanceof Error ? auditError.name : "unknown" });
          }
          return;
        }
        throw error;
      }
      fs.rmSync(paths.upload, { force: true });
      zipPath = paths.archive;
    } else if (!head.equals(ZIP_MAGIC)) {
      throw new ServiceError("El archivo no es un respaldo de AccountAI", 400);
    }
    stage = "structure";
    op.phase = "Revisando la estructura";
    const archive = await openArchive(zipPath);
    let manifest: BackupManifest | undefined;
    try {
      stage = "manifest";
      manifest = validateManifest(await archive.readManifest(), SCHEMA_VERSION);
      const inArchive = new Map(archive.entries.filter((entry) => entry.kind.kind !== "manifest").map((entry) => [entry.name, entry]));
      if (inArchive.size !== manifest.entries.length || manifest.entries.some((listed) => inArchive.get(listed.name)?.size !== listed.size)) {
        throw new ServiceError("El respaldo está dañado: el manifiesto no coincide con el contenido", 400);
      }
      stage = "extract";
      op.phase = "Extrayendo los datos";
      op.bytesDone = 0;
      op.bytesTotal = manifest.entries.reduce((sum, entry) => sum + entry.size, 0);
      fs.mkdirSync(paths.stagedUploads, { recursive: true, mode: 0o700 });
      const present = new Set<string>();
      for (const listed of manifest.entries) {
        const entry = inArchive.get(listed.name);
        if (!entry) throw new ServiceError("El respaldo está dañado: el manifiesto no coincide con el contenido", 400);
        const destination = entry.kind.kind === "db" ? paths.stagedDb : path.join(paths.stagedUploads, entry.kind.kind === "upload" ? entry.kind.storedName : "");
        const written = await archive.extractEntry(listed.name, destination);
        if (written.sha256 !== listed.sha256 || written.bytes !== listed.size) throw new ServiceError("El respaldo está dañado: un archivo no coincide con su huella", 400);
        if (entry.kind.kind === "upload") present.add(entry.kind.storedName);
        op.bytesDone += written.bytes;
        touchOperation(op, now().getTime(), OPERATION_IDLE_MS);
      }
    } finally {
      archive.close();
    }
    fs.rmSync(paths.archive, { force: true });
    fs.rmSync(paths.upload, { force: true });
    if (!manifest) throw new ServiceError(FAILED, 500);
    stage = "database";
    op.phase = "Verificando la base de datos";
    const verdict = validateStagedDatabase(paths.stagedDb, {
      manifest,
      importerEmail: owner.email,
      presentUploads: presentUploads(paths.stagedUploads),
      maxSchemaVersion: SCHEMA_VERSION,
    });
    stage = "migrate";
    op.phase = "Preparando la restauración";
    migrateStagedDatabase(paths.stagedDb);
    if (op.state === "cancelled" || op.state === "expired") return;
    const warnings: { code: string; count: number }[] = [...verdict.warnings];
    if (manifest.uploads.skippedFiles > 0) warnings.push({ code: "skippedFiles", count: manifest.uploads.skippedFiles });
    const live = getDb();
    const count = (table: string): number => (live.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    op.result = {
      formatVersion: manifest.formatVersion,
      appVersion: manifest.appVersion,
      schemaVersion: manifest.schemaVersion,
      relation: verdict.relation,
      createdAt: manifest.createdAt,
      encrypted: sealed,
      tables: verdict.tables,
      uploads: { count: manifest.uploads.count, bytes: manifest.uploads.bytes },
      activeAdmins: verdict.activeAdmins,
      importerMissing: verdict.importerMissing,
      warnings,
      current: { clients: count("clients"), users: count("users"), uploads: listFiles(getUploadDir()) },
    };
    op.phase = "Listo para restaurar";
    op.state = "validated";
    touchOperation(op, now().getTime(), OPERATION_IDLE_MS);
  } catch (error) {
    if (op.state === "cancelled" || op.state === "expired") return;
    if (error instanceof ServiceError) await fail(op, owner, stage, "refused", error.message);
    else if (error instanceof PassphraseError) await fail(op, owner, stage, "passphrase", error.message);
    else await fail(op, owner, stage, "internal", FAILED);
  }
}

function presentUploads(dir: string): Set<string> {
  return new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
}

function listFiles(dir: string): number {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).length : 0;
}

export async function cancelImport(op: Operation): Promise<void> {
  await releaseOperation(op.id, "cancelled");
}
