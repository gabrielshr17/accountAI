import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as boardRoute } from "@/app/api/compliance/route";
import { GET as historyRoute, PUT as cellRoute } from "@/app/api/clients/[id]/compliance/route";
import { GET as messageRoute } from "@/app/api/clients/[id]/compliance/message/route";
import { POST as sendRoute } from "@/app/api/clients/[id]/compliance/send/route";
import { DELETE as deleteClientRoute } from "@/app/api/clients/[id]/route";
import { loginCookie, makeRequest, sampleClient } from "../../test/fixtures";
import { createUser } from "./auth";
import { createClient } from "./clientService";
import { getDb } from "./db";
import { emptyClientInput } from "./types";

const NOW = new Date("2026-10-14T15:00:00Z");

let counter = 0;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterAll(() => {
  vi.useRealTimers();
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function newClientId(options: { name?: string; phones?: string[]; emails?: string[] } = {}): string {
  counter += 1;
  const company = { ...emptyClientInput().company, phones: options.phones ?? [], emails: options.emails ?? [] };
  return createClient(sampleClient({ rnc: `00400${String(counter).padStart(6, "0")}`, name: options.name ?? `Api Compliance ${counter}`, company })).id;
}

function staffCookie(options: Parameters<typeof createUser>[4]): string {
  counter += 1;
  const email = `comp-api${counter}@test.do`;
  createUser(email, `Comp Api ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false, ...options });
  return loginCookie(email, "staff-password-12");
}

const valid = { period: "2026-09", obligation: "DGII", status: "ENVIADO", sentAt: "2026-10-12" };

const put = (id: string, cookie: string | undefined, body: unknown) => cellRoute(makeRequest(`/api/clients/${id}/compliance`, { method: "PUT", cookie, body }), ctx(id));

const post = (id: string, cookie: string | undefined, body: unknown) => sendRoute(makeRequest(`/api/clients/${id}/compliance/send`, { method: "POST", cookie, body }), ctx(id));

const history = (id: string, cookie: string | undefined, query = "") => historyRoute(makeRequest(`/api/clients/${id}/compliance${query}`, { cookie }), ctx(id));

const message = (id: string, cookie: string | undefined, query = "?period=2026-09") =>
  messageRoute(makeRequest(`/api/clients/${id}/compliance/message${query}`, { cookie }), ctx(id));

const board = (cookie: string | undefined, query = "") => boardRoute(makeRequest(`/api/compliance${query}`, { cookie }));

function rawPut(id: string, cookie: string, raw: string): Promise<Response> {
  const request = new NextRequest(`http://localhost:3000/api/clients/${id}/compliance`, {
    method: "PUT",
    headers: { host: "localhost:3000", cookie, "content-type": "application/json" },
    body: raw,
  });
  return cellRoute(request, ctx(id));
}

function auditRows(action?: string): { action: string; entity_id: string | null; detail: string | null; user_email: string | null }[] {
  const rows = getDb().prepare("SELECT action, entity_id, detail, user_email FROM audit_log ORDER BY id").all() as never as {
    action: string;
    entity_id: string | null;
    detail: string | null;
    user_email: string | null;
  }[];
  return action ? rows.filter((r) => r.action === action) : rows;
}

describe("authentication", () => {
  it("returns 401 on every endpoint without a session", async () => {
    const id = newClientId();
    expect((await board(undefined)).status).toBe(401);
    expect((await history(id, undefined)).status).toBe(401);
    expect((await put(id, undefined, valid)).status).toBe(401);
    expect((await message(id, undefined)).status).toBe(401);
    expect((await post(id, undefined, { period: "2026-09", channel: "email" })).status).toBe(401);
  });

  it("returns 403 while a password change is pending", async () => {
    const id = newClientId();
    counter += 1;
    const email = `comp-pending${counter}@test.do`;
    createUser(email, "Pending", "accountant", "staff-password-12", { allClients: true });
    const cookie = loginCookie(email, "staff-password-12");
    for (const response of [
      await board(cookie),
      await history(id, cookie),
      await put(id, cookie, valid),
      await message(id, cookie),
      await post(id, cookie, { period: "2026-09", channel: "email" }),
    ]) {
      expect(response.status).toBe(403);
      expect(((await response.json()) as { error: string }).error).toBe("Debe cambiar su contraseña");
    }
  });
});

describe("permissions and visibility", () => {
  it("lets readers see but not write", async () => {
    const id = newClientId();
    const reader = staffCookie({ clientIds: [id], permissions: { editClients: false } });
    expect((await board(reader)).status).toBe(200);
    expect((await history(id, reader)).status).toBe(200);
    expect((await message(id, reader)).status).toBe(200);
    expect((await put(id, reader, valid)).status).toBe(403);
    expect((await post(id, reader, { period: "2026-09", channel: "email" })).status).toBe(403);
  });

  it("answers 404 for clients outside the assignment and 403 first when permission is missing", async () => {
    const mine = newClientId();
    const theirs = newClientId();
    const cookie = staffCookie({ clientIds: [mine] });
    expect((await history(theirs, cookie)).status).toBe(404);
    expect((await message(theirs, cookie)).status).toBe(404);
    expect((await put(theirs, cookie, valid)).status).toBe(404);
    expect((await post(theirs, cookie, { period: "2026-09", channel: "email" })).status).toBe(404);
    const noEdit = staffCookie({ clientIds: [mine], permissions: { editClients: false } });
    expect((await put(theirs, noEdit, valid)).status).toBe(403);
    const boardBody = (await (await board(cookie, "?period=2026-09")).json()) as { rows: { clientId: string }[] };
    expect(boardBody.rows.map((r) => r.clientId)).toEqual([mine]);
  });

  it("lets an administrator see and write everything", async () => {
    const id = newClientId();
    const admin = loginCookie();
    expect((await put(id, admin, valid)).status).toBe(200);
    expect((await history(id, admin)).status).toBe(200);
  });
});

describe("hostile request bodies", () => {
  it("rejects bodies that are not objects, malformed or too large", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    for (const body of [[], null, "x", 42]) expect((await put(id, cookie, body)).status, JSON.stringify(body)).toBe(400);
    expect((await rawPut(id, cookie, "{not json")).status).toBe(400);
    expect((await rawPut(id, cookie, "")).status).toBe(400);
    const big = JSON.stringify({ ...valid, note: "x".repeat(4100) });
    expect(big.length).toBeGreaterThan(4096);
    expect((await rawPut(id, cookie, big)).status).toBe(400);
    expect((await rawPut(id, cookie, JSON.stringify({ ...valid, note: "ñ".repeat(2100) }))).status).toBe(400);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM compliance_records WHERE client_id = ?").get(id)).toEqual({ n: 0 });
  });

  it("rejects wrong casing, VENCIDO and control characters", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    for (const patch of [{ obligation: "dgii" }, { status: "VENCIDO" }, { status: "enviado" }, { reference: "a\u0000b" }, { period: "2026-13" }]) {
      expect((await put(id, cookie, { ...valid, ...patch })).status, JSON.stringify(patch)).toBe(400);
    }
  });

  it("ignores extra keys, including a client id, marker and prototype keys", async () => {
    const id = newClientId();
    const other = newClientId();
    const cookie = loginCookie();
    const raw = `{"period":"2026-09","obligation":"DGII","status":"ENVIADO","sentAt":"2026-10-12","clientId":"${other}","markedByEmail":"evil@x.do","updatedAt":"1999-01-01","__proto__":{"status":"NO_APLICA"},"constructor":{"a":1}}`;
    expect((await rawPut(id, cookie, raw)).status).toBe(200);
    const row = getDb().prepare("SELECT client_id, marked_by_email, updated_at FROM compliance_records WHERE period = '2026-09' AND client_id IN (?, ?)").all(id, other) as {
      client_id: string;
      marked_by_email: string;
      updated_at: string;
    }[];
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ client_id: id, marked_by_email: "admin@test.do" });
    expect(row[0]!.updated_at.startsWith("2026-10-14")).toBe(true);
  });
});

describe("responses", () => {
  it("returns a cell that equals what the board shows", async () => {
    const id = newClientId({ name: "Zz Equal Cell" });
    const cookie = staffCookie({ clientIds: [id] });
    const response = await put(id, cookie, { ...valid, reference: "R-1", note: "ok" });
    expect(response.status).toBe(200);
    const { period, obligation, ...cell } = (await response.json()) as { period: string; obligation: string } & Record<string, unknown>;
    expect(period).toBe("2026-09");
    expect(obligation).toBe("DGII");
    const body = (await (await board(cookie, "?period=2026-09")).json()) as { rows: { cells: Record<string, unknown> }[] };
    expect(body.rows[0]!.cells.DGII).toEqual(cell);
  });

  it("validates the period and months queries", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    expect((await board(cookie, "?period=abc")).status).toBe(400);
    expect((await board(cookie, "?period=2026-09")).status).toBe(200);
    expect(((await (await board(cookie)).json()) as { period: string }).period).toBe("2026-09");
    for (const months of ["0", "25", "1.5", "abc"]) expect((await history(id, cookie, `?months=${months}`)).status, months).toBe(400);
    expect(((await (await history(id, cookie, "?months=3")).json()) as { periods: unknown[] }).periods).toHaveLength(3);
    expect(((await (await history(id, cookie)).json()) as { periods: unknown[] }).periods).toHaveLength(12);
    expect((await message(id, cookie, "")).status).toBe(400);
  });

  it("returns the message without writing an audit row", async () => {
    const id = newClientId({ name: "Ejemplo S.R.L.", phones: ["(809) 555-0192"], emails: ["cliente@empresa.do"] });
    const before = auditRows().length;
    const response = await message(id, loginCookie());
    expect(response.status).toBe(200);
    const body = (await response.json()) as { message: string; whatsapp: { url: string }[]; email: { address: string }[] };
    expect(body.message).toContain("Hola Ejemplo S.R.L., en septiembre de 2026:");
    expect(body.whatsapp[0]!.url.startsWith("https://wa.me/18095550192?text=")).toBe(true);
    expect(body.email[0]!.address).toBe("cliente@empresa.do");
    expect(auditRows().length).toBe(before);
  });
});

describe("audit trail", () => {
  it("records updates without leaking the note or reference", async () => {
    const id = newClientId();
    const before = auditRows("compliance.update").length;
    expect((await put(id, loginCookie(), { ...valid, reference: "REF-998877", note: "nota interna secreta" })).status).toBe(200);
    const rows = auditRows("compliance.update");
    expect(rows).toHaveLength(before + 1);
    expect(rows[rows.length - 1]).toEqual({ action: "compliance.update", entity_id: id, detail: "2026-09 DGII PENDIENTE->ENVIADO", user_email: "admin@test.do" });
    expect(await (await put(id, loginCookie(), { period: "2026-09", obligation: "DGII", status: "PENDIENTE" })).json()).toMatchObject({ status: "PENDIENTE" });
    expect(auditRows("compliance.update").pop()!.detail).toBe("2026-09 DGII ENVIADO->PENDIENTE");
  });

  it("records sends and accepts only valid channels", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const before = auditRows().length;
    for (const body of [
      { period: "2026-09", channel: "sms" },
      { period: "2026-09", channel: "WHATSAPP" },
      { period: "2026-09", channel: "" },
      { period: "2026-09" },
      { period: "2026-09", channel: 1 },
      { period: "bad", channel: "email" },
    ]) {
      expect((await post(id, cookie, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(auditRows().length).toBe(before);
    const response = await post(id, cookie, { period: "2026-09", channel: "whatsapp" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(auditRows("compliance.send").pop()).toMatchObject({ entity_id: id, detail: "2026-09 whatsapp" });
    expect(auditRows().length).toBe(before + 1);
  });

  it("writes no audit row for failed requests", async () => {
    const id = newClientId();
    const before = auditRows().length;
    await put(id, loginCookie(), { ...valid, status: "VENCIDO" });
    await put("ghost", loginCookie(), valid);
    await put(id, staffCookie({ clientIds: [] }), valid);
    expect(auditRows().length).toBe(before);
  });
});

describe("client deletion", () => {
  it("removes compliance rows through the real delete route and keeps the audit trail", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    await put(id, cookie, valid);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM compliance_records WHERE client_id = ?").get(id)).toEqual({ n: 1 });
    expect((await deleteClientRoute(makeRequest(`/api/clients/${id}`, { method: "DELETE", cookie }), ctx(id))).status).toBe(200);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM compliance_records WHERE client_id = ?").get(id)).toEqual({ n: 0 });
    expect(auditRows("compliance.update").some((r) => r.entity_id === id)).toBe(true);
    expect((await history(id, cookie)).status).toBe(404);
  });
});

describe("frontend boundary", () => {
  function tsxFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "api" ? [] : tsxFiles(full);
      return entry.name.endsWith(".tsx") ? [full] : [];
    });
  }

  it("keeps compliance urls inside the ApiClient", () => {
    const files = [...tsxFiles(path.resolve(__dirname, "../components")), ...tsxFiles(path.resolve(__dirname, "../app"))];
    const offenders = files.filter((file) => /\/api\/[^"'`\s]*compliance/.test(fs.readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
