import fs from "node:fs";
import path from "node:path";
import { recordAudit } from "../audit";
import { decryptText } from "../crypto";
import { adoptDatabase, closeDb, enterMaintenance, getDataDir, getDb, leaveMaintenance, openDatabase } from "../db";
import { ServiceError } from "../serviceError";
import { SAFETY_KEEP } from "./backupConfig";
import type { BackupOwner } from "./exportService";
import { archiveBytesOf, importPaths } from "./importService";
import { findOperation, releaseOperation, type Operation } from "./operation";
import { clearMarker, isSafetyName, restoreFromSafety, safetyRoot, writeMarker } from "./recovery";
import { pruneSafetyCopies } from "./safetyService";

const MIB = 1024 * 1024;

const CONFIRMATION = "RESTAURAR";

const FAILED = "No se pudo restaurar; se conservaron los datos actuales";

const FAILED_ROLLBACK = "No se pudo restaurar y tampoco volver atrás; la aplicación queda en mantenimiento hasta reiniciar el servicio";

export type ApplyStep =
  "afterEnter" | "afterMarker" | "afterClose" | "afterMoveDb" | "afterMoveUploads" | "afterPlaceDb" | "afterPlaceUploads" | "afterVerify" | "afterCommit" | "duringRollback";

export interface ApplyInput {
  confirmation: unknown;
  acknowledgeAdminChange: unknown;
  authorize: () => void;
}

export interface ApplyDeps {
  now?: () => Date;
  statfs?: (dir: string) => Promise<{ bavail: number; bsize: number }>;
  hooks?: { step?: (name: ApplyStep) => void | Promise<void> };
}

export interface ApplyResult {
  restored: { clients: number; users: number; uploads: number };
  safetyCopy: string;
  loginRequired: true;
}

interface Summary {
  tables: { clients?: number; users?: number };
  uploads: { count: number };
  importerMissing: boolean;
  encrypted: boolean;
  schemaVersion: number;
  current: { clients: number; users: number; uploads: number };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function stamp(at: Date): string {
  return `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}-${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`;
}

function chooseSafetyName(dataDir: string, at: Date): string {
  const base = `pre-import-${stamp(at)}`;
  const taken = fs.existsSync(safetyRoot(dataDir)) ? new Set(fs.readdirSync(safetyRoot(dataDir))) : new Set<string>();
  let name = base;
  for (let suffix = 1; taken.has(name); suffix += 1) name = `${base}-${suffix}`;
  if (!isSafetyName(name)) throw new ServiceError(FAILED, 500);
  return name;
}

async function defaultStatfs(dir: string): Promise<{ bavail: number; bsize: number }> {
  const stats = await fs.promises.statfs(dir);
  return { bavail: Number(stats.bavail), bsize: Number(stats.bsize) };
}

function moveIfPresent(from: string, to: string): void {
  if (fs.existsSync(from)) fs.renameSync(from, to);
}

function verifyRestored(file: string, expectedClients: number): ReturnType<typeof openDatabase> {
  const db = openDatabase(file, { seed: false });
  try {
    const quick = db.prepare("PRAGMA quick_check").get() as { quick_check: string };
    if (quick.quick_check !== "ok") throw new Error("quick_check failed");
    const clients = (db.prepare("SELECT COUNT(*) AS n FROM clients").get() as { n: number }).n;
    if (clients !== expectedClients) throw new Error("client count mismatch");
    const sample = db.prepare("SELECT credentials FROM clients LIMIT 1").get() as { credentials: string } | undefined;
    if (sample) JSON.parse(decryptText(sample.credentials));
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function applyImport(owner: BackupOwner, operationId: string, input: ApplyInput, deps: ApplyDeps = {}): Promise<ApplyResult> {
  const nowDate = (deps.now ?? (() => new Date()))();
  const step = async (name: ApplyStep): Promise<void> => {
    await deps.hooks?.step?.(name);
  };
  const op = findOperation(operationId, owner.id, nowDate.getTime());
  if (!op || op.kind !== "import") throw new ServiceError("Operación no encontrada", 404);
  if (op.state === "expired") throw new ServiceError("La operación expiró; suba el archivo de nuevo", 410);
  if (op.state !== "validated" || !op.result) throw new ServiceError("La operación no está lista para restaurarse", 409);
  input.authorize();
  if (input.confirmation !== CONFIRMATION) throw new ServiceError("Escriba RESTAURAR para confirmar", 400);
  const summary = op.result as unknown as Summary;
  if (summary.importerMissing && input.acknowledgeAdminChange !== true) {
    throw new ServiceError("Confirme que entiende que su cuenta no es administrador activo en este respaldo", 400);
  }
  const dataDir = getDataDir();
  const free = await (deps.statfs ?? defaultStatfs)(dataDir);
  if (free.bavail * free.bsize < 64 * MIB) throw new ServiceError("No hay espacio suficiente en el disco para restaurar", 507);

  op.state = "applying";
  op.phase = "Restaurando";
  const paths = importPaths(op.id);
  const safetyName = chooseSafetyName(dataDir, nowDate);
  const safetyDir = path.join(safetyRoot(dataDir), safetyName);
  const startedAt = nowDate.toISOString();
  let restoredDb: ReturnType<typeof openDatabase> | null = null;
  enterMaintenance();
  try {
    await step("afterEnter");
    fs.mkdirSync(safetyRoot(dataDir), { recursive: true });
    writeMarker(dataDir, { operationId: op.id, startedAt, phase: "moving", safetyName });
    await step("afterMarker");
    closeDb();
    await step("afterClose");
    fs.mkdirSync(safetyDir, { recursive: true });
    for (const item of ["accountai.db", "accountai.db-wal", "accountai.db-shm"]) moveIfPresent(path.join(dataDir, item), path.join(safetyDir, item));
    await step("afterMoveDb");
    moveIfPresent(path.join(dataDir, "uploads"), path.join(safetyDir, "uploads"));
    await step("afterMoveUploads");
    fs.writeFileSync(path.join(safetyDir, "safety.json"), JSON.stringify({ createdAt: startedAt, createdBy: owner.email, counts: summary.current }), { mode: 0o600 });
    writeMarker(dataDir, { operationId: op.id, startedAt, phase: "placing", safetyName });
    fs.renameSync(paths.stagedDb, path.join(dataDir, "accountai.db"));
    await step("afterPlaceDb");
    fs.renameSync(paths.stagedUploads, path.join(dataDir, "uploads"));
    await step("afterPlaceUploads");
    restoredDb = verifyRestored(path.join(dataDir, "accountai.db"), summary.tables.clients ?? 0);
    await step("afterVerify");
    adoptDatabase(restoredDb);
    restoredDb = null;
    writeMarker(dataDir, { operationId: op.id, startedAt, phase: "committed", safetyName });
  } catch (error) {
    await rollback({ dataDir, safetyDir, owner, op, restoredDb, deps, error });
    throw new ServiceError(FAILED, 500);
  }
  leaveMaintenance();
  const restored = { clients: summary.tables.clients ?? 0, users: summary.tables.users ?? 0, uploads: summary.uploads.count };
  await afterCommit(async () => {
    await step("afterCommit");
    clearMarker(dataDir);
  }, "marker");
  await afterCommit(async () => {
    recordAudit(
      owner,
      "backup.import",
      "backup",
      op.id,
      `clients=${restored.clients} users=${restored.users} uploads=${restored.uploads} archiveBytes=${archiveBytesOf(op.id)} schemaVersion=${summary.schemaVersion} passphrase=${summary.encrypted ? "yes" : "no"} safetyCopy=${safetyName}`,
    );
  }, "audit");
  console.info("backup restored", { clients: restored.clients, uploads: restored.uploads });
  await afterCommit(async () => pruneSafetyCopies(dataDir, safetyName, SAFETY_KEEP), "prune");
  await releaseOperation(op.id, "done");
  return { restored, safetyCopy: safetyName, loginRequired: true };
}

async function afterCommit(run: () => Promise<void> | void, what: string): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error("backup restore cleanup failed", { what, reason: error instanceof Error ? error.name : "unknown" });
  }
}

interface RollbackInput {
  dataDir: string;
  safetyDir: string;
  owner: BackupOwner;
  op: Operation;
  restoredDb: ReturnType<typeof openDatabase> | null;
  deps: ApplyDeps;
  error: unknown;
}

async function rollback(input: RollbackInput): Promise<void> {
  const { dataDir, safetyDir, owner, op, restoredDb, deps, error } = input;
  console.error("backup restore failed", { reason: error instanceof Error ? error.name : "unknown" });
  try {
    if (restoredDb) restoredDb.close();
    closeDb();
    await deps.hooks?.step?.("duringRollback");
    restoreFromSafety(dataDir, safetyDir);
    clearMarker(dataDir);
    leaveMaintenance();
  } catch (rollbackError) {
    console.error("backup restore rollback failed", { reason: rollbackError instanceof Error ? rollbackError.name : "unknown" });
    throw new ServiceError(FAILED_ROLLBACK, 500);
  }
  try {
    recordAudit(
      owner,
      "backup.import_failed",
      "backup",
      op.id,
      `stage=swap reason=${error instanceof ServiceError ? "refused" : "internal"} bytesReceived=${archiveBytesOf(op.id)}`,
    );
    getDb();
  } catch (auditError) {
    console.error("backup audit failed", { reason: auditError instanceof Error ? auditError.name : "unknown" });
  }
  op.error = FAILED;
  await releaseOperation(op.id, "failed");
}
