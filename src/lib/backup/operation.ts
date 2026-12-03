import { randomBytes } from "node:crypto";
import { ServiceError } from "../serviceError";

export type OperationKind = "export" | "import";

export type OperationState = "preparing" | "ready" | "receiving" | "validating" | "validated" | "applying" | "done" | "failed" | "cancelled" | "expired";

export interface Operation {
  id: string;
  kind: OperationKind;
  ownerId: string;
  createdAt: number;
  expiresAt: number;
  state: OperationState;
  phase: string;
  bytesDone: number;
  bytesTotal: number;
  error: string | null;
  result: Record<string, unknown> | null;
  cleanup: () => Promise<void>;
  timer?: NodeJS.Timeout;
}

export interface AcquireInput {
  kind: OperationKind;
  ownerId: string;
  now: number;
  ttlMs: number;
  cleanup: () => Promise<void>;
}

const ID_PATTERN = /^[0-9a-f]{32}$/;

const KIND_LABEL: Record<OperationKind, string> = { export: "exportación", import: "importación" };

const FINISHED_KEEP = 5;

interface Registry {
  current: Operation | null;
  finished: Operation[];
}

const globalRef = globalThis as unknown as { accountaiBackupOp?: Registry };

function registry(): Registry {
  globalRef.accountaiBackupOp ??= { current: null, finished: [] };
  return globalRef.accountaiBackupOp;
}

function retire(op: Operation, state: OperationState): void {
  op.state = state;
  const { finished } = registry();
  finished.unshift(op);
  finished.length = Math.min(finished.length, FINISHED_KEEP);
}

async function runCleanup(op: Operation): Promise<void> {
  disarm(op);
  try {
    await op.cleanup();
  } catch (error) {
    console.error("backup cleanup failed", { kind: op.kind, reason: error instanceof Error ? error.name : "unknown" });
  }
}

function expire(op: Operation): void {
  const state = registry();
  if (state.current?.id === op.id) state.current = null;
  retire(op, "expired");
  void runCleanup(op);
}

function sweep(now: number): void {
  const op = registry().current;
  if (op && now >= op.expiresAt) expire(op);
}

function arm(op: Operation, ttlMs: number): void {
  if (op.timer) clearTimeout(op.timer);
  op.timer = setTimeout(() => sweep(Date.now()), ttlMs + 50);
  op.timer.unref();
}

function disarm(op: Operation): void {
  if (op.timer) clearTimeout(op.timer);
  op.timer = undefined;
}

export async function acquireOperation(input: AcquireInput): Promise<Operation> {
  sweep(input.now);
  const state = registry();
  if (state.current) {
    const minutes = Math.max(0, Math.round((input.now - state.current.createdAt) / 60_000));
    throw new ServiceError(`Hay otra operación de respaldo en curso (${KIND_LABEL[state.current.kind]}, hace ${minutes} min)`, 409);
  }
  const op: Operation = {
    id: randomBytes(16).toString("hex"),
    kind: input.kind,
    ownerId: input.ownerId,
    createdAt: input.now,
    expiresAt: input.now + input.ttlMs,
    state: "preparing",
    phase: "",
    bytesDone: 0,
    bytesTotal: 0,
    error: null,
    result: null,
    cleanup: input.cleanup,
  };
  state.current = op;
  arm(op, input.ttlMs);
  return op;
}

export function touchOperation(op: Operation, now: number, ttlMs: number): void {
  op.expiresAt = now + ttlMs;
  arm(op, ttlMs);
}

export function currentOperation(): Operation | null {
  return registry().current;
}

export function findOperation(id: string, ownerId: string, now: number): Operation | null {
  sweep(now);
  if (!ID_PATTERN.test(id)) return null;
  const { current, finished } = registry();
  const op = current?.id === id ? current : finished.find((item) => item.id === id);
  return op && op.ownerId === ownerId ? op : null;
}

export async function releaseOperation(id: string, finalState: OperationState = "done"): Promise<void> {
  const state = registry();
  const op = state.current;
  if (!op || op.id !== id) return;
  state.current = null;
  retire(op, finalState);
  await runCleanup(op);
}

export function describeOperation(op: Operation): Record<string, unknown> {
  return { id: op.id, kind: op.kind, state: op.state, phase: op.phase, bytesDone: op.bytesDone, bytesTotal: op.bytesTotal, error: op.error, ...(op.result ?? {}) };
}

export async function resetOperations(): Promise<void> {
  const op = registry().current;
  registry().current = null;
  registry().finished = [];
  if (op) await runCleanup(op);
}
