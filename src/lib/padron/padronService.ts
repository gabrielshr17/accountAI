import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType, StatementSync } from "node:sqlite";
import { getDataDir } from "../db";
import { FRESH_MS, RETRY_MS } from "./padronConfig";
import { PadronImportError, refreshPadron, type ImporterDeps, type PadronMeta } from "./padronImporter";
import type { PadronRecord } from "./parsePadronLine";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = DatabaseSyncType;

export type LookupResult = { state: "found"; record: PadronRecord } | { state: "not_found" } | { state: "unavailable"; reason: "loading" | "not_loaded" };

export interface PadronStatus {
  state: "ready" | "loading" | "not_loaded";
  rows: number;
  importedAt: number | null;
  checkedAt: number | null;
}

export interface PadronService {
  lookup: (id: string) => LookupResult;
  ensureFresh: (now?: number) => Promise<void>;
  getStatus: () => PadronStatus;
  close: () => void;
}

const META_FILE = "padron-meta.json";

const GENERATION = /^padron-\d+\.db(-journal|-wal|-shm)?$/;

const TEMP = /\.tmp$/;

function parseMeta(value: unknown): PadronMeta | null {
  if (typeof value !== "object" || value === null) return null;
  const meta = value as Record<string, unknown>;
  const { file, checkedAt, importedAt, rows } = meta;
  if (typeof file !== "string" || !/^padron-\d+\.db$/.test(file)) return null;
  if (typeof checkedAt !== "number" || typeof importedAt !== "number" || typeof rows !== "number") return null;
  return {
    file,
    checkedAt,
    importedAt,
    rows,
    etag: typeof meta.etag === "string" ? meta.etag : null,
    lastModified: typeof meta.lastModified === "string" ? meta.lastModified : null,
    skipped: typeof meta.skipped === "number" ? meta.skipped : 0,
  };
}

export function createPadronService(deps: ImporterDeps): PadronService {
  const dir = path.join(deps.dataDir, "padron");
  let meta: PadronMeta | null = null;
  let loaded = false;
  let inflight: Promise<void> | null = null;
  let lastFailureAt: number | null = null;
  let handle: { file: string; db: DatabaseSync; statement: StatementSync } | null = null;

  function readMeta(): PadronMeta | null {
    try {
      return parseMeta(JSON.parse(fs.readFileSync(path.join(dir, META_FILE), "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("padron meta unreadable", { reason: error instanceof Error ? error.name : "unknown" });
      return null;
    }
  }

  function writeMeta(next: PadronMeta): void {
    const temp = path.join(dir, `${META_FILE}.tmp`);
    fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600 });
    fs.renameSync(temp, path.join(dir, META_FILE));
  }

  function closeHandle(): void {
    try {
      handle?.db.close();
    } catch (error) {
      console.error("padron close failed", error);
    }
    handle = null;
  }

  function cleanup(keep: string | null): void {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("padron cleanup failed", { reason: error instanceof Error ? error.name : "unknown" });
      return;
    }
    for (const name of names) {
      const orphanGeneration = GENERATION.test(name) && !(keep !== null && name.startsWith(keep));
      if (orphanGeneration || (TEMP.test(name) && name !== `${META_FILE}.tmp`) || name === `${META_FILE}.tmp`) fs.rmSync(path.join(dir, name), { force: true });
    }
  }

  function load(): void {
    if (loaded) return;
    loaded = true;
    meta = readMeta();
    if (meta && !fs.existsSync(path.join(dir, meta.file))) meta = null;
    cleanup(meta?.file ?? null);
  }

  function openHandle(current: PadronMeta): { statement: StatementSync } | null {
    if (handle && handle.file === current.file) return handle;
    closeHandle();
    try {
      const db = new DatabaseSync(path.join(dir, current.file), { readOnly: true });
      handle = { file: current.file, db, statement: db.prepare("SELECT id, name, activity, estado FROM padron WHERE id = ?") };
      return handle;
    } catch (error) {
      console.error("padron open failed", error);
      meta = null;
      return null;
    }
  }

  function lookup(id: string): LookupResult {
    load();
    const current = meta;
    const opened = current ? openHandle(current) : null;
    if (!opened) return { state: "unavailable", reason: inflight ? "loading" : "not_loaded" };
    const row = opened.statement.get(id) as PadronRecord | undefined;
    return row ? { state: "found", record: { id: row.id, name: row.name, activity: row.activity, estado: row.estado } } : { state: "not_found" };
  }

  async function refresh(now: number): Promise<void> {
    try {
      const outcome = await refreshPadron({ ...deps, now: () => now }, meta);
      if (outcome.kind === "imported") {
        const previous = meta?.file ?? null;
        writeMeta(outcome.meta);
        closeHandle();
        meta = outcome.meta;
        if (previous && previous !== outcome.meta.file) fs.rmSync(path.join(dir, previous), { force: true });
      } else if (meta) {
        meta = { ...meta, checkedAt: now };
        writeMeta(meta);
      }
      lastFailureAt = null;
    } catch (error) {
      lastFailureAt = now;
      const reason = error instanceof PadronImportError ? error.reason : error instanceof Error ? error.name : "unknown";
      console.error("padron refresh failed", { reason });
    }
  }

  function ensureFresh(now: number = deps.now()): Promise<void> {
    load();
    if (inflight) return inflight;
    if (meta && now - meta.checkedAt < FRESH_MS) return Promise.resolve();
    if (lastFailureAt !== null && now - lastFailureAt < RETRY_MS) return Promise.resolve();
    inflight = refresh(now).finally(() => {
      inflight = null;
    });
    return inflight;
  }

  function getStatus(): PadronStatus {
    load();
    if (!meta) return { state: inflight ? "loading" : "not_loaded", rows: 0, importedAt: null, checkedAt: null };
    return { state: "ready", rows: meta.rows, importedAt: meta.importedAt, checkedAt: meta.checkedAt };
  }

  return { lookup, ensureFresh, getStatus, close: closeHandle };
}

const globalRef = globalThis as unknown as { accountaiPadron?: PadronService };

export function getPadronService(): PadronService {
  globalRef.accountaiPadron ??= createPadronService({ fetchImpl: fetch, now: () => Date.now(), dataDir: getDataDir() });
  return globalRef.accountaiPadron;
}

export function replacePadronService(service: PadronService | undefined): void {
  globalRef.accountaiPadron?.close();
  globalRef.accountaiPadron = service;
}
