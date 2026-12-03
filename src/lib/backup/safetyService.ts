import fs from "node:fs";
import path from "node:path";
import { SAFETY_KEEP } from "./backupConfig";
import { isSafetyName, safetyRoot } from "./recovery";

export interface SafetyCopy {
  name: string;
  createdAt: string;
  bytes: number;
}

function directoryBytes(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += directoryBytes(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

function createdAt(dir: string): string {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, "safety.json"), "utf8")) as { createdAt?: unknown };
    if (typeof parsed.createdAt === "string") return parsed.createdAt;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("safety copy metadata unreadable", { reason: error instanceof Error ? error.name : "unknown" });
  }
  return fs.statSync(dir).mtime.toISOString();
}

function names(dataDir: string): string[] {
  const root = safetyRoot(dataDir);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isSafetyName(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();
}

export function listSafetyCopies(dataDir: string): SafetyCopy[] {
  return names(dataDir).map((name) => {
    const dir = path.join(safetyRoot(dataDir), name);
    return { name, createdAt: createdAt(dir), bytes: directoryBytes(dir) };
  });
}

export function pruneSafetyCopies(dataDir: string, protectedName: string, keep = SAFETY_KEEP): void {
  const kept = new Set<string>([protectedName]);
  for (const name of names(dataDir)) if (kept.size < keep) kept.add(name);
  for (const name of names(dataDir)) if (!kept.has(name)) fs.rmSync(path.join(safetyRoot(dataDir), name), { recursive: true, force: true });
}
