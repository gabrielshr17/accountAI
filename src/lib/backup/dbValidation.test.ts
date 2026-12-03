import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encryptText } from "../crypto";
import { SCHEMA_VERSION, openDatabase } from "../db";
import { ServiceError } from "../serviceError";
import { migrateStagedDatabase, validateStagedDatabase } from "./dbValidation";
import { buildManifest, type BackupManifest, type ManifestTables } from "./manifest";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

let dir = "";
let file = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "db-validation-"));
  file = path.join(dir, "accountai.db");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

interface Seed {
  admins?: { id: string; email: string; name: string; active?: number }[];
  clients?: { id: string; rnc: string; data?: string; credentials?: string | null }[];
}

const GOOD_CREDENTIALS = () => encryptText(JSON.stringify({ dgii: { password: "x" } }));

function seed(options: Seed = {}): void {
  const db = openDatabase(file, { seed: false });
  const admins = options.admins ?? [{ id: "u1", email: "admin@test.do", name: "Admin" }];
  for (const user of admins) {
    db.prepare("INSERT INTO users (id, email, name, role, password_hash, created_at, active) VALUES (?, ?, ?, 'admin', 'scrypt$00$00', '2026-01-01', ?)").run(
      user.id,
      user.email,
      user.name,
      user.active ?? 1,
    );
  }
  const clients = options.clients ?? [{ id: "c1", rnc: "101010632" }];
  for (const client of clients) {
    db.prepare("INSERT INTO clients (id, rnc, data, credentials) VALUES (?, ?, ?, ?)").run(
      client.id,
      client.rnc,
      client.data ?? JSON.stringify({ rnc: client.rnc, name: "Co", attachments: [] }),
      client.credentials === undefined ? GOOD_CREDENTIALS() : client.credentials,
    );
  }
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.exec("PRAGMA journal_mode = DELETE");
  db.close();
}

function counts(): ManifestTables {
  const db = new DatabaseSync(file, { readOnly: true });
  const count = (table: string): number => {
    try {
      return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    } catch {
      return 0;
    }
  };
  const tables = {
    clients: count("clients"),
    users: count("users"),
    audit_log: count("audit_log"),
    client_assignments: count("client_assignments"),
    compliance_records: count("compliance_records"),
  };
  db.close();
  return tables;
}

function manifest(overrides: Partial<BackupManifest> = {}): BackupManifest {
  return {
    ...buildManifest({
      schemaVersion: SCHEMA_VERSION,
      createdAt: new Date(),
      tables: counts(),
      skippedFiles: 0,
      entries: [{ name: "accountai.db", size: 1, sha256: "a".repeat(64) }],
    }),
    ...overrides,
  };
}

function check(extra: { manifest?: BackupManifest; importerEmail?: string; present?: string[] } = {}) {
  return validateStagedDatabase(file, {
    manifest: extra.manifest ?? manifest(),
    importerEmail: extra.importerEmail ?? "admin@test.do",
    presentUploads: new Set(extra.present ?? []),
    maxSchemaVersion: SCHEMA_VERSION,
  });
}

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof ServiceError) {
      expect(error.status).toBe(400);
      return error.message;
    }
    throw error;
  }
  throw new Error("expected a refusal");
}

function raw<T>(run: (db: InstanceType<typeof DatabaseSync>) => T): T {
  const db = new DatabaseSync(file);
  try {
    return run(db);
  } finally {
    db.close();
  }
}

describe("validateStagedDatabase", () => {
  it("accepts a clean database and summarizes it", () => {
    seed();
    const result = check();
    expect(result.tables.clients).toBe(1);
    expect(result.tables.users).toBe(1);
    expect(result.activeAdmins).toEqual([{ email: "admin@test.do", name: "Admin" }]);
    expect(result.importerMissing).toBe(false);
    expect(result.warnings).toEqual([]);
    expect(result.relation).toBe("same");
  });

  it("refuses objects the app never creates", () => {
    seed();
    raw((db) => db.exec("CREATE TRIGGER t AFTER INSERT ON clients BEGIN SELECT 1; END"));
    expect(refusal(() => check())).toBe("La base de datos del respaldo contiene objetos no permitidos");
    fs.rmSync(file);
    seed();
    raw((db) => db.exec("CREATE VIEW v AS SELECT * FROM users"));
    expect(refusal(() => check())).toBe("La base de datos del respaldo contiene objetos no permitidos");
    fs.rmSync(file);
    seed();
    raw((db) => db.exec("CREATE TABLE extra (x TEXT)"));
    expect(refusal(() => check())).toBe("La base de datos del respaldo contiene objetos no permitidos");
  });

  it("refuses a missing required column", () => {
    seed();
    raw((db) => {
      db.exec("ALTER TABLE users DROP COLUMN created_at");
    });
    expect(refusal(() => check())).toBe("La base de datos del respaldo no tiene la estructura esperada");
  });

  it("refuses sessions inside the archive", () => {
    seed();
    raw((db) => db.exec("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES ('h', 'u1', 1, 1)"));
    expect(refusal(() => check({ manifest: manifest() }))).toBe("El respaldo no debe contener sesiones");
  });

  it("refuses a foreign key violation", () => {
    seed();
    raw((db) => {
      db.exec("PRAGMA foreign_keys = OFF");
      db.exec("INSERT INTO client_assignments (client_id, user_id) VALUES ('ghost', 'u1')");
    });
    expect(refusal(() => check())).toBe("La base de datos del respaldo está dañada");
  });

  it("refuses a file that is not a database or is damaged", () => {
    fs.writeFileSync(file, Buffer.from("esto no es una base de datos de sqlite ".repeat(200)));
    expect(refusal(() => check({ manifest: manifest({ tables: { clients: 0, users: 0, audit_log: 0, client_assignments: 0, compliance_records: 0 } }) }))).toBe(
      "La base de datos del respaldo está dañada",
    );
  });

  it("refuses row counts that differ from the manifest", () => {
    seed();
    const wrong = manifest({ tables: { ...counts(), clients: 5 } });
    expect(refusal(() => check({ manifest: wrong }))).toBe("Los datos del respaldo no coinciden con su manifiesto");
  });

  it("refuses a newer schema version", () => {
    seed();
    raw((db) => db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`));
    expect(refusal(() => check())).toContain("versión más nueva");
  });

  it("refuses an archive made with another encryption key before reading rows", () => {
    seed();
    const previous = process.env.DATA_ENCRYPTION_KEY;
    process.env.DATA_ENCRYPTION_KEY = "otra-clave-completamente-distinta-0123456789";
    const foreign = manifest();
    process.env.DATA_ENCRYPTION_KEY = previous;
    const message = refusal(() => check({ manifest: foreign }));
    expect(message).toBe("La clave de cifrado no coincide: este respaldo se hizo con otra DATA_ENCRYPTION_KEY. Configure la misma clave en este servidor.");
  });

  it("refuses clients whose data cannot be read and reports only a count", () => {
    seed({
      clients: [
        { id: "c1", rnc: "101010632" },
        { id: "c2", rnc: "101010633", credentials: "enc:v1:AAAA" },
        { id: "c3", rnc: "101010634", data: "no es json" },
        { id: "c4", rnc: "101010635", data: JSON.stringify({ rnc: "999999999", name: "x" }) },
        { id: "c5", rnc: "101010636", credentials: null },
      ],
    });
    const message = refusal(() => check());
    expect(message).toBe("El respaldo tiene 4 clientes con datos dañados o cifrados con otra clave");
    expect(message).not.toContain("101010633");
  });

  it("warns about attachments the archive refers to but does not contain", () => {
    seed({
      clients: [
        {
          id: "c1",
          rnc: "101010632",
          data: JSON.stringify({ rnc: "101010632", name: "Co", attachments: [{ storedName: "a.png" }, { storedName: "b.png" }], certificateFile: { storedName: "c.p12" } }),
        },
      ],
    });
    const result = check({ present: ["a.png"] });
    expect(result.warnings).toEqual([{ code: "missingReferenced", count: 2 }]);
  });

  it("requires an active administrator and lists the ones it finds", () => {
    seed({ admins: [{ id: "u1", email: "old@test.do", name: "Old", active: 0 }] });
    expect(refusal(() => check({ importerEmail: "old@test.do" }))).toBe("El respaldo no tiene ningún administrador activo; restaurarlo dejaría la aplicación inaccesible");
    fs.rmSync(file);
    seed({
      admins: [
        { id: "u1", email: "uno@test.do", name: "Uno" },
        { id: "u2", email: "dos@test.do", name: "Dos" },
        { id: "u3", email: "tres@test.do", name: "Tres", active: 0 },
      ],
    });
    const result = check({ importerEmail: "uno@test.do" });
    expect(result.activeAdmins.map((a) => a.email)).toEqual(["uno@test.do", "dos@test.do"]);
    expect(result.importerMissing).toBe(false);
    expect(check({ importerEmail: "UNO@test.do" }).importerMissing).toBe(false);
    expect(check({ importerEmail: "otro@test.do" }).importerMissing).toBe(true);
  });

  it("accepts an archive from before compliance tracking and before the permission columns", () => {
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE clients (id TEXT PRIMARY KEY, rnc TEXT NOT NULL UNIQUE, data TEXT NOT NULL, credentials TEXT);
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user_id TEXT, user_email TEXT, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT, detail TEXT);
    `);
    db.prepare("INSERT INTO users VALUES ('u1', 'admin@test.do', 'Admin', 'admin', 'scrypt$00$00', '2026-01-01')").run();
    db.prepare("INSERT INTO clients VALUES ('c1', '101010632', ?, ?)").run(JSON.stringify({ rnc: "101010632", name: "Co" }), GOOD_CREDENTIALS());
    db.close();
    const result = check({ manifest: manifest({ schemaVersion: 0 }) });
    expect(result.relation).toBe("older");
    expect(result.activeAdmins).toHaveLength(1);
    migrateStagedDatabase(file);
    const upgraded = new DatabaseSync(file, { readOnly: true });
    const names = (upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    const version = (upgraded.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    upgraded.close();
    expect(names).toEqual(expect.arrayContaining(["compliance_records", "client_assignments", "access_types"]));
    expect(version).toBe(SCHEMA_VERSION);
  });

  it("accepts an archive that carries access types and custom credentials", () => {
    const custom = encryptText(JSON.stringify({ dgii: { password: "x" }, custom: { "builtin-uaf": { usuario: "u", clave: "k" }, "type-x": { codigo: "1" } } }));
    seed({ clients: [{ id: "c1", rnc: "101010632", credentials: custom }] });
    raw((db) =>
      db
        .prepare(
          "INSERT INTO access_types (id, slug, name, short_name, url, group_name, fields, sort_order, builtin, active, created_at, updated_at) VALUES ('type-x', 'portal-x', 'Portal X', 'X', 'https://x.example.do', 'credenciales', '[]', 99, 0, 1, '2026-01-01', '2026-01-01')",
        )
        .run(),
    );
    const result = check();
    expect(result.tables.clients).toBe(1);
    expect(result.relation).toBe("same");
  });
});

describe("migrateStagedDatabase", () => {
  it("leaves a single database file with the same rows and no demo data", () => {
    seed();
    const before = counts();
    migrateStagedDatabase(file);
    expect(fs.readdirSync(dir)).toEqual(["accountai.db"]);
    expect(counts()).toEqual(before);
  });

  it("seeds the built-in access types into an archive that predates them without touching edited ones", () => {
    seed();
    raw((db) => {
      db.exec("DROP TABLE access_types");
    });
    migrateStagedDatabase(file);
    const first = raw((db) => db.prepare("SELECT COUNT(*) AS n FROM access_types WHERE builtin = 1").get() as { n: number });
    expect(first.n).toBe(13);
    raw((db) => db.prepare("UPDATE access_types SET url = 'https://edited.example.do' WHERE slug = 'uaf'").run());
    migrateStagedDatabase(file);
    const uaf = raw((db) => db.prepare("SELECT url FROM access_types WHERE slug = 'uaf'").get() as { url: string });
    expect(uaf.url).toBe("https://edited.example.do");
  });
});
