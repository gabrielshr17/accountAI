import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { encryptText, hashPassword, isEncrypted } from "./crypto";
import { recoverInterruptedRestore, sweepTmp } from "./backup/recovery";
import { buildSeed } from "./seed";
import { PORTALS } from "./portals";
import { ServiceError } from "./serviceError";
import { buildSeedFiles } from "./seedFiles";
import { warnIfStorageIsTemporary } from "./storage";
import type { AccessField, ClientRecord } from "./types";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = DatabaseSyncType;

export const SCHEMA_VERSION = 1;

const MAINTENANCE_MESSAGE = "Mantenimiento en curso. Intente de nuevo en unos segundos.";

const globalRef = globalThis as unknown as { accountaiDb?: DatabaseSync; accountaiDbPath?: string; accountaiMaintenance?: boolean; accountaiColdDirs?: string[] };

export function getDataDir(): string {
  return process.env.ACCOUNTAI_DATA_DIR ?? path.join(process.cwd(), "data");
}

export function getUploadDir(): string {
  return path.join(getDataDir(), "uploads");
}

function stampSchemaVersion(db: DatabaseSync): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (row.user_version < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}

export function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, rnc TEXT NOT NULL UNIQUE, data TEXT NOT NULL, credentials TEXT);
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      user_id TEXT,
      user_email TEXT,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT,
      detail TEXT
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS client_assignments (
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (client_id, user_id)
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS compliance_records (
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      period TEXT NOT NULL CHECK (period GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]' AND substr(period, 6, 2) BETWEEN '01' AND '12'),
      obligation TEXT NOT NULL CHECK (obligation IN ('DGII', 'TSS', 'INFOTEP')),
      status TEXT NOT NULL CHECK (status IN ('PENDIENTE', 'ENVIADO', 'NO_APLICA')),
      sent_at TEXT,
      reference TEXT,
      note TEXT,
      marked_by_user_id TEXT,
      marked_by_email TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (client_id, period, obligation)
    );
    CREATE INDEX IF NOT EXISTS idx_compliance_period ON compliance_records (period);
    CREATE TABLE IF NOT EXISTS access_types (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      url TEXT NOT NULL,
      group_name TEXT NOT NULL CHECK (group_name IN ('credenciales', 'consulta')),
      fields TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0,
      builtin INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const userColumns = (db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
  const addUserColumn = (name: string, ddl: string): void => {
    if (!userColumns.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${ddl}`);
  };
  addUserColumn("active", "active INTEGER NOT NULL DEFAULT 1");
  addUserColumn("must_change_password", "must_change_password INTEGER NOT NULL DEFAULT 0");
  addUserColumn("last_login_at", "last_login_at TEXT");
  addUserColumn("all_clients", "all_clients INTEGER NOT NULL DEFAULT 1");
  addUserColumn("permissions", "permissions TEXT");
  const columns = db.prepare("PRAGMA table_info(clients)").all() as { name: string }[];
  if (!columns.some((c) => c.name === "credentials")) db.exec("ALTER TABLE clients ADD COLUMN credentials TEXT");
  const legacy = db.prepare("SELECT id, data, credentials FROM clients").all() as { id: string; data: string; credentials: string | null }[];
  for (const row of legacy) {
    if (row.credentials && isEncrypted(row.credentials)) continue;
    const record = JSON.parse(row.data) as Partial<ClientRecord>;
    const credentials = row.credentials ? (JSON.parse(row.credentials) as unknown) : record.credentials;
    delete record.credentials;
    db.prepare("UPDATE clients SET data = ?, credentials = ? WHERE id = ?").run(JSON.stringify(record), encryptText(JSON.stringify(credentials ?? {})), row.id);
  }
  stampSchemaVersion(db);
}

const UAF_FIELDS: readonly AccessField[] = [
  { key: "usuario", label: "Usuario", kind: "text", required: true },
  { key: "clave", label: "Clave", kind: "secret", required: true },
];

interface BuiltinAccessType {
  slug: string;
  name: string;
  shortName: string;
  url: string;
  group: "credenciales" | "consulta";
  fields: readonly AccessField[];
}

function builtinAccessTypes(): BuiltinAccessType[] {
  const portals: BuiltinAccessType[] = PORTALS.map((p) => ({
    slug: p.id.toLowerCase(),
    name: p.name,
    shortName: p.shortName,
    url: p.url,
    group: p.group,
    fields: [],
  }));
  const uaf: BuiltinAccessType = {
    slug: "uaf",
    name: "UAF - GoAML",
    shortName: "UAF",
    url: "https://goaml.uaf.gob.do/Account/LogOn",
    group: "credenciales",
    fields: UAF_FIELDS,
  };
  return [...portals, uaf];
}

function seedAccessTypes(db: DatabaseSync): void {
  const insert = db.prepare(
    "INSERT OR IGNORE INTO access_types (id, slug, name, short_name, url, group_name, fields, sort_order, builtin, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)",
  );
  const now = new Date().toISOString();
  builtinAccessTypes().forEach((t, index) => {
    insert.run(`builtin-${t.slug}`, t.slug, t.name, t.shortName, t.url, t.group, JSON.stringify(t.fields), index, now, now);
  });
}

function seedUsers(db: DatabaseSync): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  if (count.n > 0) return;
  const email = process.env.APP_USER;
  const password = process.env.APP_PASSWORD;
  if (!email || !password) return;
  db.prepare("INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    "u-admin",
    email.toLowerCase(),
    process.env.APP_USER_NAME ?? "Lic. Carlos Mendoza",
    "admin",
    hashPassword(password),
    new Date().toISOString(),
  );
}

function seedClients(db: DatabaseSync): void {
  if (process.env.SEED_DEMO_DATA === "false") return;
  const count = db.prepare("SELECT COUNT(*) AS n FROM clients").get() as { n: number };
  if (count.n > 0) return;
  const files = buildSeedFiles(getUploadDir());
  const insert = db.prepare("INSERT INTO clients (id, rnc, data, credentials) VALUES (?, ?, ?, ?)");
  for (const client of buildSeed(files)) {
    const { credentials, ...rest } = client;
    insert.run(client.id, client.rnc, JSON.stringify(rest), encryptText(JSON.stringify(credentials)));
  }
}

export function enterMaintenance(): void {
  globalRef.accountaiMaintenance = true;
}

export function leaveMaintenance(): void {
  globalRef.accountaiMaintenance = false;
}

export function isInMaintenance(): boolean {
  return globalRef.accountaiMaintenance === true;
}

export function openDatabase(file: string, options: { seed: boolean }): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  migrate(db);
  seedAccessTypes(db);
  if (options.seed) {
    seedUsers(db);
    seedClients(db);
  }
  return db;
}

export function adoptDatabase(db: DatabaseSync): void {
  globalRef.accountaiDb = db;
  globalRef.accountaiDbPath = getDataDir();
}

export function forgetColdStart(): void {
  globalRef.accountaiColdDirs = [];
}

function coldStart(dir: string): { phase: string } | null {
  const seen = (globalRef.accountaiColdDirs ??= []);
  if (seen.includes(dir)) return null;
  const recovered = recoverInterruptedRestore(dir);
  sweepTmp(dir);
  seen.push(dir);
  return recovered && recovered.rolledBack ? { phase: recovered.phase } : null;
}

export function closeDb(): void {
  const db = globalRef.accountaiDb;
  globalRef.accountaiDb = undefined;
  globalRef.accountaiDbPath = undefined;
  if (!db) return;
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch (error) {
    console.error("database checkpoint failed", { reason: error instanceof Error ? error.name : "unknown" });
  } finally {
    try {
      db.close();
    } catch (error) {
      console.error("database close failed", { reason: error instanceof Error ? error.name : "unknown" });
    }
  }
}

export function getDb(): DatabaseSync {
  if (isInMaintenance()) throw new ServiceError(MAINTENANCE_MESSAGE, 503);
  const dir = getDataDir();
  if (globalRef.accountaiDb && globalRef.accountaiDbPath === dir) return globalRef.accountaiDb;
  fs.mkdirSync(dir, { recursive: true });
  const recovered = coldStart(dir);
  fs.mkdirSync(getUploadDir(), { recursive: true });
  warnIfStorageIsTemporary();
  const db = openDatabase(path.join(dir, "accountai.db"), { seed: true });
  if (recovered) {
    db.prepare("INSERT INTO audit_log (at, action, entity, detail) VALUES (?, 'backup.import_failed', 'backup', ?)").run(
      new Date().toISOString(),
      `stage=crash reason=recovered phase=${recovered.phase}`,
    );
  }
  globalRef.accountaiDb = db;
  globalRef.accountaiDbPath = dir;
  return db;
}
