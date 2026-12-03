import path from "node:path";
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as auditRoute } from "@/app/api/audit/route";
import { GET as localAdminRoute } from "@/app/api/rnc/[id]/local-admin/route";
import { loginCookie, makeRequest } from "../../test/fixtures";
import { createUser } from "./auth";
import { replaceConsultaLimiter } from "./dgiiConsulta/consultaLimiter";
import { replaceConsultaService, type ConsultaService } from "./dgiiConsulta/consultaService";
import type { LocalAdminLookup } from "./types";
import { createRateLimiter } from "./rateLimit";

let counter = 0;

function fakeService(result: LocalAdminLookup | Error): { service: ConsultaService; lookup: ReturnType<typeof vi.fn> } {
  const lookup = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  return { service: { lookup, size: () => 0 }, lookup };
}

function get(id: string, cookie?: string, query = "") {
  return localAdminRoute(makeRequest(`/api/rnc/${encodeURIComponent(id)}/local-admin${query}`, { cookie }), { params: Promise.resolve({ id }) });
}

function staffCookie(): string {
  counter += 1;
  const email = `localadmin${counter}@test.do`;
  createUser(email, `Local ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false });
  return loginCookie(email, "staff-password-12");
}

async function audit(cookie: string): Promise<{ action: string; detail: string | null }[]> {
  return (await (await auditRoute(makeRequest("/api/audit", { cookie }))).json()) as { action: string; detail: string | null }[];
}

afterEach(() => {
  replaceConsultaLimiter(undefined);
  replaceConsultaService(undefined);
  vi.restoreAllMocks();
});

describe("GET /api/rnc/[id]/local-admin", () => {
  it("requires a session", async () => {
    replaceConsultaService(fakeService({ state: "not_found" }).service);
    expect((await get("101010632")).status).toBe(401);
  });

  it("rejects an invalid id with the shared message", async () => {
    const { service, lookup } = fakeService({ state: "not_found" });
    replaceConsultaService(service);
    const res = await get("12345", loginCookie());
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("RNC o cédula inválido: debe tener 9 dígitos (empresa) u 11 (cédula)");
    expect(lookup).not.toHaveBeenCalled();
  });

  it("answers each of the four states with status 200 and no caching", async () => {
    const cookie = loginCookie();
    const states: LocalAdminLookup[] = [{ state: "found", localAdmin: "ADM LOCAL GGC" }, { state: "not_found" }, { state: "no_local_admin" }, { state: "unavailable" }];
    for (const expected of states) {
      replaceConsultaService(fakeService(expected).service);
      const res = await get("101010632", cookie);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual(expected);
    }
  });

  it("cleans a pasted id before the lookup", async () => {
    const { service, lookup } = fakeService({ state: "not_found" });
    replaceConsultaService(service);
    await get("402-9988776-9", loginCookie());
    expect(lookup).toHaveBeenCalledWith("40299887769", { refresh: false });
  });

  it("limits each user to 30 lookups per rolling minute", async () => {
    let now = 1_000_000;
    replaceConsultaLimiter(createRateLimiter({ limit: 30, windowMs: 60_000, now: () => now }));
    replaceConsultaService(fakeService({ state: "not_found" }).service);
    const first = staffCookie();
    const second = staffCookie();
    for (let i = 0; i < 30; i += 1) expect((await get("101010632", first)).status).toBe(200);
    const blocked = await get("101010632", first);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await get("101010632", second)).status).toBe(200);
    now += 60_001;
    expect((await get("101010632", first)).status).toBe(200);
  });

  it("?refresh=1 re-scrapes after an unavailable and counts against the limit", async () => {
    const now = 1_000_000;
    replaceConsultaLimiter(createRateLimiter({ limit: 30, windowMs: 60_000, now: () => now }));
    const { service, lookup } = fakeService({ state: "unavailable" });
    replaceConsultaService(service);
    const cookie = staffCookie();
    expect((await get("101010632", cookie)).status).toBe(200);
    expect(lookup).toHaveBeenLastCalledWith("101010632", { refresh: false });
    expect((await get("101010632", cookie, "?refresh=1")).status).toBe(200);
    expect(lookup).toHaveBeenLastCalledWith("101010632", { refresh: true });
    for (let i = 0; i < 28; i += 1) expect((await get("101010632", cookie, "?refresh=1")).status).toBe(200);
    const blocked = await get("101010632", cookie, "?refresh=1");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("?refresh=other is treated as a normal lookup", async () => {
    const { service, lookup } = fakeService({ state: "not_found" });
    replaceConsultaService(service);
    const res = await get("101010632", loginCookie(), "?refresh=other");
    expect(res.status).toBe(200);
    expect(lookup).toHaveBeenCalledWith("101010632", { refresh: false });
  });

  it("audits a refresh in the detail", async () => {
    const cookie = loginCookie();
    replaceConsultaService(fakeService({ state: "found", localAdmin: "ADM LOCAL GGC" }).service);
    await get("40299887769", cookie, "?refresh=1");
    const rows = (await audit(cookie)).filter((a) => a.action === "rnc.localadmin");
    expect(rows.map((r) => r.detail)).toContain("402******** found refresh");
  });

  it("audits with the masked id and the outcome only", async () => {
    const cookie = loginCookie();
    replaceConsultaService(fakeService({ state: "found", localAdmin: "ADM LOCAL GGC" }).service);
    await get("40299887769", cookie);
    replaceConsultaService(fakeService({ state: "unavailable" }).service);
    await get("40299887769", cookie);
    const rows = (await audit(cookie)).filter((a) => a.action === "rnc.localadmin");
    expect(rows.map((r) => r.detail)).toEqual(expect.arrayContaining(["402******** found", "402******** unavailable"]));
    const everything = JSON.stringify(rows);
    expect(everything).not.toContain("40299887769");
    expect(everything).not.toContain("GGC");
  });

  it("does not audit rejected or limited calls", async () => {
    const cookie = loginCookie();
    const count = async () => (await audit(cookie)).filter((a) => a.action === "rnc.localadmin").length;
    const before = await count();
    await get("abc", cookie);
    replaceConsultaLimiter(createRateLimiter({ limit: 0, windowMs: 60_000 }));
    expect((await get("101010632", cookie)).status).toBe(429);
    expect(await count()).toBe(before);
  });

  it("answers 500 only for an unexpected internal error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    replaceConsultaService(fakeService(new Error("boom")).service);
    expect((await get("101010632", loginCookie())).status).toBe(500);
  });

  it("has a route file next to the lookup route", () => {
    const route = path.resolve(__dirname, "..", "app", "api", "rnc", "[id]", "local-admin", "route.ts");
    expect(fs.existsSync(route)).toBe(true);
  });
});
