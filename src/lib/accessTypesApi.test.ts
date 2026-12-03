import { afterEach, describe, expect, it, vi } from "vitest";
import { DELETE as deleteRoute, PUT as putRoute } from "@/app/api/access-types/[id]/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/access-types/route";
import { loginCookie, makeRequest } from "../../test/fixtures";
import { ApiClient, ApiError } from "./apiClient";
import { listAudit } from "./audit";
import { createUser } from "./auth";
import { getDb } from "./db";
import type { AccessType } from "./types";

interface ConfirmationBody {
  error: string;
  code: string;
  changes: { field: string; from: string; to: string }[];
  confirmToken: string;
  expiresAt: string;
}

let counter = 0;

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function adminCookie(): string {
  return loginCookie();
}

function accountantCookie(): string {
  counter += 1;
  const email = `at-acc-${counter}@test.do`;
  createUser(email, `Contador ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false });
  return loginCookie(email, "staff-password-12");
}

function secondAdminCookie(): string {
  counter += 1;
  const email = `at-admin-${counter}@test.do`;
  createUser(email, `Admin ${counter}`, "admin", "staff-password-12", { mustChangePassword: false });
  return loginCookie(email, "staff-password-12");
}

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  counter += 1;
  return {
    slug: `api-portal-${counter}`,
    name: "Portal API",
    shortName: "API",
    url: "https://portal.gob.do/login",
    group: "consulta",
    fields: [{ key: "usuario", label: "Usuario", kind: "text", required: true }],
    ...overrides,
  };
}

const list = (cookie?: string) => listRoute(makeRequest("/api/access-types", { cookie }));
const create = (cookie: string | undefined, body: unknown) => createRoute(makeRequest("/api/access-types", { method: "POST", cookie, body }));
const update = (id: string, cookie: string | undefined, body: unknown) => putRoute(makeRequest(`/api/access-types/${id}`, { method: "PUT", cookie, body }), ctx(id));
const remove = (id: string, cookie: string | undefined) => deleteRoute(makeRequest(`/api/access-types/${id}`, { method: "DELETE", cookie }), ctx(id));

async function createdType(): Promise<AccessType> {
  const response = await create(adminCookie(), payload());
  return (await response.json()) as AccessType;
}

function storedUrl(id: string): string {
  return (getDb().prepare("SELECT url FROM access_types WHERE id = ?").get(id) as { url: string }).url;
}

async function dryRunToken(url: string, cookie = adminCookie()): Promise<string> {
  const response = await update(UAF_ID, cookie, { url, dryRun: true });
  return ((await response.json()) as ConfirmationBody).confirmToken;
}

const UAF_ID = "builtin-uaf";

describe("GET /api/access-types", () => {
  it("returns 401 without a session", async () => {
    expect((await list()).status).toBe(401);
  });

  it("returns only active types to accountants and all to admins", async () => {
    const created = await createdType();
    await remove(created.id, adminCookie());
    const forAccountant = (await (await list(accountantCookie())).json()) as { accessTypes: AccessType[] };
    expect(forAccountant.accessTypes.every((t) => t.active)).toBe(true);
    expect(forAccountant.accessTypes.some((t) => t.id === created.id)).toBe(false);
    const forAdmin = (await (await list(adminCookie())).json()) as { accessTypes: AccessType[] };
    expect(forAdmin.accessTypes.some((t) => t.id === created.id && !t.active)).toBe(true);
    expect(forAdmin.accessTypes.some((t) => t.slug === "uaf")).toBe(true);
  });
});

describe("POST /api/access-types", () => {
  it("returns 401 without a session and 403 for accountants", async () => {
    expect((await create(undefined, payload())).status).toBe(401);
    expect((await create(accountantCookie(), payload())).status).toBe(403);
  });

  it("creates a type with 201 and the created body", async () => {
    const response = await create(adminCookie(), payload({ slug: "api-created", name: "Creado" }));
    expect(response.status).toBe(201);
    const body = (await response.json()) as AccessType;
    expect(body.slug).toBe("api-created");
    expect(body.name).toBe("Creado");
    expect(body.builtin).toBe(false);
  });

  it("returns 400 for invalid payloads and 409 for a duplicate slug", async () => {
    expect((await create(adminCookie(), payload({ url: "http://portal.gob.do" }))).status).toBe(400);
    expect((await create(adminCookie(), payload({ name: "" }))).status).toBe(400);
    expect((await create(adminCookie(), payload({ slug: "api-dup" }))).status).toBe(201);
    expect((await create(adminCookie(), payload({ slug: "API-DUP" }))).status).toBe(409);
  });

  it("returns 400 for a malformed JSON body", async () => {
    const request = makeRequest("/api/access-types", { method: "POST", cookie: adminCookie() });
    const broken = new Request(request.url, { method: "POST", headers: request.headers, body: "{" });
    const { NextRequest } = await import("next/server");
    const response = await createRoute(new NextRequest(broken));
    expect(response.status).toBe(400);
  });
});

describe("PUT /api/access-types/[id]", () => {
  it("returns 401 and 403 for unauthenticated and non-admin callers", async () => {
    const created = await createdType();
    expect((await update(created.id, undefined, { name: "X" })).status).toBe(401);
    expect((await update(created.id, accountantCookie(), { name: "X" })).status).toBe(403);
  });

  it("returns 404 for an unknown id", async () => {
    expect((await update("missing-id", adminCookie(), { name: "X" })).status).toBe(404);
  });

  it("updates a non-builtin type without a token", async () => {
    const created = await createdType();
    const response = await update(created.id, adminCookie(), { name: "Renombrado", url: "https://nuevo.gob.do/x" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as AccessType;
    expect(body.name).toBe("Renombrado");
    expect(body.url).toBe("https://nuevo.gob.do/x");
  });

  it("reactivates an inactive type with active true", async () => {
    const created = await createdType();
    await remove(created.id, adminCookie());
    const response = await update(created.id, adminCookie(), { active: true });
    expect(response.status).toBe(200);
    expect(((await response.json()) as AccessType).active).toBe(true);
  });

  it("returns 400 when the slug changes", async () => {
    const created = await createdType();
    expect((await update(created.id, adminCookie(), { slug: "otro-slug" })).status).toBe(400);
  });

  it("returns 409 CONFIRMATION_REQUIRED with the full payload for a builtin edit", async () => {
    const before = storedUrl(UAF_ID);
    const target = "https://goaml.uaf.gob.do/Account/Other";
    const response = await update(UAF_ID, adminCookie(), { url: target });
    expect(response.status).toBe(409);
    const body = (await response.json()) as ConfirmationBody;
    expect(body.code).toBe("CONFIRMATION_REQUIRED");
    expect(typeof body.error).toBe("string");
    expect(body.changes).toContainEqual({ field: "url", from: before, to: target });
    expect(body.confirmToken.length).toBeGreaterThan(10);
    expect(Number.isNaN(Date.parse(body.expiresAt))).toBe(false);
    expect(storedUrl(UAF_ID)).toBe(before);
  });

  it("returns 200 with the preview and applies nothing on dryRun", async () => {
    const before = storedUrl(UAF_ID);
    const response = await update(UAF_ID, adminCookie(), { url: "https://goaml.uaf.gob.do/Account/Dry", dryRun: true });
    expect(response.status).toBe(200);
    const body = (await response.json()) as ConfirmationBody & { applied: boolean };
    expect(body.applied).toBe(false);
    expect(body.changes.map((c) => c.field)).toContain("url");
    expect(body.confirmToken.length).toBeGreaterThan(10);
    expect(Number.isNaN(Date.parse(body.expiresAt))).toBe(false);
    expect(storedUrl(UAF_ID)).toBe(before);
  });

  it("returns 403 CONFIRMATION_MISMATCH for a wrong token", async () => {
    const response = await update(UAF_ID, adminCookie(), { url: "https://goaml.uaf.gob.do/Account/Wrong", confirm: true, confirmToken: "not-a-real-token" });
    expect(response.status).toBe(403);
    expect(((await response.json()) as ConfirmationBody).code).toBe("CONFIRMATION_MISMATCH");
  });

  it("returns 403 for a token issued to another admin", async () => {
    const target = "https://goaml.uaf.gob.do/Account/Other-admin";
    const token = await dryRunToken(target);
    const response = await update(UAF_ID, secondAdminCookie(), { url: target, confirm: true, confirmToken: token });
    expect(response.status).toBe(403);
    expect(((await response.json()) as ConfirmationBody).code).toBe("CONFIRMATION_MISMATCH");
  });

  it("returns 403 for a token issued for a different diff", async () => {
    const token = await dryRunToken("https://goaml.uaf.gob.do/Account/A");
    const response = await update(UAF_ID, adminCookie(), { url: "https://goaml.uaf.gob.do/Account/B", confirm: true, confirmToken: token });
    expect(response.status).toBe(403);
    expect(((await response.json()) as ConfirmationBody).code).toBe("CONFIRMATION_MISMATCH");
  });

  it("applies with the right token, audits field names only, then rejects reuse", async () => {
    const target = "https://goaml.uaf.gob.do/Account/Confirmed";
    const token = await dryRunToken(target);
    const applied = await update(UAF_ID, adminCookie(), { url: target, confirm: true, confirmToken: token });
    expect(applied.status).toBe(200);
    expect(((await applied.json()) as AccessType).url).toBe(target);
    expect(storedUrl(UAF_ID)).toBe(target);
    const entry = listAudit().find((e) => e.action === "access_type.update" && e.detail?.includes("changed=url"));
    expect(entry).toBeDefined();
    expect(entry?.detail).not.toContain(target);
    const reused = await update(UAF_ID, adminCookie(), { url: target, confirm: true, confirmToken: token });
    expect(reused.status).toBe(409);
    expect(((await reused.json()) as ConfirmationBody).code).toBe("CONFIRMATION_EXPIRED");
  });

  it("returns 409 CONFIRMATION_EXPIRED for a token older than five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const target = "https://goaml.uaf.gob.do/Account/Expired";
      const token = await dryRunToken(target);
      vi.setSystemTime(Date.now() + 6 * 60 * 1000);
      const response = await update(UAF_ID, adminCookie(), { url: target, confirm: true, confirmToken: token });
      expect(response.status).toBe(409);
      expect(((await response.json()) as ConfirmationBody).code).toBe("CONFIRMATION_EXPIRED");
    } finally {
      vi.useRealTimers();
    }
  });

  it("toggles a built-in through PUT without a token and audits each change", async () => {
    const off = await update("builtin-sisalril", adminCookie(), { active: false });
    expect(off.status).toBe(200);
    expect(((await off.json()) as AccessType).active).toBe(false);
    const on = await update("builtin-sisalril", adminCookie(), { active: true });
    expect(on.status).toBe(200);
    expect(((await on.json()) as AccessType).active).toBe(true);
    const actions = listAudit(200)
      .filter((a) => a.entityId === "builtin-sisalril")
      .map((a) => a.action)
      .sort();
    expect(actions).toEqual(["access_type.activate", "access_type.deactivate"]);
  });

  it("returns 403 and 401 when a non-admin or anonymous caller toggles a built-in", async () => {
    expect((await update("builtin-sisalril", accountantCookie(), { active: false })).status).toBe(403);
    expect((await update("builtin-sisalril", undefined, { active: false })).status).toBe(401);
  });
});

describe("DELETE /api/access-types/[id]", () => {
  it("returns 401 and 403 for unauthenticated and non-admin callers", async () => {
    const created = await createdType();
    expect((await remove(created.id, undefined)).status).toBe(401);
    expect((await remove(created.id, accountantCookie())).status).toBe(403);
  });

  it("deactivates a custom type and keeps the row", async () => {
    const created = await createdType();
    const response = await remove(created.id, adminCookie());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    const row = getDb().prepare("SELECT active FROM access_types WHERE id = ?").get(created.id) as { active: number };
    expect(row.active).toBe(0);
  });

  it("returns 404 for an unknown id", async () => {
    expect((await remove("missing-id", adminCookie())).status).toBe(404);
  });

  it("deactivates a built-in", async () => {
    const response = await remove("builtin-dgii", adminCookie());
    expect(response.status).toBe(200);
    const row = getDb().prepare("SELECT active FROM access_types WHERE id = ?").get("builtin-dgii") as { active: number };
    expect(row.active).toBe(0);
  });
});

describe("ApiClient access type methods", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(status: number, body: unknown): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("listAccessTypes calls GET /api/access-types", async () => {
    const fetchMock = stubFetch(200, { accessTypes: [] });
    expect(await ApiClient.listAccessTypes()).toEqual({ accessTypes: [] });
    expect(fetchMock).toHaveBeenCalledWith("/api/access-types", undefined);
  });

  it("createAccessType posts JSON to /api/access-types", async () => {
    const fetchMock = stubFetch(201, { id: "x" });
    await ApiClient.createAccessType({ slug: "s1", name: "N", shortName: "S", url: "https://a.do", group: "consulta", fields: [] });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/access-types");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toMatchObject({ slug: "s1" });
  });

  it("updateAccessType puts JSON to /api/access-types/:id", async () => {
    const fetchMock = stubFetch(200, { id: "abc" });
    await ApiClient.updateAccessType("abc", { name: "Nuevo", dryRun: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/access-types/abc");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual({ name: "Nuevo", dryRun: true });
  });

  it("deactivateAccessType sends DELETE to /api/access-types/:id", async () => {
    const fetchMock = stubFetch(200, { ok: true });
    expect(await ApiClient.deactivateAccessType("abc")).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith("/api/access-types/abc", { method: "DELETE" });
  });

  it("exposes the confirmation payload on ApiError for 409 responses", async () => {
    const body = {
      error: "Editar un tipo predefinido requiere confirmación",
      code: "CONFIRMATION_REQUIRED",
      changes: [],
      confirmToken: "t",
      expiresAt: "2026-01-01T00:00:00.000Z",
    };
    stubFetch(409, body);
    const error = await ApiClient.updateAccessType("builtin-uaf", { url: "https://a.do" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).details).toMatchObject({ code: "CONFIRMATION_REQUIRED", confirmToken: "t" });
  });

  it("surfaces the 400 message when a custom type has no fields", async () => {
    stubFetch(400, { error: "Agregue al menos un campo para que el acceso aparezca en las fichas" });
    const error = await ApiClient.updateAccessType("abc", { fields: [] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).message).toBe("Agregue al menos un campo para que el acceso aparezca en las fichas");
  });
});
