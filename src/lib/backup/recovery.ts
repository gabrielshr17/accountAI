import fs from "node:fs";
import path from "node:path";

export const MARKER_FILE = "restore-in-progress.json";

const SAFETY_NAME = /^pre-import-\d{8}-\d{6}(-\d+)?$/;

const OPERATION_ID = /^[0-9a-f]{32}$/;

const PHASES = ["moving", "placing", "committed"] as const;

const ITEMS = ["accountai.db", "accountai.db-wal", "accountai.db-shm", "uploads"];

export type RestorePhase = (typeof PHASES)[number];

export interface RestoreMarker {
  operationId: string;
  startedAt: string;
  phase: RestorePhase;
  safetyName: string;
}

export function isSafetyName(name: string): boolean {
  return SAFETY_NAME.test(name);
}

export function safetyRoot(dataDir: string): string {
  return path.join(dataDir, "safety");
}

export function writeMarker(dataDir: string, marker: RestoreMarker): void {
  const target = path.join(dataDir, MARKER_FILE);
  const temp = `${target}.tmp`;
  const handle = fs.openSync(temp, "w", 0o600);
  try {
    fs.writeSync(handle, JSON.stringify(marker));
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  fs.renameSync(temp, target);
}

export function readMarker(dataDir: string): RestoreMarker | "corrupt" | null {
  const target = path.join(dataDir, MARKER_FILE);
  let text: string;
  try {
    text = fs.readFileSync(target, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return "corrupt";
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "corrupt";
  }
  if (typeof parsed !== "object" || parsed === null) return "corrupt";
  const { operationId, startedAt, phase, safetyName } = parsed as Record<string, unknown>;
  if (typeof operationId !== "string" || !OPERATION_ID.test(operationId)) return "corrupt";
  if (typeof startedAt !== "string" || typeof safetyName !== "string" || !SAFETY_NAME.test(safetyName)) return "corrupt";
  if (typeof phase !== "string" || !(PHASES as readonly string[]).includes(phase)) return "corrupt";
  return { operationId, startedAt, phase: phase as RestorePhase, safetyName };
}

export function clearMarker(dataDir: string): void {
  fs.rmSync(path.join(dataDir, MARKER_FILE), { force: true });
  fs.rmSync(path.join(dataDir, `${MARKER_FILE}.tmp`), { force: true });
}

export function quarantineMarker(dataDir: string): void {
  const target = path.join(dataDir, MARKER_FILE);
  if (fs.existsSync(target)) fs.renameSync(target, `${target}.corrupt-${Date.now()}`);
  fs.rmSync(`${target}.tmp`, { force: true });
}

export function restoreMissingFromSafety(dataDir: string, safetyDir: string): boolean {
  if (!fs.existsSync(safetyDir)) return false;
  let restored = false;
  for (const item of ITEMS) {
    const saved = path.join(safetyDir, item);
    const live = path.join(dataDir, item);
    if (!fs.existsSync(saved) || fs.existsSync(live)) continue;
    fs.renameSync(saved, live);
    restored = true;
  }
  return restored;
}

export function restoreFromSafety(dataDir: string, safetyDir: string): void {
  if (!fs.existsSync(safetyDir)) return;
  let databaseRestored = false;
  const restored = new Set<string>();
  for (const item of ITEMS) {
    const saved = path.join(safetyDir, item);
    if (!fs.existsSync(saved)) continue;
    const live = path.join(dataDir, item);
    fs.rmSync(live, { recursive: true, force: true });
    fs.renameSync(saved, live);
    restored.add(item);
    if (item === "accountai.db") databaseRestored = true;
  }
  if (databaseRestored) {
    for (const stale of ["accountai.db-wal", "accountai.db-shm"]) {
      if (!restored.has(stale)) fs.rmSync(path.join(dataDir, stale), { force: true });
    }
  }
  fs.rmSync(path.join(safetyDir, "safety.json"), { force: true });
  if (fs.readdirSync(safetyDir).length === 0) fs.rmdirSync(safetyDir);
}

function newestSafetyName(dataDir: string): string | null {
  const root = safetyRoot(dataDir);
  if (!fs.existsSync(root)) return null;
  const names = fs
    .readdirSync(root)
    .filter((name) => SAFETY_NAME.test(name))
    .sort();
  return names[names.length - 1] ?? null;
}

export function recoverInterruptedRestore(dataDir: string): { phase: RestorePhase; rolledBack: boolean } | null {
  const marker = readMarker(dataDir);
  if (marker === null) return null;
  if (marker !== "corrupt" && marker.phase === "committed") {
    clearMarker(dataDir);
    return { phase: "committed", rolledBack: false };
  }
  if (marker === "corrupt") {
    const name = newestSafetyName(dataDir);
    const filled = name !== null && restoreMissingFromSafety(dataDir, path.join(safetyRoot(dataDir), name));
    quarantineMarker(dataDir);
    console.error("backup restore marker unreadable", { filled });
    return { phase: "moving", rolledBack: filled };
  }
  const phase: RestorePhase = marker.phase;
  const dir = path.join(safetyRoot(dataDir), marker.safetyName);
  const rolledBack = fs.existsSync(dir);
  restoreFromSafety(dataDir, dir);
  clearMarker(dataDir);
  console.error("backup restore recovered", { phase });
  return { phase, rolledBack };
}

export function sweepTmp(dataDir: string): void {
  fs.rmSync(path.join(dataDir, "tmp"), { recursive: true, force: true });
}
