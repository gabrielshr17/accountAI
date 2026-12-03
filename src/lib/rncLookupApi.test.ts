import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as auditRoute } from "@/app/api/audit/route";
import { GET as lookupRoute } from "@/app/api/rnc/[id]/route";
import { latin1, makeZip } from "../../test/zip";
import { loginCookie, makeRequest } from "../../test/fixtures";
import { createUser } from "./auth";
import { replaceLookupLimiter } from "./padron/lookupLimiter";
import { createPadronService, replacePadronService } from "./padron/padronService";
import { createRateLimiter } from "./rateLimit";

const ROWS = [
  "101010632|BANCO POPULAR DOMINICANO S A BANCO MULTIPLE|NOMBRE COMERCIAL PRUEBA|BANCOS MULTIPLES| | | | |15/08/1984|activo|NORMAL",
  "40299887769|COMERCIAL LAS PALMAS||SERVICIOS DE EXPENDIO DE COMID| | | | |26/10/2018|ACTIVO|NORMAL",
  "00500377890|JOSE GARCIA DEL ROSARIO||CASAS DE EMPEÑO| | | | ||SUSPENDIDO|NORMAL",
];

let dir = "";
let counter = 0;

function ready(): Promise<void> {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rnc-api-"));
  const body = makeZip([{ name: "DGII_RNC.TXT", data: latin1(ROWS.join("\n")) }]);
  const service = createPadronService({
    fetchImpl: (async () => new Response(new Uint8Array(body), { status: 200, headers: { etag: '"v1"' } })) as typeof fetch,
    now: () => Date.now(),
    dataDir: dir,
    minRows: 3,
  });
  replacePadronService(service);
  return service.ensureFresh();
}

function get(id: string, cookie?: string) {
  return lookupRoute(makeRequest(`/api/rnc/${encodeURIComponent(id)}`, { cookie }), { params: Promise.resolve({ id }) });
}

function staffCookie(options: Parameters<typeof createUser>[4] = {}): string {
  counter += 1;
  const email = `rnc${counter}@test.do`;
  createUser(email, `Rnc ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false, ...options });
  return loginCookie(email, "staff-password-12");
}

async function audit(cookie: string): Promise<{ action: string; detail: string | null; entityId: string | null }[]> {
  return (await (await auditRoute(makeRequest("/api/audit", { cookie }))).json()) as { action: string; detail: string | null; entityId: string | null }[];
}

beforeAll(async () => {
  await ready();
});

afterEach(() => {
  replaceLookupLimiter(undefined);
  vi.restoreAllMocks();
});

describe("GET /api/rnc/[id]", () => {
  it("returns the record with exactly the allowed fields and no caching", async () => {
    const res = await get("101010632", loginCookie());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { state: string; record: Record<string, string> };
    expect(body.state).toBe("found");
    expect(Object.keys(body.record).sort()).toEqual(["activity", "estado", "id", "name"]);
    expect(body.record).toEqual({ id: "101010632", name: "BANCO POPULAR DOMINICANO S A BANCO MULTIPLE", activity: "BANCOS MULTIPLES", estado: "ACTIVO" });
    const text = JSON.stringify(body);
    expect(text).not.toContain("NOMBRE COMERCIAL PRUEBA");
    expect(text).not.toContain("NORMAL");
    expect(text).not.toContain("1984");
  });

  it("answers not found for an unknown valid id", async () => {
    const res = await get("999999999", loginCookie());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "not_found" });
  });

  it("cleans a pasted id before looking it up", async () => {
    const res = await get("402-9988776-9", loginCookie());
    expect(((await res.json()) as { record: { id: string } }).record.id).toBe("40299887769");
  });

  it("rejects ids that are not 9 or 11 digits without auditing", async () => {
    const cookie = loginCookie();
    const before = (await audit(cookie)).length;
    for (const bad of ["abc", "1234", "1234567890", "123456789012"]) {
      const res = await get(bad, cookie);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("RNC o cédula inválido: debe tener 9 dígitos (empresa) u 11 (cédula)");
    }
    expect((await audit(cookie)).length).toBe(before);
  });

  it("requires a session and a finished password change", async () => {
    expect((await get("101010632")).status).toBe(401);
    createUser("forced-rnc@test.do", "Forced", "accountant", "temporary-pass-1");
    const forced = loginCookie("forced-rnc@test.do", "temporary-pass-1");
    const res = await get("101010632", forced);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("Debe cambiar su contraseña");
  });

  it("lets a read-only accountant look up", async () => {
    const cookie = staffCookie({ permissions: { createClients: false, editClients: false } });
    expect((await get("101010632", cookie)).status).toBe(200);
  });

  it("limits each user to 30 lookups per rolling minute", async () => {
    let now = 1_000_000;
    replaceLookupLimiter(createRateLimiter({ limit: 30, windowMs: 60_000, now: () => now }));
    const first = staffCookie();
    const second = staffCookie();
    for (let i = 0; i < 30; i += 1) expect((await get("101010632", first)).status).toBe(200);
    const blocked = await get("101010632", first);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(((await blocked.json()) as { error: string }).error).toBe("Demasiadas consultas. Espere un momento.");
    expect((await get("101010632", second)).status).toBe(200);
    now += 60_001;
    expect((await get("101010632", first)).status).toBe(200);
  });

  it("audits found lookups with a masked id and nothing else", async () => {
    const cookie = loginCookie();
    await get("40299887769", cookie);
    const rows = (await audit(cookie)).filter((a) => a.action === "rnc.lookup");
    const mine = rows.find((a) => a.detail === "402********* found" || a.detail === "402******** found");
    expect(mine).toBeDefined();
    const everything = JSON.stringify(rows);
    expect(everything).not.toContain("40299887769");
    expect(everything).not.toContain("PALMAS");
  });

  it("does not audit rejected, limited or unavailable lookups", async () => {
    const cookie = loginCookie();
    const count = async () => (await audit(cookie)).filter((a) => a.action === "rnc.lookup").length;
    const before = await count();
    await get("abc", cookie);
    replaceLookupLimiter(createRateLimiter({ limit: 0, windowMs: 60_000 }));
    expect((await get("101010632", cookie)).status).toBe(429);
    replaceLookupLimiter(undefined);
    replacePadronService(
      createPadronService({
        fetchImpl: (async () => {
          throw new Error("offline");
        }) as typeof fetch,
        now: () => Date.now(),
        dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "rnc-empty-")),
      }),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await get("101010632", cookie);
    expect(await res.json()).toEqual({ state: "unavailable", reason: "not_loaded" });
    expect(await count()).toBe(before);
    await ready();
  });

  it("exposes only the lookup route under /api/rnc", () => {
    const rnc = path.resolve(__dirname, "..", "app", "api", "rnc");
    const entries = fs.readdirSync(rnc, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
    expect(entries.map((e) => path.relative(rnc, path.join(e.parentPath, e.name))).sort()).toEqual([path.join("[id]", "local-admin", "route.ts"), path.join("[id]", "route.ts")]);
    expect(fs.readdirSync(rnc)).toEqual(["[id]"]);
  });
});
