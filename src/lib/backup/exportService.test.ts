import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { readZipEntries } from "../../../test/zipRead";
import { sampleClient } from "../../../test/fixtures";
import { createSession } from "../auth";
import { addAttachment, createClient } from "../clientService";
import { decryptText } from "../crypto";
import { SCHEMA_VERSION, getDataDir, getDb, getUploadDir } from "../db";
import { saveEncrypted } from "../fileStore";
import { ServiceError } from "../serviceError";
import { EXPORT_READY_MS } from "./backupConfig";
import { cancelExport, completeExportDownload, openExportFile, startExport, type ExportDeps } from "./exportService";
import { KEY_CHECK_PLAINTEXT, validateManifest } from "./manifest";
import { currentOperation, findOperation, resetOperations } from "./operation";
import { createDecryptStream } from "./passphraseStream";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

const OWNER = { id: "u-admin", email: "admin@test.do" };

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

let counter = 0;

async function addClientWithFile(name: string, bytes: Buffer): Promise<{ clientId: string; storedName: string }> {
  counter += 1;
  const client = createClient(sampleClient({ rnc: `0099${String(counter).padStart(7, "0")}`, name }));
  const storedName = await saveEncrypted(bytes, "doc.pdf");
  addAttachment(client.id, { kind: "anexo", name: "doc.pdf", description: "", mime: "application/pdf", size: bytes.length, storedName });
  return { clientId: client.id, storedName };
}

async function runExport(options: { passphrase?: string } = {}, deps: ExportDeps = {}) {
  const { operationId } = await startExport(OWNER, options, deps);
  const clock = (): number => (deps.now ? deps.now().getTime() : Date.now());
  await vi.waitFor(
    () => {
      const op = findOperation(operationId, OWNER.id, clock());
      expect(["ready", "failed"]).toContain(op?.state);
    },
    { timeout: 20_000, interval: 25 },
  );
  const op = findOperation(operationId, OWNER.id, clock());
  if (!op) throw new Error("operation missing");
  return { operationId, op };
}

function zipPath(operationId: string): string {
  const file = openExportFile(operationId, OWNER.id, Date.now());
  if (!file) throw new Error("no file");
  return file.path;
}

beforeAll(() => {
  getDb();
});

afterEach(async () => {
  await resetOperations();
  fs.rmSync(path.join(getDataDir(), "tmp"), { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("export archive", () => {
  it("contains the snapshot, every regular upload and the manifest last, and nothing else", async () => {
    const bytes = Buffer.from("contenido cifrado de prueba ".repeat(300));
    const { storedName } = await addClientWithFile("Export Co", bytes);
    fs.mkdirSync(path.join(getDataDir(), "padron"), { recursive: true });
    fs.writeFileSync(path.join(getDataDir(), "padron", "padron-1.db"), "cache");
    fs.mkdirSync(path.join(getDataDir(), "safety"), { recursive: true });
    fs.writeFileSync(path.join(getUploadDir(), ".hidden"), "x");
    fs.writeFileSync(path.join(getUploadDir(), "bad name.bin"), "x");
    fs.mkdirSync(path.join(getUploadDir(), "subdir"), { recursive: true });
    fs.writeFileSync(path.join(getUploadDir(), "subdir", "nested.bin"), "x");

    const { operationId, op } = await runExport();
    expect(op.state).toBe("ready");
    const entries = await readZipEntries(zipPath(operationId));
    const names = entries.map((e) => e.name);
    expect(names[0]).toBe("accountai.db");
    expect(names[names.length - 1]).toBe("manifest.json");
    expect(names).toContain(`uploads/${storedName}`);
    for (const name of names) expect(name).toMatch(/^(accountai\.db|manifest\.json|uploads\/[A-Za-z0-9][A-Za-z0-9._-]*)$/);
    expect(
      names.some(
        (n) => n.includes("padron") || n.includes("safety") || n.includes("tmp") || n.includes("-wal") || n.includes("-shm") || n.includes("subdir") || n.includes("hidden"),
      ),
    ).toBe(false);
    const upload = entries.find((e) => e.name === `uploads/${storedName}`);
    expect(upload?.method).toBe(0);
    expect(upload?.data.equals(fs.readFileSync(path.join(getUploadDir(), storedName)))).toBe(true);
    expect(entries.find((e) => e.name === "accountai.db")?.method).toBe(8);
  });

  it("names the file with a UTC timestamp and the right extension", async () => {
    const fixed = new Date("2026-10-16T13:05:09.000Z");
    const plain = await runExport({}, { now: () => fixed });
    expect(openExportFile(plain.operationId, OWNER.id, fixed.getTime())?.filename).toBe("accountai-backup-20261016-130509.zip");
    await resetOperations();
    const sealed = await runExport({ passphrase: "una frase larga y segura 2026" }, { now: () => fixed });
    expect(openExportFile(sealed.operationId, OWNER.id, fixed.getTime())?.filename).toBe("accountai-backup-20261016-130509.aibk");
  });

  it("takes a consistent snapshot without sessions that keeps users and audit rows", async () => {
    createSession("u-admin", false);
    const live = getDb();
    expect((live.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n).toBeGreaterThan(0);
    const { operationId } = await runExport();
    const entries = await readZipEntries(zipPath(operationId));
    const snapshot = path.join(getDataDir(), "tmp", "check.db");
    fs.mkdirSync(path.dirname(snapshot), { recursive: true });
    fs.writeFileSync(snapshot, entries.find((e) => e.name === "accountai.db")?.data ?? Buffer.alloc(0));
    const db = new DatabaseSync(snapshot);
    expect((db.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n).toBe(0);
    expect((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
    expect((db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check).toBe("ok");
    const users = db.prepare("SELECT id, email, password_hash FROM users ORDER BY id").all();
    const liveUsers = live.prepare("SELECT id, email, password_hash FROM users ORDER BY id").all();
    expect(users).toEqual(liveUsers);
    expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n).toBeLessThanOrEqual(
      (live.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n,
    );
    db.close();
    expect(fs.existsSync(`${snapshot}-wal`)).toBe(false);
  });

  it("writes a manifest that validates, with correct hashes, counts and a key check", async () => {
    const { operationId } = await runExport();
    const entries = await readZipEntries(zipPath(operationId));
    const manifest = validateManifest(JSON.parse(entries[entries.length - 1]?.data.toString("utf8") ?? "{}"), SCHEMA_VERSION);
    expect(manifest.schemaVersion).toBe(SCHEMA_VERSION);
    expect(decryptText(manifest.keyCheck)).toBe(KEY_CHECK_PLAINTEXT);
    for (const listed of manifest.entries) {
      const entry = entries.find((e) => e.name === listed.name);
      expect(entry?.size).toBe(listed.size);
      expect(sha(entry?.data ?? Buffer.alloc(0))).toBe(listed.sha256);
    }
    expect(manifest.entries.map((e) => e.name)).toEqual(entries.slice(0, -1).map((e) => e.name));
    const live = getDb();
    expect(manifest.tables.clients).toBe((live.prepare("SELECT COUNT(*) AS n FROM clients").get() as { n: number }).n);
    expect(manifest.tables.users).toBe((live.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n);
    const text = JSON.stringify(manifest);
    expect(text).not.toContain("admin@test.do");
    expect(text).not.toContain("Export Co");
  });

  it("protects the whole archive when a passphrase is given and the plain zip is inside", async () => {
    const passphrase = "una frase larga y segura 2026";
    const { operationId } = await runExport({ passphrase });
    const sealedPath = zipPath(operationId);
    const head = fs.readFileSync(sealedPath).subarray(0, 4).toString("latin1");
    expect(head).toBe("AIBK");
    const opened = path.join(getDataDir(), "tmp", "opened.zip");
    await pipeline(fs.createReadStream(sealedPath), createDecryptStream(passphrase), fs.createWriteStream(opened));
    const names = (await readZipEntries(opened)).map((e) => e.name);
    expect(names[0]).toBe("accountai.db");
    expect(names[names.length - 1]).toBe("manifest.json");
  });

  it("rejects a passphrase that is too short before doing anything", async () => {
    await expect(startExport(OWNER, { passphrase: "corta" })).rejects.toMatchObject({ status: 400 });
    expect(currentOperation()).toBeNull();
  });
});

describe("export consistency", () => {
  it("skips a file deleted after the listing and leaves out a file added after it", async () => {
    const doomed = await addClientWithFile("Doomed Co", Buffer.from("doomed"));
    let added = "";
    const { operationId } = await runExport(
      {},
      {
        hooks: {
          afterList: () => {
            fs.rmSync(path.join(getUploadDir(), doomed.storedName));
            added = "ffffffff-0000-0000-0000-000000000001.bin";
            fs.writeFileSync(path.join(getUploadDir(), added), "late");
          },
        },
      },
    );
    const entries = await readZipEntries(zipPath(operationId));
    const names = entries.map((e) => e.name);
    expect(names).not.toContain(`uploads/${doomed.storedName}`);
    expect(names).not.toContain(`uploads/${added}`);
    const manifest = validateManifest(JSON.parse(entries[entries.length - 1]?.data.toString("utf8") ?? "{}"), SCHEMA_VERSION);
    expect(manifest.uploads.skippedFiles).toBeGreaterThanOrEqual(1);
    fs.rmSync(path.join(getUploadDir(), added), { force: true });
  });

  it("counts attachments the snapshot references but the disk lacks, without failing", async () => {
    const ghost = await addClientWithFile("Ghost Co", Buffer.from("ghost"));
    fs.rmSync(path.join(getUploadDir(), ghost.storedName));
    const { operationId, op } = await runExport();
    expect(op.state).toBe("ready");
    const audit = getDb().prepare("SELECT detail FROM audit_log WHERE action = 'backup.export' AND entity_id = ?").get(operationId) as { detail: string };
    expect(audit.detail).toMatch(/missingReferenced=[1-9]/);
  });
});

describe("export operation", () => {
  it("is busy while another operation exists and frees the lock after the download", async () => {
    const { operationId } = await runExport();
    await expect(startExport(OWNER, {})).rejects.toMatchObject({ status: 409 });
    const file = openExportFile(operationId, OWNER.id, Date.now());
    expect(file?.size).toBeGreaterThan(0);
    expect(fs.existsSync(file?.path ?? "")).toBe(true);
    await completeExportDownload(operationId);
    expect(fs.existsSync(file?.path ?? "")).toBe(false);
    expect(openExportFile(operationId, OWNER.id, Date.now())).toBeNull();
    expect(findOperation(operationId, OWNER.id, Date.now())?.state).toBe("done");
    expect(currentOperation()).toBeNull();
  });

  it("lets a broken download be repeated before the time limit and deletes the file after it", async () => {
    const { operationId } = await runExport();
    const first = openExportFile(operationId, OWNER.id, Date.now());
    const again = openExportFile(operationId, OWNER.id, Date.now() + 60_000);
    expect(again?.path).toBe(first?.path);
    expect(openExportFile(operationId, OWNER.id, Date.now() + EXPORT_READY_MS + 1000)).toBeNull();
    await vi.waitFor(() => expect(fs.existsSync(first?.path ?? "")).toBe(false));
    expect(currentOperation()).toBeNull();
  });

  it("only gives the file to its owner", async () => {
    const { operationId } = await runExport();
    expect(openExportFile(operationId, "someone-else", Date.now())).toBeNull();
  });

  it("deletes the file and frees the lock on cancel", async () => {
    const { operationId, op } = await runExport();
    const file = openExportFile(operationId, OWNER.id, Date.now());
    await cancelExport(op);
    expect(fs.existsSync(file?.path ?? "")).toBe(false);
    expect(currentOperation()).toBeNull();
    expect(findOperation(operationId, OWNER.id, Date.now())?.state).toBe("cancelled");
  });

  it("reports progress in bytes while building and leaves no temp files after finishing", async () => {
    const { operationId, op } = await runExport();
    expect(op.bytesTotal).toBeGreaterThan(0);
    expect(op.bytesDone).toBeGreaterThan(0);
    const leftovers = fs.readdirSync(path.join(getDataDir(), "tmp"));
    expect(leftovers).toEqual([`export-${operationId}.zip`]);
  });
});

describe("export cancelled while building", () => {
  it("never serves the archive and leaves no file behind when cancelled during the snapshot or the listing", async () => {
    for (const phase of ["afterSnapshot", "afterList"] as const) {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const { operationId } = await startExport(OWNER, {}, { hooks: { [phase]: () => gate } });
      const op = findOperation(operationId, OWNER.id, Date.now());
      if (!op) throw new Error("operation missing");
      await cancelExport(op);
      release();
      await vi.waitFor(() => expect(fs.existsSync(path.join(getDataDir(), "tmp")) ? fs.readdirSync(path.join(getDataDir(), "tmp")) : []).toEqual([]), { timeout: 10_000 });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(openExportFile(operationId, OWNER.id, Date.now())).toBeNull();
      expect(findOperation(operationId, OWNER.id, Date.now())?.state).toBe("cancelled");
      expect(fs.existsSync(path.join(getDataDir(), "tmp")) ? fs.readdirSync(path.join(getDataDir(), "tmp")) : []).toEqual([]);
      const rows = getDb().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'backup.export' AND entity_id = ?").get(operationId) as { n: number };
      expect(rows.n).toBe(0);
    }
  });
});

describe("export size limits", () => {
  it("fails early with a clear message when the archive could not be restored", async () => {
    await addClientWithFile("Limit Co", Buffer.from("x".repeat(500)));
    const cases: Partial<{ maxDbBytes: number; maxEntries: number; maxArchiveBytes: number; maxTotalBytes: number; maxUploadBytes: number }>[] = [
      { maxDbBytes: 10 },
      { maxEntries: 2 },
      { maxArchiveBytes: 100 },
      { maxTotalBytes: 100 },
      { maxUploadBytes: 10 },
    ];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const limits of cases) {
      const { operationId, op } = await runExport({}, { limits });
      expect(op.state, JSON.stringify(limits)).toBe("failed");
      expect(op.error).toBe("Los datos superan el tamaño que esta aplicación puede restaurar; no confíe en este respaldo y contacte a soporte");
      expect(openExportFile(operationId, OWNER.id, Date.now())).toBeNull();
      expect(currentOperation()).toBeNull();
      expect(fs.existsSync(path.join(getDataDir(), "tmp")) ? fs.readdirSync(path.join(getDataDir(), "tmp")) : []).toEqual([]);
    }
  });

  it("exports normally with the real limits", async () => {
    expect((await runExport()).op.state).toBe("ready");
  });
});

describe("export failures", () => {
  it("refuses with 507 and the figures when the disk is too full, creating nothing", async () => {
    const statfs = async () => ({ bavail: 10, bsize: 1024 });
    const error = await startExport(OWNER, {}, { statfs }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceError);
    expect((error as ServiceError).status).toBe(507);
    expect((error as ServiceError).message).toContain("No hay espacio suficiente en el disco para generar el respaldo");
    expect((error as ServiceError).message).toMatch(/MB/);
    expect(currentOperation()).toBeNull();
    expect(fs.existsSync(path.join(getDataDir(), "tmp")) ? fs.readdirSync(path.join(getDataDir(), "tmp")) : []).toEqual([]);
  });

  it("marks the operation failed, cleans up and hides internal details when the build breaks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { operationId, op } = await runExport(
      {},
      {
        hooks: {
          afterSnapshot: () => {
            throw new Error("boom C:\\secret\\path SELECT * FROM users");
          },
        },
      },
    );
    expect(op.state).toBe("failed");
    expect(op.error).toBe("No se pudo generar el respaldo");
    expect(JSON.stringify(op)).not.toContain("secret");
    expect(currentOperation()).toBeNull();
    expect(fs.existsSync(path.join(getDataDir(), "tmp")) ? fs.readdirSync(path.join(getDataDir(), "tmp")) : []).toEqual([]);
    expect(findOperation(operationId, OWNER.id, Date.now())?.state).toBe("failed");
  });

  it("allows a new export after a failed one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await runExport(
      {},
      {
        hooks: {
          afterSnapshot: () => {
            throw new Error("boom");
          },
        },
      },
    );
    const next = await runExport();
    expect(next.op.state).toBe("ready");
  });
});

describe("export audit", () => {
  it("records counts and sizes only", async () => {
    const { operationId } = await runExport({ passphrase: "una frase larga y segura 2026" });
    const row = getDb().prepare("SELECT user_email, entity, detail FROM audit_log WHERE action = 'backup.export' AND entity_id = ?").get(operationId) as {
      user_email: string;
      entity: string;
      detail: string;
    };
    expect(row.entity).toBe("backup");
    expect(row.user_email).toBe("admin@test.do");
    expect(row.detail).toMatch(/^entries=\d+ uploads=\d+ archiveBytes=\d+ passphrase=yes skipped=\d+ missingReferenced=\d+$/);
    expect(row.detail).not.toContain("una frase");
    expect(row.detail).not.toContain("@");
  });

  it("never logs the passphrase", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await runExport({ passphrase: "frase-secreta-que-no-debe-aparecer" });
    expect(JSON.stringify([...info.mock.calls, ...error.mock.calls])).not.toContain("frase-secreta");
  });
});
