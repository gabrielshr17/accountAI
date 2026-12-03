import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

describe("legacy data migration", () => {
  it("encrypts plaintext credentials found in old databases", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "accountai-legacy-"));
    const legacy = new DatabaseSync(path.join(dir, "accountai.db"));
    legacy.exec("CREATE TABLE clients (id TEXT PRIMARY KEY, rnc TEXT NOT NULL UNIQUE, data TEXT NOT NULL)");
    legacy
      .prepare("INSERT INTO clients (id, rnc, data) VALUES (?, ?, ?)")
      .run("old", "402-9988776-9", JSON.stringify({ id: "old", rnc: "402-9988776-9", name: "Old Co", credentials: { dgii: { password: "LegacyPlain1" } }, attachments: [] }));
    legacy.close();

    process.env.ACCOUNTAI_DATA_DIR = dir;
    const { getDb } = await import("./db");
    const { getClient } = await import("./clientService");
    const row = getDb().prepare("SELECT data, credentials FROM clients WHERE id = 'old'").get() as { data: string; credentials: string };
    expect(row.data).not.toContain("LegacyPlain1");
    expect(row.credentials).not.toContain("LegacyPlain1");
    expect(getClient("old").credentials.dgii.password).toBe("LegacyPlain1");
  });

  it("adds the compliance table to an old database and enforces its constraints", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "accountai-legacy-compliance-"));
    const legacy = new DatabaseSync(path.join(dir, "accountai.db"));
    legacy.exec("CREATE TABLE clients (id TEXT PRIMARY KEY, rnc TEXT NOT NULL UNIQUE, data TEXT NOT NULL)");
    legacy.prepare("INSERT INTO clients (id, rnc, data) VALUES (?, ?, ?)").run("c1", "402-9988776-9", JSON.stringify({ id: "c1", name: "Old Co", attachments: [] }));
    legacy.close();

    process.env.ACCOUNTAI_DATA_DIR = dir;
    const { getDb } = await import("./db");
    const db = getDb();
    const insert = (period: string, obligation: string, status: string) =>
      db
        .prepare("INSERT INTO compliance_records (client_id, period, obligation, status, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("c1", period, obligation, status, "2026-10-14T00:00:00Z");

    insert("2026-09", "DGII", "ENVIADO");
    expect(() => insert("2026-09", "DGII", "ENVIADO")).toThrow();
    expect(() => insert("2026-09", "DGII", "VENCIDO")).toThrow();
    expect(() => insert("2026-09", "FOO", "PENDIENTE")).toThrow();
    expect(() => insert("2026-13", "TSS", "PENDIENTE")).toThrow();
    expect(() => insert("2026-00", "TSS", "PENDIENTE")).toThrow();
    expect(() => insert("2026-9", "TSS", "PENDIENTE")).toThrow();
    expect(() =>
      db.prepare("INSERT INTO compliance_records (client_id, period, obligation, status, updated_at) VALUES (?, ?, ?, ?, ?)").run("ghost", "2026-09", "TSS", "PENDIENTE", "x"),
    ).toThrow();

    delete (globalThis as { accountaiDb?: unknown }).accountaiDb;
    const again = getDb();
    expect((again.prepare("SELECT COUNT(*) AS n FROM compliance_records").get() as { n: number }).n).toBe(1);
  });

  it("upgrades an old users table without losing access", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "accountai-legacy-users-"));
    const legacy = new DatabaseSync(path.join(dir, "accountai.db"));
    legacy.exec(
      "CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)",
    );
    legacy.prepare("INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)").run("old-acct", "old@test.do", "Old Accountant", "accountant", "scrypt$00$00", "2026-01-01");
    legacy.close();

    process.env.ACCOUNTAI_DATA_DIR = dir;
    const { listUsers } = await import("./auth");
    const user = listUsers().find((u) => u.id === "old-acct");
    expect(user?.active).toBe(true);
    expect(user?.allClients).toBe(true);
    expect(user?.mustChangePassword).toBe(false);
    expect(user?.permissions).toEqual({ createClients: true, editClients: true, deleteClients: false, viewCredentials: true, manageFiles: true, deleteFiles: false });
  });
});
