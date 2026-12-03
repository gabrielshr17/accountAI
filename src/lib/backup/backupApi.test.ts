import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as auditRoute } from "@/app/api/audit/route";
import { GET as fileRoute } from "@/app/api/admin/backup/export/file/route";
import { POST as exportRoute } from "@/app/api/admin/backup/export/route";
import { PUT as chunkRoute } from "@/app/api/admin/backup/import/chunk/route";
import { POST as applyRoute } from "@/app/api/admin/backup/import/apply/route";
import { POST as startRoute } from "@/app/api/admin/backup/import/start/route";
import { POST as validateRoute } from "@/app/api/admin/backup/import/validate/route";
import { DELETE as cancelRoute, GET as operationRoute } from "@/app/api/admin/backup/operation/route";
import { GET as safetyRoute } from "@/app/api/admin/backup/safety/route";
import { GET as meRoute } from "@/app/api/auth/me/route";
import { loginCookie, makeRequest, sampleClient } from "../../../test/fixtures";
import { authenticate, createUser, resetAttempts } from "../auth";
import { createClient } from "../clientService";
import { closeDb, forgetColdStart, getDb } from "../db";
import { makeZip } from "../../../test/zip";
import { readZipEntries } from "../../../test/zipRead";
import { CHUNK_BYTES } from "./backupConfig";
import { resetOperations } from "./operation";

const ORIGIN = "http://localhost:3000";

const PASSWORD = "Admin-Password-2026";

const homeDir = process.env.ACCOUNTAI_DATA_DIR ?? "";

const temps: string[] = [];

let adminCookie = "";

let counter = 0;

function staffCookie(role: "accountant" | "admin" = "accountant", pending = false): string {
  counter += 1;
  const email = `bk${counter}@test.do`;
  createUser(email, `Bk ${counter}`, role, "Staff-Password-123", { mustChangePassword: pending });
  return loginCookie(email, "Staff-Password-123");
}

async function post(handler: (r: never) => Promise<Response>, url: string, body: unknown, cookie: string | undefined = adminCookie, origin: string | undefined = ORIGIN) {
  return handler(makeRequest(url, { method: "POST", cookie, body, origin }) as never);
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

async function ready(id: string, cookie = adminCookie): Promise<Record<string, unknown>> {
  let last: Record<string, unknown> = {};
  await vi.waitFor(
    async () => {
      const res = await operationRoute(makeRequest(`/api/admin/backup/operation?id=${id}`, { cookie }));
      last = await json(res);
      expect(["ready", "validated", "failed", "receiving"]).toContain(last.state);
    },
    { timeout: 30_000, interval: 25 },
  );
  return last;
}

async function exportArchive(passphrase?: string): Promise<Buffer> {
  const started = await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD, ...(passphrase ? { passphrase } : {}) });
  expect(started.status).toBe(202);
  const { operationId } = (await json(started)) as { operationId: string };
  expect((await ready(operationId)).state).toBe("ready");
  const file = await fileRoute(makeRequest(`/api/admin/backup/export/file?id=${operationId}`, { cookie: adminCookie }));
  expect(file.status).toBe(200);
  return Buffer.from(await file.arrayBuffer());
}

async function uploadAll(bytes: Buffer, passphrase?: string): Promise<{ operationId: string; state: Record<string, unknown> }> {
  const started = await post(startRoute, "/api/admin/backup/import/start", { password: PASSWORD, size: bytes.length });
  expect(started.status).toBe(201);
  const { operationId } = (await json(started)) as { operationId: string };
  for (let at = 0; at < bytes.length; at += 200_000) {
    const res = await chunkRoute(
      makeRequest(`/api/admin/backup/import/chunk?id=${operationId}&offset=${at}`, { method: "PUT", cookie: adminCookie, origin: ORIGIN, raw: bytes.subarray(at, at + 200_000) }),
    );
    expect(res.status).toBe(200);
  }
  const validating = await post(validateRoute, "/api/admin/backup/import/validate", { operationId, ...(passphrase ? { passphrase } : {}) });
  expect(validating.status).toBe(202);
  return { operationId, state: await ready(operationId) };
}

async function auditActions(): Promise<{ action: string; detail: string | null }[]> {
  return (await (await auditRoute(makeRequest("/api/audit", { cookie: adminCookie }))).json()) as { action: string; detail: string | null }[];
}

beforeAll(() => {
  getDb();
});

beforeEach(() => {
  resetAttempts();
  adminCookie = loginCookie();
});

afterEach(async () => {
  await resetOperations();
  closeDb();
  process.env.ACCOUNTAI_DATA_DIR = homeDir;
  forgetColdStart();
  fs.rmSync(path.join(homeDir, "tmp"), { recursive: true, force: true });
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

type Call = (cookie: string | undefined, origin: string | undefined) => Promise<Response>;

const routes: { name: string; write: boolean; call: Call }[] = [
  {
    name: "export",
    write: true,
    call: (c, o) => exportRoute(makeRequest("/api/admin/backup/export", { method: "POST", cookie: c, origin: o, body: { password: PASSWORD } })),
  },
  { name: "operation get", write: false, call: (c) => operationRoute(makeRequest(`/api/admin/backup/operation?id=${"0".repeat(32)}`, { cookie: c })) },
  {
    name: "operation delete",
    write: true,
    call: (c, o) => cancelRoute(makeRequest(`/api/admin/backup/operation?id=${"0".repeat(32)}`, { method: "DELETE", cookie: c, origin: o })),
  },
  { name: "export file", write: false, call: (c) => fileRoute(makeRequest(`/api/admin/backup/export/file?id=${"0".repeat(32)}`, { cookie: c })) },
  {
    name: "import start",
    write: true,
    call: (c, o) => startRoute(makeRequest("/api/admin/backup/import/start", { method: "POST", cookie: c, origin: o, body: { password: PASSWORD, size: 10 } })),
  },
  {
    name: "import chunk",
    write: true,
    call: (c, o) => chunkRoute(makeRequest(`/api/admin/backup/import/chunk?id=${"0".repeat(32)}&offset=0`, { method: "PUT", cookie: c, origin: o, raw: Buffer.from("x") })),
  },
  {
    name: "import validate",
    write: true,
    call: (c, o) => validateRoute(makeRequest("/api/admin/backup/import/validate", { method: "POST", cookie: c, origin: o, body: { operationId: "0".repeat(32) } })),
  },
  {
    name: "import apply",
    write: true,
    call: (c, o) =>
      applyRoute(
        makeRequest("/api/admin/backup/import/apply", {
          method: "POST",
          cookie: c,
          origin: o,
          body: { operationId: "0".repeat(32), password: PASSWORD, confirmation: "RESTAURAR" },
        }),
      ),
  },
  { name: "safety", write: false, call: (c) => safetyRoute(makeRequest("/api/admin/backup/safety", { cookie: c })) },
];

describe("authorization of every backup route", () => {
  for (const route of routes) {
    it(`${route.name}: 401 without a session, 403 for an accountant and for a pending password change`, async () => {
      expect((await route.call(undefined, ORIGIN)).status).toBe(401);
      expect((await route.call(staffCookie("accountant"), ORIGIN)).status).toBe(403);
      expect((await route.call(staffCookie("admin", true), ORIGIN)).status).toBe(403);
    });

    it(`${route.name}: never gives an accountant any operation detail`, async () => {
      const text = JSON.stringify(await json(await route.call(staffCookie("accountant"), ORIGIN)));
      expect(text).not.toMatch(/operationId|safety|accountai-backup/);
    });

    it(`${route.name}: no-store on every response`, async () => {
      expect((await route.call(undefined, ORIGIN)).headers.get("cache-control")).toBe("no-store");
      expect((await route.call(adminCookie, ORIGIN)).headers.get("cache-control")).toBe("no-store");
    });

    if (route.write) {
      it(`${route.name}: refuses a cross-origin request and a write without an Origin header`, async () => {
        expect((await route.call(adminCookie, "http://evil.example")).status).toBe(403);
        expect((await route.call(adminCookie, undefined)).status).toBe(403);
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        expect((await route.call(adminCookie, "esto no es un origen")).status).toBe(403);
      });
    }
  }

  it("lets a valid admin through", async () => {
    expect((await routes[8]?.call(adminCookie, ORIGIN))?.status).toBe(200);
    expect((await routes[1]?.call(adminCookie, ORIGIN))?.status).toBe(404);
  });
});

describe("re-authentication", () => {
  it("answers 403 and audits a wrong password, never 401", async () => {
    const res = await post(exportRoute, "/api/admin/backup/export", { password: "contraseña-equivocada" });
    expect(res.status).toBe(403);
    expect((await json(res)).error).toBe("Contraseña incorrecta");
    const rows = (await auditActions()).filter((a) => a.action === "backup.reauth_failed");
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain("equivocada");
  });

  it("answers 400 for a missing or non-string password", async () => {
    for (const body of [{}, { password: 5 }, { password: null }, { password: ["x"] }, []]) expect((await post(exportRoute, "/api/admin/backup/export", body)).status).toBe(400);
  });

  it("locks after five wrong passwords even for the right one, separately from login", async () => {
    const cookie = staffCookie("admin");
    const email = `bk${counter}@test.do`;
    for (let i = 0; i < 5; i += 1) expect((await post(exportRoute, "/api/admin/backup/export", { password: "mala-contraseña-1" }, cookie)).status).toBe(403);
    const locked = await post(exportRoute, "/api/admin/backup/export", { password: "Staff-Password-123" }, cookie);
    expect(locked.status).toBe(429);
    expect((await json(locked)).error).toBe("Demasiados intentos fallidos. Intente de nuevo en unos minutos.");
    expect(authenticate(email, "Staff-Password-123", "local").email).toBe(email);
    expect((await post(startRoute, "/api/admin/backup/import/start", { password: "Staff-Password-123", size: 10 }, cookie)).status).toBe(429);
  });

  it("clears the counter after a correct password", async () => {
    for (let i = 0; i < 4; i += 1) await post(exportRoute, "/api/admin/backup/export", { password: "mala-contraseña-1" });
    const ok = await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD });
    expect(ok.status).toBe(202);
    await resetOperations();
    for (let i = 0; i < 4; i += 1) expect((await post(exportRoute, "/api/admin/backup/export", { password: "mala-contraseña-1" })).status).toBe(403);
  });

  it("checks the password before doing any work", async () => {
    const res = await post(startRoute, "/api/admin/backup/import/start", { password: "mala-contraseña-1", size: 10 });
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(homeDir, "tmp")) ? fs.readdirSync(path.join(homeDir, "tmp")) : []).toEqual([]);
  });
});

describe("export through the routes", () => {
  it("builds, reports progress and streams a valid archive once", async () => {
    createClient(sampleClient({ rnc: `0096${String(Date.now()).slice(-7)}`, name: "Ruta Export" }));
    const started = await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD });
    expect(started.status).toBe(202);
    const { operationId } = (await json(started)) as { operationId: string };
    const status = await ready(operationId);
    expect(status).toMatchObject({ id: operationId, kind: "export", state: "ready" });
    expect(JSON.stringify(status)).not.toMatch(/ownerId|cleanup|tmp/);

    const file = await fileRoute(makeRequest(`/api/admin/backup/export/file?id=${operationId}`, { cookie: adminCookie }));
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/octet-stream");
    expect(file.headers.get("content-disposition")).toMatch(/^attachment; filename="accountai-backup-\d{8}-\d{6}\.zip"$/);
    expect(file.headers.get("cache-control")).toBe("no-store");
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    const bytes = Buffer.from(await file.arrayBuffer());
    expect(Number(file.headers.get("content-length"))).toBe(bytes.length);
    const target = path.join(homeDir, "tmp-check.zip");
    fs.writeFileSync(target, bytes);
    const names = (await readZipEntries(target)).map((e) => e.name);
    fs.rmSync(target);
    expect(names[0]).toBe("accountai.db");
    expect(names[names.length - 1]).toBe("manifest.json");

    await vi.waitFor(async () => {
      const after = await fileRoute(makeRequest(`/api/admin/backup/export/file?id=${operationId}`, { cookie: adminCookie }));
      expect(after.status).toBe(404);
    });
  });

  it("is busy with a second export and hides the file from another admin", async () => {
    const started = await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD });
    const { operationId } = (await json(started)) as { operationId: string };
    expect((await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD })).status).toBe(409);
    await ready(operationId);
    const other = staffCookie("admin");
    expect((await operationRoute(makeRequest(`/api/admin/backup/operation?id=${operationId}`, { cookie: other }))).status).toBe(404);
    expect((await fileRoute(makeRequest(`/api/admin/backup/export/file?id=${operationId}`, { cookie: other }))).status).toBe(404);
    expect((await cancelRoute(makeRequest(`/api/admin/backup/operation?id=${operationId}`, { method: "DELETE", cookie: other, origin: ORIGIN }))).status).toBe(404);
  });

  it("cancels an export and frees the lock", async () => {
    const started = await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD });
    const { operationId } = (await json(started)) as { operationId: string };
    await ready(operationId);
    const cancelled = await cancelRoute(makeRequest(`/api/admin/backup/operation?id=${operationId}`, { method: "DELETE", cookie: adminCookie, origin: ORIGIN }));
    expect(cancelled.status).toBe(200);
    expect(await json(cancelled)).toEqual({ ok: true });
    expect((await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD })).status).toBe(202);
  });

  it("rejects a too short passphrase and a malformed id", async () => {
    expect((await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD, passphrase: "corta" })).status).toBe(400);
    expect((await operationRoute(makeRequest("/api/admin/backup/operation?id=nope", { cookie: adminCookie }))).status).toBe(404);
    expect((await operationRoute(makeRequest("/api/admin/backup/operation", { cookie: adminCookie }))).status).toBe(404);
  });

  it("limits request bodies to 4096 bytes", async () => {
    expect((await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD, padding: "x".repeat(5000) })).status).toBe(400);
  });
});

describe("import through the routes", () => {
  it("answers 409 with the received count for a wrong offset and 413 for an oversized chunk", async () => {
    const started = await post(startRoute, "/api/admin/backup/import/start", { password: PASSWORD, size: 20 });
    const { operationId } = (await json(started)) as { operationId: string };
    const put = (offset: string, raw: Buffer) =>
      chunkRoute(makeRequest(`/api/admin/backup/import/chunk?id=${operationId}&offset=${offset}`, { method: "PUT", cookie: adminCookie, origin: ORIGIN, raw }));
    expect(await json(await put("0", Buffer.from("abcde")))).toEqual({ received: 5 });
    const conflict = await put("0", Buffer.from("abcde"));
    expect(conflict.status).toBe(409);
    expect((await json(conflict)).received).toBe(5);
    expect((await put("-1", Buffer.from("x"))).status).toBe(400);
    expect((await put("abc", Buffer.from("x"))).status).toBe(400);
    expect((await put("5", Buffer.alloc(CHUNK_BYTES + 1))).status).toBe(413);
    expect((await put("5", Buffer.alloc(15))).status).toBe(200);
  });

  it("rejects a chunk for an operation that does not exist", async () => {
    const res = await chunkRoute(
      makeRequest(`/api/admin/backup/import/chunk?id=${"1".repeat(32)}&offset=0`, { method: "PUT", cookie: adminCookie, origin: ORIGIN, raw: Buffer.from("x") }),
    );
    expect(res.status).toBe(404);
  });

  it("validates a real archive without leaking secrets and refuses a hostile one without paths", async () => {
    const archive = await exportArchive();
    await resetOperations();
    const good = await uploadAll(archive);
    expect(good.state.state).toBe("validated");
    expect(JSON.stringify(good.state)).not.toMatch(/password_hash|scrypt\$|enc:v1/);
    await resetOperations();

    const hostile = makeZip([
      { name: "accountai.db", data: Buffer.from("x") },
      { name: "manifest.json", data: Buffer.from("{}") },
      { name: "../../etc/passwd", data: Buffer.from("x") },
    ]);
    const bad = await uploadAll(hostile);
    expect(bad.state.state).toBe("failed");
    expect(String(bad.state.error)).toBe("El respaldo contiene entradas no permitidas");
    expect(String(bad.state.error)).not.toMatch(/passwd|[\\/]/);
  });

  it("protects an archive with a passphrase and asks for it again after a wrong one", async () => {
    const passphrase = "una frase larga y segura 2026";
    const archive = await exportArchive(passphrase);
    await resetOperations();
    const started = await post(startRoute, "/api/admin/backup/import/start", { password: PASSWORD, size: archive.length });
    const { operationId } = (await json(started)) as { operationId: string };
    for (let at = 0; at < archive.length; at += 200_000) {
      await chunkRoute(
        makeRequest(`/api/admin/backup/import/chunk?id=${operationId}&offset=${at}`, {
          method: "PUT",
          cookie: adminCookie,
          origin: ORIGIN,
          raw: archive.subarray(at, at + 200_000),
        }),
      );
    }
    const missing = await post(validateRoute, "/api/admin/backup/import/validate", { operationId });
    expect(missing.status).toBe(400);
    expect((await json(missing)).error).toBe("El archivo está protegido con frase de contraseña");
    await post(validateRoute, "/api/admin/backup/import/validate", { operationId, passphrase: "una frase larga pero equivocada" });
    expect((await ready(operationId)).error).toBe("Frase de contraseña incorrecta o archivo dañado");
    await post(validateRoute, "/api/admin/backup/import/validate", { operationId, passphrase });
    expect((await ready(operationId)).state).toBe("validated");
  });

  it("refuses to apply without the word, with a wrong password, and for an unvalidated operation", async () => {
    const archive = await exportArchive();
    await resetOperations();
    const { operationId } = await uploadAll(archive);
    const apply = (body: Record<string, unknown>) => post(applyRoute, "/api/admin/backup/import/apply", { operationId, ...body });
    expect((await apply({ password: "mala-contraseña-1", confirmation: "RESTAURAR" })).status).toBe(403);
    expect((await apply({ password: PASSWORD, confirmation: "restaurar" })).status).toBe(400);
    expect((await apply({ confirmation: "RESTAURAR" })).status).toBe(400);
    expect((await post(applyRoute, "/api/admin/backup/import/apply", { operationId: "2".repeat(32), password: PASSWORD, confirmation: "RESTAURAR" })).status).toBe(404);
    expect((await post(applyRoute, "/api/admin/backup/import/apply", { operationId: "bad", password: PASSWORD, confirmation: "RESTAURAR" })).status).toBe(404);
  });

  it("restores into another data folder, revokes every session and lists the safety copy", async () => {
    createClient(sampleClient({ rnc: `0095${String(Date.now()).slice(-7)}`, name: "Cliente Restaurado" }));
    const archive = await exportArchive();
    await resetOperations();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), "backup-api-"));
    temps.push(target);
    closeDb();
    process.env.ACCOUNTAI_DATA_DIR = target;
    forgetColdStart();
    getDb();
    const cookie = loginCookie();
    adminCookie = cookie;
    const { operationId } = await uploadAll(archive);
    const applied = await post(applyRoute, "/api/admin/backup/import/apply", { operationId, password: PASSWORD, confirmation: "RESTAURAR" });
    expect(applied.status).toBe(200);
    const body = await json(applied);
    expect(body.loginRequired).toBe(true);
    expect(body.safetyCopy).toMatch(/^pre-import-\d{8}-\d{6}/);
    expect((await meRoute(makeRequest("/api/auth/me", { cookie }))).status).toBe(401);
    const fresh = loginCookie();
    const list = await safetyRoute(makeRequest("/api/admin/backup/safety", { cookie: fresh }));
    const copies = (await list.json()) as { name: string; createdAt: string; bytes: number }[];
    expect(copies.map((c) => c.name)).toEqual([body.safetyCopy]);
    expect(Object.keys(copies[0] ?? {}).sort()).toEqual(["bytes", "createdAt", "name"]);
    expect(JSON.stringify(copies)).not.toContain(target);
    const actions = (await (await auditRoute(makeRequest("/api/audit", { cookie: fresh }))).json()) as { action: string }[];
    expect(actions.some((a) => a.action === "backup.import")).toBe(true);
  }, 60_000);
});

describe("secrets and errors", () => {
  it("never writes a password or passphrase to the audit log or the console", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await post(exportRoute, "/api/admin/backup/export", { password: "contraseña-secreta-mala" });
    await post(exportRoute, "/api/admin/backup/export", { password: PASSWORD, passphrase: "frase-secreta-que-no-debe-aparecer" });
    const text = JSON.stringify([...info.mock.calls, ...error.mock.calls, await auditActions()]);
    expect(text).not.toContain("contraseña-secreta");
    expect(text).not.toContain("frase-secreta");
    expect(text).not.toContain(PASSWORD);
  });

  it("returns json errors without stack, path or sql", async () => {
    const res = await post(startRoute, "/api/admin/backup/import/start", { password: PASSWORD, size: -5 });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await json(res))).not.toMatch(/stack|node_modules|SELECT|[A-Z]:\\/);
  });
});
