import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SCHEMA_VERSION, closeDb, enterMaintenance, forgetColdStart, getDb, isInMaintenance, leaveMaintenance, migrate, openDatabase } from "./db";
import { writeMarker } from "./backup/recovery";
import { handleError } from "./http";
import { ServiceError } from "./serviceError";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

let dir = "";

function tempFile(name = "x.db"): string {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "db-test-"));
  return path.join(dir, name);
}

function userVersion(file: string): number {
  const db = new DatabaseSync(file);
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  db.close();
  return row.user_version;
}

afterEach(() => {
  leaveMaintenance();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = "";
});

describe("schema version", () => {
  it("stamps the current version on a new database", () => {
    const file = tempFile();
    openDatabase(file, { seed: false }).close();
    expect(SCHEMA_VERSION).toBe(1);
    expect(userVersion(file)).toBe(SCHEMA_VERSION);
  });

  it("upgrades a database that has no version and keeps its rows", () => {
    const file = tempFile();
    const old = new DatabaseSync(file);
    old.exec("CREATE TABLE clients (id TEXT PRIMARY KEY, rnc TEXT NOT NULL UNIQUE, data TEXT NOT NULL)");
    old.close();
    expect(userVersion(file)).toBe(0);
    const db = openDatabase(file, { seed: false });
    const columns = (db.prepare("PRAGMA table_info(clients)").all() as { name: string }[]).map((c) => c.name);
    db.close();
    expect(columns).toContain("credentials");
    expect(userVersion(file)).toBe(SCHEMA_VERSION);
  });

  it("never lowers the version of a newer database", () => {
    const file = tempFile();
    const db = openDatabase(file, { seed: false });
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 5}`);
    migrate(db);
    db.close();
    expect(userVersion(file)).toBe(SCHEMA_VERSION + 5);
  });

  it("is idempotent", () => {
    const file = tempFile();
    const db = openDatabase(file, { seed: false });
    expect(() => migrate(db)).not.toThrow();
    db.close();
  });
});

describe("seeding switch", () => {
  it("does not create users or demo clients when seeding is off", () => {
    const file = tempFile();
    const previous = process.env.SEED_DEMO_DATA;
    process.env.SEED_DEMO_DATA = "true";
    try {
      const db = openDatabase(file, { seed: false });
      expect((db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n).toBe(0);
      expect((db.prepare("SELECT COUNT(*) AS n FROM clients").get() as { n: number }).n).toBe(0);
      db.close();
    } finally {
      process.env.SEED_DEMO_DATA = previous;
    }
  });

  it("creates the first administrator when seeding is on and the table is empty", () => {
    const file = tempFile();
    const db = openDatabase(file, { seed: true });
    const users = db.prepare("SELECT email, role FROM users").all() as { email: string; role: string }[];
    db.close();
    expect(users).toEqual([{ email: "admin@test.do", role: "admin" }]);
  });

  it("keeps the normal startup seeding", () => {
    const users = getDb().prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
    expect(users.n).toBeGreaterThan(0);
  });
});

describe("maintenance gate", () => {
  it("makes getDb fail with a 503 while it is on and work again after", () => {
    getDb();
    enterMaintenance();
    expect(isInMaintenance()).toBe(true);
    try {
      getDb();
      throw new Error("expected a failure");
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceError);
      expect((error as ServiceError).status).toBe(503);
      expect((error as ServiceError).message).toBe("Mantenimiento en curso. Intente de nuevo en unos segundos.");
    }
    leaveMaintenance();
    expect(isInMaintenance()).toBe(false);
    expect(() => getDb()).not.toThrow();
  });

  it("sends Retry-After with a 503 from handleError and not with other statuses", async () => {
    const busy = handleError(new ServiceError("Mantenimiento en curso. Intente de nuevo en unos segundos.", 503), "test");
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("30");
    expect(handleError(new ServiceError("No", 400), "test").headers.get("retry-after")).toBeNull();
  });
});

describe("closeDb", () => {
  it("closes the cached connection and lets the next call reopen the same data", () => {
    const first = getDb();
    first.exec("INSERT INTO audit_log (at, action, entity) VALUES ('2026-01-01', 'db.test', 'test')");
    closeDb();
    const second = getDb();
    expect(() => first.prepare("SELECT 1")).toThrow();
    const row = second.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'db.test'").get() as { n: number };
    expect(row.n).toBe(1);
  });

  it("is safe to call when nothing is open", () => {
    closeDb();
    expect(() => closeDb()).not.toThrow();
  });
});

describe("cold start recovery", () => {
  it("rolls back an interrupted restore, records it and sweeps tmp the first time the database opens", () => {
    const previousDir = process.env.ACCOUNTAI_DATA_DIR;
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "cold-start-"));
    try {
      const safety = path.join(data, "safety", "pre-import-20261016-120000");
      fs.mkdirSync(safety, { recursive: true });
      const old = openDatabase(path.join(safety, "accountai.db"), { seed: false });
      old.exec("INSERT INTO audit_log (at, action, entity) VALUES ('2026-01-01', 'old.row', 'test')");
      old.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      old.exec("PRAGMA journal_mode = DELETE");
      old.close();
      fs.writeFileSync(path.join(data, "accountai.db"), "NEW DB THAT IS NOT VALID");
      fs.mkdirSync(path.join(data, "tmp", "import-x"), { recursive: true });
      writeMarker(data, { operationId: "b".repeat(32), startedAt: "2026-10-16T12:00:00.000Z", phase: "placing", safetyName: "pre-import-20261016-120000" });
      process.env.ACCOUNTAI_DATA_DIR = data;
      closeDb();
      forgetColdStart();
      const db = getDb();
      expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'old.row'").get() as { n: number }).n).toBe(1);
      const crash = db.prepare("SELECT detail FROM audit_log WHERE action = 'backup.import_failed'").get() as { detail: string };
      expect(crash.detail).toBe("stage=crash reason=recovered phase=placing");
      expect(fs.existsSync(path.join(data, "restore-in-progress.json"))).toBe(false);
      expect(fs.existsSync(path.join(data, "tmp"))).toBe(false);
      closeDb();
      forgetColdStart();
      const again = getDb();
      expect((again.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'backup.import_failed'").get() as { n: number }).n).toBe(1);
    } finally {
      closeDb();
      process.env.ACCOUNTAI_DATA_DIR = previousDir;
      forgetColdStart();
      fs.rmSync(data, { recursive: true, force: true });
    }
  });
});
