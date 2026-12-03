import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { PORTALS } from "./portals";
import type { AccessField } from "./types";

interface AccessTypeRow {
  id: string;
  slug: string;
  name: string;
  short_name: string;
  url: string;
  group_name: string;
  fields: string;
  sort_order: number;
  builtin: number;
  active: number;
  created_at: string;
  updated_at: string;
}

const globalRef = globalThis as unknown as { accountaiDb?: unknown; accountaiDbPath?: string };

async function openDb(dir: string) {
  process.env.ACCOUNTAI_DATA_DIR = dir;
  const { getDb } = await import("./db");
  return getDb();
}

function reopen(): void {
  globalRef.accountaiDb = undefined;
  globalRef.accountaiDbPath = undefined;
}

describe("access_types table and seed", () => {
  let dir: string;

  beforeEach(() => {
    reopen();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "accountai-access-types-"));
  });

  it("creates the table with the specified columns", async () => {
    const db = await openDb(dir);
    const columns = (db.prepare("PRAGMA table_info(access_types)").all() as { name: string }[]).map((c) => c.name);
    expect(columns).toEqual(["id", "slug", "name", "short_name", "url", "group_name", "fields", "sort_order", "builtin", "active", "created_at", "updated_at"]);
  });

  it("seeds the 12 portals plus UAF as active built-in rows", async () => {
    const db = await openDb(dir);
    const rows = db.prepare("SELECT * FROM access_types ORDER BY sort_order").all() as unknown as AccessTypeRow[];
    expect(rows).toHaveLength(13);
    expect(rows.every((r) => r.builtin === 1 && r.active === 1)).toBe(true);
    expect(rows.map((r) => r.slug)).toEqual([...PORTALS.map((p) => p.id.toLowerCase()), "uaf"]);
    for (const portal of PORTALS) {
      const row = rows.find((r) => r.id === `builtin-${portal.id.toLowerCase()}`);
      expect(row).toBeDefined();
      expect(row?.name).toBe(portal.name);
      expect(row?.short_name).toBe(portal.shortName);
      expect(row?.url).toBe(portal.url);
      expect(row?.group_name).toBe(portal.group);
      expect(JSON.parse(row?.fields ?? "null")).toEqual([]);
    }
  });

  it("seeds UAF with GoAML url and usuario/clave fields", async () => {
    const db = await openDb(dir);
    const uaf = db.prepare("SELECT * FROM access_types WHERE slug = 'uaf'").get() as unknown as AccessTypeRow;
    expect(uaf.id).toBe("builtin-uaf");
    expect(uaf.name).toBe("UAF - GoAML");
    expect(uaf.short_name).toBe("UAF");
    expect(uaf.url).toBe("https://goaml.uaf.gob.do/Account/LogOn");
    expect(uaf.group_name).toBe("credenciales");
    const fields = JSON.parse(uaf.fields) as AccessField[];
    expect(fields).toEqual([
      { key: "usuario", label: "Usuario", kind: "text", required: true },
      { key: "clave", label: "Clave", kind: "secret", required: true },
    ]);
  });

  it("is idempotent and keeps admin edits when migrate runs again", async () => {
    const first = await openDb(dir);
    first.prepare("UPDATE access_types SET url = ?, name = ? WHERE slug = 'uaf'").run("https://example.gob.do/login", "UAF editado");
    const before = first.prepare("SELECT COUNT(*) AS n FROM access_types").get() as { n: number };
    reopen();
    const second = await openDb(dir);
    const after = second.prepare("SELECT COUNT(*) AS n FROM access_types").get() as { n: number };
    expect(after.n).toBe(before.n);
    expect(after.n).toBe(13);
    const uaf = second.prepare("SELECT url, name FROM access_types WHERE slug = 'uaf'").get() as { url: string; name: string };
    expect(uaf).toEqual({ url: "https://example.gob.do/login", name: "UAF editado" });
  });

  it("adds missing built-ins to a database that already has the table", async () => {
    const first = await openDb(dir);
    first.prepare("DELETE FROM access_types WHERE slug = 'uaf'").run();
    reopen();
    const second = await openDb(dir);
    const count = second.prepare("SELECT COUNT(*) AS n FROM access_types").get() as { n: number };
    expect(count.n).toBe(13);
  });

  it("enforces unique slugs case-insensitively", async () => {
    const db = await openDb(dir);
    const insert = (id: string, slug: string) =>
      db
        .prepare(
          "INSERT INTO access_types (id, slug, name, short_name, url, group_name, fields, sort_order, builtin, active, created_at, updated_at) VALUES (?, ?, 'n', 's', 'https://a.do', 'consulta', '[]', 99, 0, 1, 'x', 'x')",
        )
        .run(id, slug);
    expect(() => insert("x1", "UAF")).toThrow();
    expect(() => insert("x2", "uaf")).toThrow();
  });

  it("adds the table to a legacy database without it", async () => {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const legacy = new DatabaseSync(path.join(dir, "accountai.db"));
    legacy.exec("CREATE TABLE clients (id TEXT PRIMARY KEY, rnc TEXT NOT NULL UNIQUE, data TEXT NOT NULL)");
    legacy.close();
    const db = await openDb(dir);
    const count = db.prepare("SELECT COUNT(*) AS n FROM access_types").get() as { n: number };
    expect(count.n).toBe(13);
  });
});
