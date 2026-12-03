import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { makeZip } from "../../../test/zip";
import { readZipEntries, type ReadEntry } from "../../../test/zipRead";
import { sampleClient } from "../../../test/fixtures";
import { addAttachment, createClient } from "../clientService";
import { encryptText } from "../crypto";
import { SCHEMA_VERSION, getDataDir, getDb } from "../db";
import { saveEncrypted } from "../fileStore";
import { ServiceError } from "../serviceError";
import { CHUNK_BYTES, MAX_ARCHIVE_BYTES, OPERATION_IDLE_MS } from "./backupConfig";
import { completeExportDownload, openExportFile, startExport } from "./exportService";
import { cancelImport, receiveChunk, startImport, validateImport } from "./importService";
import { KEY_CHECK_PLAINTEXT } from "./manifest";
import { currentOperation, findOperation, resetOperations } from "./operation";

const OWNER = { id: "u-admin", email: "admin@test.do" };

const PASSPHRASE = "una frase larga y segura 2026";

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

let counter = 0;

async function seedData(): Promise<void> {
  counter += 1;
  const client = createClient(sampleClient({ rnc: `0098${String(counter).padStart(7, "0")}`, name: `Import Co ${counter}` }));
  const bytes = Buffer.from(`documento ${counter} `.repeat(200));
  const storedName = await saveEncrypted(bytes, "doc.pdf");
  addAttachment(client.id, { kind: "anexo", name: "doc.pdf", description: "", mime: "application/pdf", size: bytes.length, storedName });
}

async function exportBytes(passphrase?: string): Promise<Buffer> {
  const { operationId } = await startExport(OWNER, { passphrase });
  await vi.waitFor(() => expect(findOperation(operationId, OWNER.id, Date.now())?.state).toBe("ready"), { timeout: 20_000, interval: 25 });
  const file = openExportFile(operationId, OWNER.id, Date.now());
  if (!file) throw new Error("no export file");
  const bytes = fs.readFileSync(file.path);
  await completeExportDownload(operationId);
  return bytes;
}

async function rebuild(bytes: Buffer, change: (entries: ReadEntry[]) => ReadEntry[]): Promise<Buffer> {
  const source = path.join(getDataDir(), "tmp-rebuild.zip");
  fs.writeFileSync(source, bytes);
  const entries = change(await readZipEntries(source));
  fs.rmSync(source);
  return makeZip(entries.map((entry) => ({ name: entry.name, data: entry.data, method: entry.name.startsWith("uploads/") ? 0 : 8 })));
}

async function upload(bytes: Buffer, owner = OWNER, piece = 256 * 1024): Promise<string> {
  const { operationId } = await startImport(owner, bytes.length);
  for (let at = 0; at < bytes.length; at += piece) await receiveChunk(operationId, owner.id, at, bytes.subarray(at, at + piece));
  return operationId;
}

async function settle(operationId: string, owner = OWNER) {
  await vi.waitFor(
    () => {
      const state = findOperation(operationId, owner.id, Date.now())?.state;
      expect(["validated", "failed", "receiving"]).toContain(state);
    },
    { timeout: 30_000, interval: 25 },
  );
  const op = findOperation(operationId, owner.id, Date.now());
  if (!op) throw new Error("operation missing");
  return op;
}

async function validated(bytes: Buffer, passphrase?: string, owner = OWNER) {
  const operationId = await upload(bytes, owner);
  await validateImport(owner, operationId, passphrase);
  return { operationId, op: await settle(operationId, owner) };
}

async function failedWith(bytes: Buffer, passphrase?: string): Promise<{ message: string; operationId: string }> {
  const { operationId, op } = await validated(bytes, passphrase);
  expect(op.state).toBe("failed");
  return { message: op.error ?? "", operationId };
}

function tmpEntries(): string[] {
  const dir = path.join(getDataDir(), "tmp");
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

beforeAll(async () => {
  getDb();
  await seedData();
});

afterEach(async () => {
  await resetOperations();
  fs.rmSync(path.join(getDataDir(), "tmp"), { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("startImport and receiveChunk", () => {
  it("creates a staging area and tells the client how to upload", async () => {
    const result = await startImport(OWNER, 1000);
    expect(result.chunkBytes).toBe(CHUNK_BYTES);
    expect(result.maxBytes).toBe(MAX_ARCHIVE_BYTES);
    expect(fs.existsSync(path.join(getDataDir(), "tmp", `import-${result.operationId}`))).toBe(true);
  });

  it("refuses sizes that are zero, fractional or above the maximum with 413", async () => {
    for (const size of [MAX_ARCHIVE_BYTES + 1]) await expect(startImport(OWNER, size)).rejects.toMatchObject({ status: 413 });
    for (const size of [0, -1, 1.5, Number.NaN]) await expect(startImport(OWNER, size)).rejects.toMatchObject({ status: 400 });
    expect(currentOperation()).toBeNull();
  });

  it("refuses with 507 and the figures when free space is under 2.2 times the size", async () => {
    const error = await startImport(OWNER, 100 * 1024 * 1024, { statfs: async () => ({ bavail: 1000, bsize: 1024 }) }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceError);
    expect((error as ServiceError).status).toBe(507);
    expect((error as ServiceError).message).toMatch(/MB/);
    expect(currentOperation()).toBeNull();
    expect(tmpEntries()).toEqual([]);
  });

  it("is busy while another operation exists", async () => {
    await startImport(OWNER, 10);
    await expect(startImport(OWNER, 10)).rejects.toMatchObject({ status: 409 });
  });

  it("accepts chunks in order and reports how much was received", async () => {
    const { operationId } = await startImport(OWNER, 10);
    expect(await receiveChunk(operationId, OWNER.id, 0, Buffer.from("abcde"))).toEqual({ received: 5 });
    expect(await receiveChunk(operationId, OWNER.id, 5, Buffer.from("fghij"))).toEqual({ received: 10 });
    expect(fs.readFileSync(path.join(getDataDir(), "tmp", `import-${operationId}`, "upload.bin"), "utf8")).toBe("abcdefghij");
  });

  it("overwrites stray bytes left by a failed write instead of appending after them", async () => {
    const { operationId } = await startImport(OWNER, 10);
    await receiveChunk(operationId, OWNER.id, 0, Buffer.from("abcde"));
    const file = path.join(getDataDir(), "tmp", `import-${operationId}`, "upload.bin");
    fs.appendFileSync(file, "JUNK");
    expect(await receiveChunk(operationId, OWNER.id, 5, Buffer.from("fghij"))).toEqual({ received: 10 });
    expect(fs.readFileSync(file, "utf8")).toBe("abcdefghij");
  });

  it("answers 409 with the received count for a wrong offset and for a repeated chunk", async () => {
    const { operationId } = await startImport(OWNER, 10);
    await receiveChunk(operationId, OWNER.id, 0, Buffer.from("abcde"));
    for (const offset of [0, 3, 7]) {
      const error = await receiveChunk(operationId, OWNER.id, offset, Buffer.from("zz")).catch((e: unknown) => e);
      expect((error as ServiceError).status).toBe(409);
      expect((error as { received?: number }).received).toBe(5);
    }
    expect(fs.readFileSync(path.join(getDataDir(), "tmp", `import-${operationId}`, "upload.bin"), "utf8")).toBe("abcde");
  });

  it("refuses bytes past the declared size and chunks above the chunk size", async () => {
    const { operationId } = await startImport(OWNER, 6);
    await expect(receiveChunk(operationId, OWNER.id, 0, Buffer.from("1234567"))).rejects.toMatchObject({ status: 413 });
    await expect(receiveChunk(operationId, OWNER.id, 0, Buffer.alloc(CHUNK_BYTES + 1))).rejects.toMatchObject({ status: 413 });
    expect(fs.existsSync(path.join(getDataDir(), "tmp", `import-${operationId}`, "upload.bin"))).toBe(false);
  });

  it("only lets the owner send chunks", async () => {
    const { operationId } = await startImport(OWNER, 10);
    await expect(receiveChunk(operationId, "someone-else", 0, Buffer.from("a"))).rejects.toMatchObject({ status: 404 });
    await expect(receiveChunk("0".repeat(32), OWNER.id, 0, Buffer.from("a"))).rejects.toMatchObject({ status: 404 });
  });

  it("answers 409 when validation is asked for before every byte arrived", async () => {
    const { operationId } = await startImport(OWNER, 10);
    await receiveChunk(operationId, OWNER.id, 0, Buffer.from("abc"));
    await expect(validateImport(OWNER, operationId, undefined)).rejects.toMatchObject({ status: 409 });
  });
});

describe("validateImport", () => {
  it("validates a real archive and returns a summary without secrets", async () => {
    const bytes = await exportBytes();
    const { op } = await validated(bytes);
    expect(op.state).toBe("validated");
    const summary = op.result as Record<string, unknown>;
    expect(Object.keys(summary).sort()).toEqual([
      "activeAdmins",
      "appVersion",
      "createdAt",
      "current",
      "encrypted",
      "formatVersion",
      "importerMissing",
      "relation",
      "schemaVersion",
      "tables",
      "uploads",
      "warnings",
    ]);
    expect(summary.formatVersion).toBe(1);
    expect(summary.schemaVersion).toBe(SCHEMA_VERSION);
    expect(summary.relation).toBe("same");
    expect(summary.encrypted).toBe(false);
    expect(summary.importerMissing).toBe(false);
    expect(summary.activeAdmins).toEqual([{ email: "admin@test.do", name: expect.any(String) }]);
    const text = JSON.stringify(summary);
    expect(text).not.toContain("password_hash");
    expect(text).not.toContain("scrypt$");
    expect(text).not.toContain("enc:v1");
    expect((summary.uploads as { count: number }).count).toBeGreaterThan(0);
    const staging = path.join(getDataDir(), "tmp", `import-${op.id}`, "staging");
    expect(fs.existsSync(path.join(staging, "accountai.db"))).toBe(true);
    expect(fs.readdirSync(path.join(staging, "uploads")).length).toBe((summary.uploads as { count: number }).count);
    expect(fs.existsSync(path.join(getDataDir(), "tmp", `import-${op.id}`, "upload.bin"))).toBe(false);
  });

  it("reports the importing admin as missing when their account is not in the archive", async () => {
    const bytes = await exportBytes();
    const { op } = await validated(bytes, undefined, { id: "u-other", email: "otro@test.do" });
    expect((op.result as { importerMissing: boolean }).importerMissing).toBe(true);
  });

  it("asks for the passphrase of a protected archive without touching the upload", async () => {
    const bytes = await exportBytes(PASSPHRASE);
    const operationId = await upload(bytes);
    await expect(validateImport(OWNER, operationId, undefined)).rejects.toMatchObject({ status: 400, message: "El archivo está protegido con frase de contraseña" });
    expect(findOperation(operationId, OWNER.id, Date.now())?.state).toBe("receiving");
  });

  it("opens a protected archive and marks it as encrypted in the summary", async () => {
    const { op } = await validated(await exportBytes(PASSPHRASE), PASSPHRASE);
    expect(op.state).toBe("validated");
    expect((op.result as { encrypted: boolean }).encrypted).toBe(true);
    expect(fs.existsSync(path.join(getDataDir(), "tmp", `import-${op.id}`, "upload.bin"))).toBe(false);
  });

  it("lets the admin retry after a wrong passphrase without uploading again", async () => {
    const bytes = await exportBytes(PASSPHRASE);
    const operationId = await upload(bytes);
    await validateImport(OWNER, operationId, "una frase equivocada pero larga");
    const first = await settle(operationId);
    expect(first.state).toBe("receiving");
    expect(first.error).toBe("Frase de contraseña incorrecta o archivo dañado");
    expect(currentOperation()?.id).toBe(operationId);
    await validateImport(OWNER, operationId, PASSPHRASE);
    const second = await settle(operationId);
    expect(second.state).toBe("validated");
    expect(second.error).toBeNull();
  });

  it("ignores a passphrase given for an archive that is not protected", async () => {
    const { op } = await validated(await exportBytes(), PASSPHRASE);
    expect(op.state).toBe("validated");
    expect((op.result as { encrypted: boolean }).encrypted).toBe(false);
  });

  it("refuses a file that is not a backup and cleans up", async () => {
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(300, 7)]);
    const { message, operationId } = await failedWith(png);
    expect(message).toBe("El archivo no es un respaldo de AccountAI");
    expect(currentOperation()).toBeNull();
    expect(tmpEntries()).toEqual([]);
    const row = getDb().prepare("SELECT detail FROM audit_log WHERE action = 'backup.import_failed' AND entity_id = ?").get(operationId) as { detail: string };
    expect(row.detail).toBe(`stage=format reason=refused bytesReceived=${png.length}`);
  });

  it("records the uploaded size, not the extracted size, when a later stage fails", async () => {
    const bytes = await exportBytes();
    const tampered = await rebuild(bytes, (entries) =>
      entries.map((entry) => {
        if (entry.name !== "accountai.db") return entry;
        const data = Buffer.from(entry.data);
        data[Math.floor(data.length / 2)] = (data[Math.floor(data.length / 2)] ?? 0) ^ 0xff;
        return { ...entry, data };
      }),
    );
    const { operationId } = await failedWith(tampered);
    const row = getDb().prepare("SELECT detail FROM audit_log WHERE action = 'backup.import_failed' AND entity_id = ?").get(operationId) as { detail: string };
    expect(row.detail).toBe(`stage=extract reason=refused bytesReceived=${tampered.length}`);
  });

  it("refuses an archive with a flipped byte in the database or in an upload", async () => {
    const bytes = await exportBytes();
    for (const target of ["accountai.db", "uploads/"]) {
      const tampered = await rebuild(bytes, (entries) =>
        entries.map((entry) => {
          if (!entry.name.startsWith(target)) return entry;
          const data = Buffer.from(entry.data);
          data[Math.floor(data.length / 2)] = (data[Math.floor(data.length / 2)] ?? 0) ^ 0xff;
          return { ...entry, data };
        }),
      );
      const { message } = await failedWith(tampered);
      expect(message, target).toBe("El respaldo está dañado: un archivo no coincide con su huella");
      expect(tmpEntries()).toEqual([]);
    }
  });

  it("refuses a manifest that lists different entries than the archive holds", async () => {
    const bytes = await exportBytes();
    const withExtra = await rebuild(bytes, (entries) => [
      ...entries.slice(0, -1),
      { name: "uploads/extra.bin", method: 0, size: 3, data: Buffer.from("abc") },
      entries[entries.length - 1] as ReadEntry,
    ]);
    expect((await failedWith(withExtra)).message).toBe("El respaldo está dañado: el manifiesto no coincide con el contenido");
    const withoutOne = await rebuild(bytes, (entries) => entries.filter((entry) => !entry.name.startsWith("uploads/")));
    expect((await failedWith(withoutOne)).message).toBe("El respaldo está dañado: el manifiesto no coincide con el contenido");
  });

  it("refuses an archive made with another encryption key", async () => {
    const bytes = await exportBytes();
    const previous = process.env.DATA_ENCRYPTION_KEY;
    process.env.DATA_ENCRYPTION_KEY = "otra-clave-completamente-distinta-0123456789";
    const foreignCheck = encryptText(KEY_CHECK_PLAINTEXT);
    process.env.DATA_ENCRYPTION_KEY = previous;
    const foreign = await rebuild(bytes, (entries) =>
      entries.map((entry) =>
        entry.name === "manifest.json"
          ? { ...entry, data: Buffer.from(JSON.stringify({ ...(JSON.parse(entry.data.toString("utf8")) as object), keyCheck: foreignCheck })) }
          : entry,
      ),
    );
    expect((await failedWith(foreign)).message).toBe(
      "La clave de cifrado no coincide: este respaldo se hizo con otra DATA_ENCRYPTION_KEY. Configure la misma clave en este servidor.",
    );
  });

  it("refuses a newer format version", async () => {
    const bytes = await exportBytes();
    const newer = await rebuild(bytes, (entries) =>
      entries.map((entry) =>
        entry.name === "manifest.json" ? { ...entry, data: Buffer.from(JSON.stringify({ ...(JSON.parse(entry.data.toString("utf8")) as object), formatVersion: 2 })) } : entry,
      ),
    );
    expect((await failedWith(newer)).message).toBe("El archivo fue creado por una versión más nueva de la aplicación");
  });

  it("refuses a hostile archive without leaking paths or hashes", async () => {
    const hostile = makeZip([
      { name: "accountai.db", data: Buffer.from("x") },
      { name: "manifest.json", data: Buffer.from("{}") },
      { name: "../../etc/passwd", data: Buffer.from("x") },
    ]);
    const { message } = await failedWith(hostile);
    expect(message).toBe("El respaldo contiene entradas no permitidas");
    expect(message).not.toMatch(/passwd|\\|\/|[0-9a-f]{40}/);
  });

  it("describes the current data so the screen can compare", async () => {
    const { op } = await validated(await exportBytes());
    const current = (op.result as { current: { clients: number; users: number; uploads: number } }).current;
    expect(current.clients).toBeGreaterThan(0);
    expect(current.users).toBeGreaterThan(0);
    expect(current.uploads).toBeGreaterThan(0);
  });
});

describe("cancel and expiry", () => {
  it("removes the staging area and frees the lock on cancel", async () => {
    const { op } = await validated(await exportBytes());
    await cancelImport(op);
    expect(tmpEntries()).toEqual([]);
    expect(currentOperation()).toBeNull();
    expect(findOperation(op.id, OWNER.id, Date.now())?.state).toBe("cancelled");
  });

  it("expires an idle upload, deletes its files and frees the lock", async () => {
    const { operationId } = await startImport(OWNER, 10);
    await receiveChunk(operationId, OWNER.id, 0, Buffer.from("abc"));
    const later = Date.now() + OPERATION_IDLE_MS + 1000;
    expect(findOperation(operationId, OWNER.id, later)?.state).toBe("expired");
    await vi.waitFor(() => expect(tmpEntries()).toEqual([]));
    expect(currentOperation()).toBeNull();
  });
});

describe("secrets", () => {
  it("never logs the passphrase or any archive content", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bytes = await exportBytes(PASSPHRASE);
    await validated(bytes, "frase-incorrecta-que-no-debe-aparecer");
    expect(JSON.stringify([...info.mock.calls, ...error.mock.calls])).not.toContain("frase-incorrecta");
    expect(sha(bytes)).toHaveLength(64);
  });
});
