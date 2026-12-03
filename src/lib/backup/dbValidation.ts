import { decryptText } from "../crypto";
import { openDatabase } from "../db";
import { ServiceError } from "../serviceError";
import { KEY_CHECK_PLAINTEXT, type BackupManifest, type ManifestTables } from "./manifest";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

const OBJECTS = "La base de datos del respaldo contiene objetos no permitidos";

const STRUCTURE = "La base de datos del respaldo no tiene la estructura esperada";

const SESSIONS = "El respaldo no debe contener sesiones";

const DAMAGED = "La base de datos del respaldo está dañada";

const MISMATCH = "Los datos del respaldo no coinciden con su manifiesto";

const NEWER = "El archivo fue creado por una versión más nueva de la aplicación";

const KEY_MISMATCH = "La clave de cifrado no coincide: este respaldo se hizo con otra DATA_ENCRYPTION_KEY. Configure la misma clave en este servidor.";

const NO_ADMIN = "El respaldo no tiene ningún administrador activo; restaurarlo dejaría la aplicación inaccesible";

const ALLOWED_TABLES = new Set(["clients", "users", "sessions", "audit_log", "client_assignments", "compliance_records", "access_types", "sqlite_sequence"]);

const REQUIRED_COLUMNS: Record<string, string[]> = {
  clients: ["id", "rnc", "data", "credentials"],
  users: ["id", "email", "name", "role", "password_hash", "created_at"],
  audit_log: ["id", "at", "action", "entity"],
};

const COUNTED: (keyof ManifestTables)[] = ["clients", "users", "audit_log", "client_assignments", "compliance_records"];

export interface DbValidationInput {
  manifest: BackupManifest;
  importerEmail: string;
  presentUploads: Set<string>;
  maxSchemaVersion: number;
}

export interface DbValidation {
  tables: Partial<ManifestTables>;
  activeAdmins: { email: string; name: string }[];
  importerMissing: boolean;
  warnings: { code: "missingReferenced"; count: number }[];
  schemaVersion: number;
  relation: "same" | "older";
}

type Db = InstanceType<typeof DatabaseSync>;

function refuse(message: string): ServiceError {
  return new ServiceError(message, 400);
}

function checkKey(manifest: BackupManifest): void {
  try {
    if (decryptText(manifest.keyCheck) === KEY_CHECK_PLAINTEXT) return;
  } catch {
    throw refuse(KEY_MISMATCH);
  }
  throw refuse(KEY_MISMATCH);
}

function columnsOf(db: Db, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((column) => column.name);
}

function checkSchema(db: Db): Set<string> {
  const present = new Set<string>();
  for (const row of db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master").all() as { type: string; name: string; tbl_name: string; sql: string | null }[]) {
    if (row.type === "table") {
      if (!ALLOWED_TABLES.has(row.name) || (row.sql ?? "").toUpperCase().startsWith("CREATE VIRTUAL")) throw refuse(OBJECTS);
      present.add(row.name);
    } else if (row.type === "index") {
      if (!ALLOWED_TABLES.has(row.tbl_name)) throw refuse(OBJECTS);
    } else throw refuse(OBJECTS);
  }
  for (const [table, required] of Object.entries(REQUIRED_COLUMNS)) {
    if (!present.has(table)) throw refuse(STRUCTURE);
    const columns = columnsOf(db, table);
    if (!required.every((name) => columns.includes(name))) throw refuse(STRUCTURE);
  }
  return present;
}

function checkIntegrity(db: Db): void {
  const rows = db.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[];
  if (rows.length !== 1 || rows[0]?.integrity_check !== "ok") throw refuse(DAMAGED);
  if (db.prepare("PRAGMA foreign_key_check").all().length > 0) throw refuse(DAMAGED);
}

function checkCounts(db: Db, present: Set<string>, manifest: BackupManifest): Partial<ManifestTables> {
  const tables: Partial<ManifestTables> = {};
  for (const table of COUNTED) {
    if (!present.has(table)) {
      if (manifest.tables[table] !== 0) throw refuse(MISMATCH);
      continue;
    }
    const count = (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    if (count !== manifest.tables[table]) throw refuse(MISMATCH);
    tables[table] = count;
  }
  return tables;
}

function checkClients(db: Db): Set<string> {
  const referenced = new Set<string>();
  let bad = 0;
  for (const row of db.prepare("SELECT id, rnc, data, credentials FROM clients").all() as { id: unknown; rnc: unknown; data: unknown; credentials: unknown }[]) {
    try {
      if (typeof row.id !== "string" || row.id === "" || typeof row.data !== "string" || typeof row.credentials !== "string" || typeof row.rnc !== "string")
        throw new Error("shape");
      const credentials: unknown = JSON.parse(decryptText(row.credentials));
      const data: unknown = JSON.parse(row.data);
      if (typeof credentials !== "object" || credentials === null || Array.isArray(credentials)) throw new Error("credentials");
      if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("data");
      const record = data as { rnc?: unknown; attachments?: { storedName?: unknown }[]; certificateFile?: { storedName?: unknown } | null };
      if (record.rnc !== row.rnc) throw new Error("rnc");
      for (const attachment of record.attachments ?? []) if (typeof attachment.storedName === "string") referenced.add(attachment.storedName);
      if (typeof record.certificateFile?.storedName === "string") referenced.add(record.certificateFile.storedName);
    } catch {
      bad += 1;
    }
  }
  if (bad > 0) throw refuse(`El respaldo tiene ${bad} clientes con datos dañados o cifrados con otra clave`);
  return referenced;
}

function findAdmins(db: Db): { email: string; name: string }[] {
  const hasActive = columnsOf(db, "users").includes("active");
  const sql = hasActive
    ? "SELECT email, name FROM users WHERE role = 'admin' AND active = 1 ORDER BY created_at, id"
    : "SELECT email, name FROM users WHERE role = 'admin' ORDER BY created_at, id";
  return db.prepare(sql).all() as { email: string; name: string }[];
}

export function validateStagedDatabase(file: string, input: DbValidationInput): DbValidation {
  checkKey(input.manifest);
  let db: Db | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const present = checkSchema(db);
    const version = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    if (version > input.maxSchemaVersion) throw refuse(NEWER);
    checkIntegrity(db);
    if (present.has("sessions") && (db.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n > 0) throw refuse(SESSIONS);
    const tables = checkCounts(db, present, input.manifest);
    const referenced = checkClients(db);
    const missing = [...referenced].filter((name) => !input.presentUploads.has(name)).length;
    const activeAdmins = findAdmins(db);
    if (activeAdmins.length === 0) throw refuse(NO_ADMIN);
    const importer = input.importerEmail.toLowerCase();
    return {
      tables,
      activeAdmins,
      importerMissing: !activeAdmins.some((admin) => admin.email.toLowerCase() === importer),
      warnings: missing > 0 ? [{ code: "missingReferenced", count: missing }] : [],
      schemaVersion: version,
      relation: version < input.maxSchemaVersion ? "older" : "same",
    };
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw refuse(DAMAGED);
  } finally {
    db?.close();
  }
}

export function migrateStagedDatabase(file: string): void {
  const db = openDatabase(file, { seed: false });
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.exec("PRAGMA journal_mode = DELETE");
  } finally {
    db.close();
  }
}
