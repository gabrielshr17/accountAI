import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleClient } from "../../../test/fixtures";
import { authenticate, createSession, createUser, getSessionUser, listUsers } from "../auth";
import { addAttachment, createClient, getClient, saveCardAs } from "../clientService";
import { setCellAs } from "../complianceService";
import { SCHEMA_VERSION, closeDb, forgetColdStart, getDataDir, getDb, getUploadDir, isInMaintenance, leaveMaintenance } from "../db";
import { readDecrypted, saveEncrypted } from "../fileStore";
import { ServiceError } from "../serviceError";
import { EXPORT_READY_MS, SAFETY_KEEP } from "./backupConfig";
import { completeExportDownload, openExportFile, startExport } from "./exportService";
import { receiveChunk, startImport, validateImport } from "./importService";
import { currentOperation, findOperation, resetOperations } from "./operation";
import { MARKER_FILE, readMarker } from "./recovery";
import { applyImport, type ApplyDeps, type ApplyStep } from "./restoreService";
import { listSafetyCopies } from "./safetyService";

const OWNER = { id: "u-admin", email: "admin@test.do" };

const OTHER_ADMIN = { id: "u-other", email: "otro@test.do" };

const CODES = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [String(i + 1), String(10000 + (i + 1) * 7)]));

const homeDir = process.env.ACCOUNTAI_DATA_DIR ?? "";

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

let counter = 0;

const temps: string[] = [];

function newDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-"));
  temps.push(dir);
  return dir;
}

async function inDir<T>(dir: string, run: () => Promise<T>): Promise<T> {
  closeDb();
  process.env.ACCOUNTAI_DATA_DIR = dir;
  forgetColdStart();
  try {
    return await run();
  } finally {
    closeDb();
    process.env.ACCOUNTAI_DATA_DIR = homeDir;
    forgetColdStart();
  }
}

function adminUser() {
  const user = listUsers().find((u) => u.role === "admin");
  if (!user) throw new Error("no admin");
  return user;
}

async function seedSource(label: string): Promise<{ clientId: string; storedName: string; bytes: Buffer }> {
  counter += 1;
  const client = createClient(sampleClient({ rnc: `0097${String(counter).padStart(7, "0")}`, name: `${label} ${counter}` }));
  const bytes = Buffer.from(`${label} documento ${counter} `.repeat(300));
  const storedName = await saveEncrypted(bytes, "doc.pdf");
  addAttachment(client.id, { kind: "anexo", name: "doc.pdf", description: "", mime: "application/pdf", size: bytes.length, storedName });
  saveCardAs(adminUser(), client.id, { serial: "0000000000001", codes: CODES });
  setCellAs(adminUser(), client.id, { period: "2026-09", obligation: "DGII", status: "NO_APLICA" });
  return { clientId: client.id, storedName, bytes };
}

async function exportBytes(): Promise<Buffer> {
  const { operationId } = await startExport(OWNER, {});
  await vi.waitFor(() => expect(findOperation(operationId, OWNER.id, Date.now())?.state).toBe("ready"), { timeout: 20_000, interval: 25 });
  const file = openExportFile(operationId, OWNER.id, Date.now());
  if (!file) throw new Error("no export file");
  const bytes = fs.readFileSync(file.path);
  await completeExportDownload(operationId);
  return bytes;
}

async function stage(bytes: Buffer, owner = OWNER): Promise<string> {
  const { operationId } = await startImport(owner, bytes.length);
  for (let at = 0; at < bytes.length; at += 256 * 1024) await receiveChunk(operationId, owner.id, at, bytes.subarray(at, at + 256 * 1024));
  await validateImport(owner, operationId, undefined);
  await vi.waitFor(() => expect(["validated", "failed"]).toContain(findOperation(operationId, owner.id, Date.now())?.state), { timeout: 30_000, interval: 25 });
  expect(findOperation(operationId, owner.id, Date.now())?.state).toBe("validated");
  return operationId;
}

const accept = { confirmation: "RESTAURAR", acknowledgeAdminChange: undefined, authorize: () => undefined };

function failAt(step: ApplyStep, also?: ApplyStep): ApplyDeps {
  return {
    hooks: {
      step: (name) => {
        if (name === step || name === also) throw new Error(`injected failure at ${name}`);
      },
    },
  };
}

interface LiveState {
  clients: string[];
  files: Record<string, string>;
  sessions: number;
  users: string[];
}

function liveState(): LiveState {
  const db = getDb();
  const files: Record<string, string> = {};
  for (const name of fs.existsSync(getUploadDir()) ? fs.readdirSync(getUploadDir()) : []) files[name] = sha(fs.readFileSync(path.join(getUploadDir(), name)));
  return {
    clients: (db.prepare("SELECT id FROM clients ORDER BY id").all() as { id: string }[]).map((r) => r.id),
    files,
    sessions: (db.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n,
    users: (db.prepare("SELECT email FROM users ORDER BY email").all() as { email: string }[]).map((r) => r.email),
  };
}

function safetyNames(dir: string): string[] {
  const root = path.join(dir, "safety");
  return fs.existsSync(root) ? fs.readdirSync(root).sort() : [];
}

async function refused(run: () => Promise<unknown>): Promise<ServiceError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ServiceError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

beforeAll(() => {
  getDb();
});

afterEach(async () => {
  leaveMaintenance();
  await resetOperations();
  closeDb();
  process.env.ACCOUNTAI_DATA_DIR = homeDir;
  forgetColdStart();
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("applyImport preconditions", () => {
  it("refuses an unknown operation, an operation that is not validated and an expired one", async () => {
    expect((await refused(() => applyImport(OWNER, "0".repeat(32), accept))).status).toBe(404);
    const { operationId } = await startImport(OWNER, 10);
    expect((await refused(() => applyImport(OWNER, operationId, accept))).status).toBe(409);
    await resetOperations();
    const bytes = await exportBytes();
    const id = await stage(bytes);
    const later = new Date(Date.now() + EXPORT_READY_MS * 100);
    expect((await refused(() => applyImport(OWNER, id, accept, { now: () => later }))).status).toBe(410);
  });

  it("does not let another admin apply an operation", async () => {
    const id = await stage(await exportBytes());
    expect((await refused(() => applyImport(OTHER_ADMIN, id, accept))).status).toBe(404);
  });

  it("changes nothing when re-authentication fails, the word is wrong or the acknowledgement is missing", async () => {
    const id = await stage(await exportBytes());
    const before = liveState();
    const denied = await refused(() =>
      applyImport(OWNER, id, {
        ...accept,
        authorize: () => {
          throw new ServiceError("Contraseña incorrecta", 403);
        },
      }),
    );
    expect(denied.status).toBe(403);
    for (const word of ["restaurar", " RESTAURAR", "", undefined, 5]) expect((await refused(() => applyImport(OWNER, id, { ...accept, confirmation: word }))).status).toBe(400);
    expect(liveState()).toEqual(before);
    expect(readMarker(getDataDir())).toBeNull();
    expect(findOperation(id, OWNER.id, Date.now())?.state).toBe("validated");
  });

  it("asks for an explicit acknowledgement when the importing admin is not in the archive", async () => {
    const id = await stage(await exportBytes(), OTHER_ADMIN);
    expect((await refused(() => applyImport(OTHER_ADMIN, id, accept))).status).toBe(400);
    expect(findOperation(id, OTHER_ADMIN.id, Date.now())?.state).toBe("validated");
  });

  it("refuses with 507 when the disk has no room for the swap", async () => {
    const id = await stage(await exportBytes());
    const error = await refused(() => applyImport(OWNER, id, accept, { statfs: async () => ({ bavail: 1, bsize: 1024 }) }));
    expect(error.status).toBe(507);
    expect(isInMaintenance()).toBe(false);
  });
});

describe("applyImport round trip", () => {
  it("restores clients, credentials, card codes, files, compliance and users into another data folder", async () => {
    const source = await seedSource("Origen");
    createUser("extra@test.do", "Extra Admin", "admin", "Extra-Pass-12345", { mustChangePassword: false });
    getDb().prepare("INSERT INTO client_assignments (client_id, user_id) SELECT ?, id FROM users WHERE email = 'extra@test.do'").run(source.clientId);
    const original = getClient(source.clientId);
    const archive = await exportBytes();
    const sourceUsers = getDb().prepare("SELECT id, email, role, password_hash FROM users ORDER BY id").all();
    const sourceAudit = (getDb().prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;
    const target = newDir();
    fs.mkdirSync(path.join(target, "padron"), { recursive: true });
    fs.writeFileSync(path.join(target, "padron", "padron-1.db"), "cache that must survive");

    await inDir(target, async () => {
      getDb();
      const oldSession = createSession(OWNER.id, false);
      const oldClient = createClient(sampleClient({ rnc: "00970000000", name: "Antes de restaurar" }));
      const id = await stage(archive);
      const result = await applyImport(OWNER, id, accept);

      expect(result.loginRequired).toBe(true);
      expect(result.restored.clients).toBe(liveState().clients.length);
      expect(result.safetyCopy).toMatch(/^pre-import-\d{8}-\d{6}/);
      const restored = getClient(source.clientId);
      expect(restored.rnc).toBe(original.rnc);
      expect(restored.name).toBe(original.name);
      expect(restored.credentials).toEqual(original.credentials);
      expect(restored.credentials.card.codes).toEqual(CODES);
      expect(restored.credentials.card.serial).toBe("0000000000001");
      expect((await readDecrypted(source.storedName)).equals(source.bytes)).toBe(true);
      expect(getDb().prepare("SELECT status FROM compliance_records WHERE client_id = ?").all(source.clientId)).toEqual([{ status: "NO_APLICA" }]);
      expect(getDb().prepare("SELECT COUNT(*) AS n FROM client_assignments WHERE client_id = ?").get(source.clientId)).toEqual({ n: 1 });
      expect(getDb().prepare("SELECT id, email, role, password_hash FROM users ORDER BY id").all()).toEqual(sourceUsers);
      expect((getDb().prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n).toBeGreaterThanOrEqual(sourceAudit);
      expect((getDb().prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n).toBe(0);
      expect(getSessionUser(oldSession.token)).toBeNull();
      expect(authenticate("extra@test.do", "Extra-Pass-12345", "test").email).toBe("extra@test.do");
      expect(liveState().clients).not.toContain(oldClient.id);

      const safety = path.join(target, "safety", result.safetyCopy);
      expect(fs.existsSync(path.join(safety, "accountai.db"))).toBe(true);
      expect(fs.existsSync(path.join(safety, "uploads"))).toBe(true);
      const note = JSON.parse(fs.readFileSync(path.join(safety, "safety.json"), "utf8")) as Record<string, unknown>;
      expect(Object.keys(note).sort()).toEqual(["counts", "createdAt", "createdBy"]);
      expect(fs.existsSync(path.join(target, MARKER_FILE))).toBe(false);
      expect(currentOperation()).toBeNull();
      expect(fs.readFileSync(path.join(target, "padron", "padron-1.db"), "utf8")).toBe("cache that must survive");
      const row = getDb().prepare("SELECT user_email, detail FROM audit_log WHERE action = 'backup.import' AND entity_id = ?").get(id) as { user_email: string; detail: string };
      expect(row.user_email).toBe("admin@test.do");
      expect(row.detail).toMatch(
        new RegExp(`^clients=\\d+ users=\\d+ uploads=\\d+ archiveBytes=${archive.length} schemaVersion=${SCHEMA_VERSION} passphrase=no safetyCopy=${result.safetyCopy}$`),
      );
      expect(row.detail).not.toContain("@");
    });
  }, 60_000);

  it("never adds demo clients or accounts when the archive has no clients", async () => {
    const source = newDir();
    const archive = await inDir(source, async () => {
      getDb();
      return exportBytes();
    });
    const target = newDir();
    const previous = process.env.SEED_DEMO_DATA;
    delete process.env.SEED_DEMO_DATA;
    try {
      await inDir(target, async () => {
        getDb();
        createClient(sampleClient({ rnc: "00970000001", name: "Se reemplaza" }));
        await applyImport(OWNER, await stage(archive), accept);
        expect(liveState().clients).toEqual([]);
        expect(liveState().users).toEqual(["admin@test.do"]);
      });
    } finally {
      process.env.SEED_DEMO_DATA = previous;
    }
  }, 60_000);

  it("answers 503 to every database use while the swap runs and works again after", async () => {
    const archive = await exportBytes();
    const seen: string[] = [];
    const target = newDir();
    await inDir(target, async () => {
      getDb();
      const id = await stage(archive);
      await applyImport(OWNER, id, accept, {
        hooks: {
          step: (name) => {
            if (name !== "afterMoveDb") return;
            expect(isInMaintenance()).toBe(true);
            try {
              getDb();
            } catch (error) {
              seen.push(String((error as ServiceError).status));
            }
          },
        },
      });
      expect(isInMaintenance()).toBe(false);
      expect(() => getDb()).not.toThrow();
    });
    expect(seen).toEqual(["503"]);
  }, 60_000);
});

describe("applyImport rollback", () => {
  const steps: ApplyStep[] = ["afterEnter", "afterMarker", "afterClose", "afterMoveDb", "afterMoveUploads", "afterPlaceDb", "afterPlaceUploads", "afterVerify"];

  it("puts the previous state back when it fails at any step, and a later import works", async () => {
    await seedSource("Estable");
    const archive = await exportBytes();
    const target = newDir();
    await inDir(target, async () => {
      getDb();
      await seedSource("Local");
      createSession(OWNER.id, false);
      const before = liveState();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      for (const step of steps) {
        const id = await stage(archive);
        const error = await refused(() => applyImport(OWNER, id, accept, failAt(step)));
        expect(error.status, step).toBe(500);
        expect(error.message, step).toBe("No se pudo restaurar; se conservaron los datos actuales");
        expect(liveState(), step).toEqual(before);
        expect(readMarker(target), step).toBeNull();
        expect(safetyNames(target), step).toEqual([]);
        expect(isInMaintenance(), step).toBe(false);
        expect(currentOperation(), step).toBeNull();
        expect(
          fs.readdirSync(target).filter((n) => n === MARKER_FILE || n.endsWith(".tmp")),
          step,
        ).toEqual([]);
        const rows = getDb().prepare("SELECT detail FROM audit_log WHERE action = 'backup.import_failed' AND entity_id = ?").all(id) as { detail: string }[];
        expect(rows.length, step).toBe(1);
        expect(rows[0]?.detail, step).toMatch(/^stage=swap reason=[a-z_]+ bytesReceived=\d+$/);
      }
      const id = await stage(archive);
      const result = await applyImport(OWNER, id, accept);
      expect(result.restored.clients).toBeGreaterThan(0);
    });
  }, 120_000);

  it("stays closed with the marker in place when the rollback itself fails, and recovers on the next start", async () => {
    const archive = await exportBytes();
    const target = newDir();
    await inDir(target, async () => {
      getDb();
      await seedSource("Intacto");
      const before = liveState();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const id = await stage(archive);
      const error = await refused(() => applyImport(OWNER, id, accept, failAt("afterPlaceDb", "duringRollback")));
      expect(error.status).toBe(500);
      expect(isInMaintenance()).toBe(true);
      expect(readMarker(target)).not.toBeNull();
      expect(() => getDb()).toThrowError(/Mantenimiento/);
      leaveMaintenance();
      closeDb();
      forgetColdStart();
      expect(liveState()).toEqual(before);
      expect(readMarker(target)).toBeNull();
    });
  }, 60_000);
});

describe("applyImport after the commit point", () => {
  it("keeps the restored data and reports success when only the cleanup fails", async () => {
    const archive = await exportBytes();
    const target = newDir();
    await inDir(target, async () => {
      getDb();
      createClient(sampleClient({ rnc: "00970000009", name: "Se reemplaza" }));
      const id = await stage(archive);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const result = await applyImport(OWNER, id, accept, failAt("afterCommit"));
      expect(result.safetyCopy).toMatch(/^pre-import-/);
      expect(isInMaintenance()).toBe(false);
      expect(getDb().prepare("SELECT COUNT(*) AS n FROM clients WHERE rnc = ?").get("00970000009")).toEqual({ n: 0 });
      expect(readMarker(target)).toMatchObject({ phase: "committed" });
      expect(safetyNames(target)).toEqual([result.safetyCopy]);
      expect(currentOperation()).toBeNull();
    });
  }, 60_000);
});

describe("safety copies", () => {
  it("keeps only the newest two, lists them with counts only, and a failed import prunes nothing", async () => {
    const archive = await exportBytes();
    const target = newDir();
    await inDir(target, async () => {
      getDb();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const names: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const at = new Date(Date.UTC(2026, 9, 16, 12, 0, i * 5));
        const result = await applyImport(OWNER, await stage(archive), accept, { now: () => at });
        names.push(result.safetyCopy);
        expect(result.safetyCopy).toBe(`pre-import-20261016-1200${String(i * 5).padStart(2, "0")}`);
      }
      expect(safetyNames(target)).toEqual(names.slice(1));
      expect(SAFETY_KEEP).toBe(2);
      const failedId = await stage(archive);
      await refused(() => applyImport(OWNER, failedId, accept, failAt("afterPlaceDb")));
      expect(safetyNames(target)).toEqual(names.slice(1));
      const listed = listSafetyCopies(target);
      expect(listed.map((c) => c.name)).toEqual([...names.slice(1)].reverse());
      for (const copy of listed) {
        expect(Object.keys(copy).sort()).toEqual(["bytes", "createdAt", "name"]);
        expect(copy.bytes).toBeGreaterThan(0);
        expect(JSON.stringify(copy)).not.toContain(target);
      }
    });
  }, 120_000);

  it("gives a colliding timestamp a numeric suffix", async () => {
    const archive = await exportBytes();
    const target = newDir();
    await inDir(target, async () => {
      getDb();
      const at = new Date(Date.UTC(2026, 9, 16, 13, 0, 0));
      const first = await applyImport(OWNER, await stage(archive), accept, { now: () => at });
      const second = await applyImport(OWNER, await stage(archive), accept, { now: () => at });
      expect(first.safetyCopy).toBe("pre-import-20261016-130000");
      expect(second.safetyCopy).toBe("pre-import-20261016-130000-1");
    });
  }, 60_000);
});

describe("restore secrets", () => {
  it("logs and audits no password, passphrase or client data", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedSource("Secreto");
    const archive = await exportBytes();
    const target = newDir();
    await inDir(target, async () => {
      getDb();
      const id = await stage(archive);
      await refused(() => applyImport(OWNER, id, accept, failAt("afterPlaceDb")));
      const rows = JSON.stringify(getDb().prepare("SELECT detail FROM audit_log WHERE action LIKE 'backup.%'").all());
      expect(rows).not.toContain("Secreto");
      expect(rows).not.toContain("0000000000001");
    });
    expect(JSON.stringify([...info.mock.calls, ...error.mock.calls])).not.toMatch(/Secreto|0000000000001|Admin-Password/);
  }, 60_000);
});
