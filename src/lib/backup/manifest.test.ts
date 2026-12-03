import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_VERSION } from "../appVersion";
import { decryptText } from "../crypto";
import { ServiceError } from "../serviceError";
import { KEY_CHECK_PLAINTEXT, buildManifest, validateManifest, type BackupManifest } from "./manifest";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

function sample(): BackupManifest {
  return buildManifest({
    schemaVersion: 1,
    createdAt: new Date("2026-10-16T12:00:00.000Z"),
    tables: { clients: 3, users: 2, audit_log: 10, client_assignments: 1, compliance_records: 4 },
    skippedFiles: 1,
    entries: [
      { name: "accountai.db", size: 4096, sha256: HASH_A },
      { name: "uploads/one.png", size: 100, sha256: HASH_B },
      { name: "uploads/two.pdf", size: 250, sha256: HASH_A },
    ],
  });
}

function refusal(raw: unknown, maxSchema = 1): { message: string; status: number } {
  try {
    validateManifest(raw, maxSchema);
  } catch (error) {
    if (error instanceof ServiceError) return { message: error.message, status: error.status };
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("appVersion", () => {
  it("equals the version in package.json", () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "..", "..", "package.json"), "utf8")) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
  });
});

describe("buildManifest", () => {
  it("sums the uploads and keeps the database apart", () => {
    const manifest = sample();
    expect(manifest.formatVersion).toBe(1);
    expect(manifest.appVersion).toBe(APP_VERSION);
    expect(manifest.createdAt).toBe("2026-10-16T12:00:00.000Z");
    expect(manifest.uploads).toEqual({ count: 2, bytes: 350, skippedFiles: 1 });
    expect(manifest.entries.map((e) => e.name)).toEqual(["accountai.db", "uploads/one.png", "uploads/two.pdf"]);
  });

  it("stores a key check that opens with the current key and nothing else", () => {
    const manifest = sample();
    expect(decryptText(manifest.keyCheck)).toBe(KEY_CHECK_PLAINTEXT);
    const text = JSON.stringify(manifest);
    expect(text).not.toMatch(/@/);
    expect(text).not.toContain("password");
  });
});

describe("validateManifest", () => {
  it("accepts what it builds, also after a JSON round trip", () => {
    const manifest = sample();
    expect(validateManifest(JSON.parse(JSON.stringify(manifest)), 1)).toEqual(manifest);
  });

  it("refuses a newer format version with the newer-version message", () => {
    const result = refusal({ ...sample(), formatVersion: 2 });
    expect(result.message).toBe("El archivo fue creado por una versión más nueva de la aplicación");
    expect(result.status).toBe(400);
  });

  it("refuses a newer schema version and accepts schema 0", () => {
    expect(refusal({ ...sample(), schemaVersion: 2 }, 1).message).toContain("versión más nueva");
    expect(validateManifest({ ...sample(), schemaVersion: 0 }, 1).schemaVersion).toBe(0);
  });

  it("refuses non-objects and wrong types", () => {
    for (const raw of [null, undefined, 5, "x", [], { formatVersion: 1 }]) expect(refusal(raw).status).toBe(400);
    const base = sample();
    const broken: unknown[] = [
      { ...base, appVersion: 5 },
      { ...base, schemaVersion: -1 },
      { ...base, schemaVersion: 1.5 },
      { ...base, createdAt: "not a date" },
      { ...base, createdAt: 5 },
      { ...base, keyCheck: "plain" },
      { ...base, tables: { ...base.tables, clients: -1 } },
      { ...base, tables: { clients: 1 } },
      { ...base, uploads: { ...base.uploads, count: 99 } },
      { ...base, uploads: { ...base.uploads, bytes: 1 } },
      { ...base, uploads: { ...base.uploads, skippedFiles: -1 } },
      { ...base, entries: "x" },
    ];
    for (const raw of broken) expect(refusal(raw).message, JSON.stringify(raw).slice(0, 60)).toBe("El manifiesto del respaldo no es válido");
  });

  it("refuses bad entries", () => {
    const base = sample();
    const entry = (patch: object) => ({ ...base, entries: [base.entries[0], { ...base.entries[1], ...patch }, base.entries[2]] });
    const bad: unknown[] = [
      entry({ sha256: "A".repeat(64) }),
      entry({ sha256: "abc" }),
      entry({ sha256: 5 }),
      entry({ size: -1 }),
      entry({ size: 1.5 }),
      entry({ size: 27 * 1024 * 1024 }),
      entry({ name: "uploads/../x" }),
      entry({ name: "manifest.json" }),
      entry({ name: "uploads/two.pdf" }),
      entry({ name: "UPLOADS/two.pdf" }),
      { ...base, entries: [base.entries[1], base.entries[2]] },
      { ...base, entries: [base.entries[0], base.entries[0], base.entries[1], base.entries[2]] },
    ];
    for (const raw of bad) expect(refusal(raw).status).toBe(400);
  });

  it("refuses a database entry above its cap", () => {
    const base = sample();
    const huge = { ...base, entries: [{ ...base.entries[0], size: 129 * 1024 * 1024 }, base.entries[1], base.entries[2]] };
    expect(refusal(huge).status).toBe(400);
  });

  it("never echoes hostile content in the message", () => {
    const hostile = { ...sample(), appVersion: "<script>alert(1)</script>".repeat(10) };
    expect(refusal(hostile).message).toBe("El manifiesto del respaldo no es válido");
  });
});
