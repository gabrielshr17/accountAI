import { describe, expect, it } from "vitest";
import { GET as auditRoute } from "@/app/api/audit/route";
import { GET as pdfRoute } from "@/app/api/clients/[id]/pdf/route";
import { loginCookie, makeRequest, sampleClient } from "../../test/fixtures";
import { pdfText } from "../../test/pdfText";
import { createUser } from "./auth";
import { createClient, getClient, getClientForPdf, ServiceError, setCertificateAs } from "./clientService";
import { encryptText } from "./crypto";
import { getDb } from "./db";
import { emptyClientInput, type SessionUser } from "./types";

let counter = 0;

function newClient(overrides: Parameters<typeof sampleClient>[0] = {}): string {
  counter += 1;
  return createClient(sampleClient({ rnc: `00800${String(counter).padStart(6, "0")}`, name: `Pdf Client ${counter}`, ...overrides })).id;
}

function newUser(options: Parameters<typeof createUser>[4]): SessionUser {
  counter += 1;
  return createUser(`pdf-svc${counter}@test.do`, `Pdf Svc ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false, ...options });
}

describe("getClientForPdf", () => {
  it("returns the client without credentials by default and never touches lastOpenedAt", () => {
    const id = newClient();
    const before = getClient(id).lastOpenedAt;
    const user = newUser({ allClients: true });
    const result = getClientForPdf(user, id, false);
    expect(result.client.name).toContain("Pdf Client");
    expect(result.credentials).toBeNull();
    expect(getClient(id).lastOpenedAt).toBe(before);
  });

  it("does not read or decrypt the stored credentials when access is not requested", () => {
    const id = newClient();
    getDb().prepare("UPDATE clients SET credentials = ? WHERE id = ?").run("not-decryptable", id);
    const user = newUser({ allClients: true });
    expect(getClientForPdf(user, id, false).credentials).toBeNull();
    expect(() => getClientForPdf(user, id, true)).toThrow();
  });

  it("returns decrypted credentials only when access is requested and permitted", () => {
    const id = newClient();
    const user = newUser({ allClients: true });
    expect(getClientForPdf(user, id, true).credentials?.dgii.password).toBe("SuperSecretDgii1");
  });

  it("rejects access without viewCredentials with 403", () => {
    const id = newClient();
    const user = newUser({ allClients: true, permissions: { viewCredentials: false } });
    expect(() => getClientForPdf(user, id, true)).toThrow(expect.objectContaining({ status: 403 }));
    expect(getClientForPdf(user, id, false).credentials).toBeNull();
  });

  it("answers 404 identically for missing and unassigned clients", () => {
    const mine = newClient();
    const other = newClient();
    const user = newUser({ clientIds: [mine] });
    const probes = [() => getClientForPdf(user, other, false), () => getClientForPdf(user, "no-such-id", false), () => getClientForPdf(user, other, true)];
    for (const probe of probes) {
      expect(probe).toThrow(ServiceError);
      expect(probe).toThrow(expect.objectContaining({ status: 404, message: "Cliente no encontrado" }));
    }
    const admin = newUser({ allClients: true });
    expect(() => getClientForPdf(admin, "no-such-id", false)).toThrow(expect.objectContaining({ status: 404, message: "Cliente no encontrado" }));
  });

  it("does not depend on credentials for the default export but needs them for access", () => {
    const id = newClient();
    getDb().prepare("UPDATE clients SET credentials = ? WHERE id = ?").run("enc:v1:not-decryptable", id);
    const user = newUser({ allClients: true });
    expect(getClientForPdf(user, id, false).client.rnc).toMatch(/^00800/);
    expect(() => getClientForPdf(user, id, true)).toThrow();
    expect(() => getClient(id)).toThrow();
  });

  it("fails on unreadable client data", () => {
    const id = newClient();
    getDb().prepare("UPDATE clients SET data = ? WHERE id = ?").run("{broken", id);
    const user = newUser({ allClients: true });
    expect(() => getClientForPdf(user, id, false)).toThrow();
  });
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function exportPdf(id: string, cookie?: string, query = "") {
  return pdfRoute(makeRequest(`/api/clients/${id}/pdf${query}`, { cookie }), ctx(id));
}

function staffCookie(options: Parameters<typeof createUser>[4]): string {
  counter += 1;
  const email = `pdf-api${counter}@test.do`;
  createUser(email, `Pdf Api ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false, ...options });
  return loginCookie(email, "staff-password-12");
}

async function auditFor(id: string): Promise<{ action: string; detail: string | null; userEmail: string | null }[]> {
  const rows = (await (await auditRoute(makeRequest("/api/audit", { cookie: loginCookie() }))).json()) as {
    action: string;
    detail: string | null;
    userEmail: string | null;
    entityId: string | null;
  }[];
  return rows.filter((row) => row.entityId === id && row.action === "client.export_pdf");
}

function richClient(): string {
  const input = sampleClient({ rnc: `00700${String(++counter).padStart(6, "0")}`, name: `Peña Muñoz ${counter}` });
  input.credentials.certificado.password = "CertDigital#2026";
  input.credentials.card.user = "cardUser";
  input.credentials.card.password = "CardPass";
  input.credentials.card.matrix = { A1: "45" };
  input.credentials.tss.qa[0] = { question: "Mascota", answer: "Firulais" };
  return createClient(input).id;
}

describe("GET /api/clients/[id]/pdf", () => {
  it("serves an attachment pdf with safe headers", async () => {
    const id = richClient();
    const res = await exportPdf(id, loginCookie());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const disposition = res.headers.get("Content-Disposition") ?? "";
    expect(disposition.startsWith("attachment")).toBe(true);
    expect(disposition).toMatch(/filename="ficha-[a-z0-9-]*-\d{8}\.pdf"/);
    expect(disposition).toContain("filename*=UTF-8''");
    expect(disposition).not.toMatch(/[\r\n]/);
    expect(disposition).not.toContain("con-accesos");
    const bytes = new Uint8Array(await res.arrayBuffer());
    const raw = Buffer.from(bytes).toString("latin1");
    expect(raw.startsWith("%PDF-")).toBe(true);
    expect(raw.trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("requires a session and a finished password change", async () => {
    const id = richClient();
    expect((await exportPdf(id)).status).toBe(401);
    counter += 1;
    const email = `pdf-pending${counter}@test.do`;
    createUser(email, "Pending", "accountant", "staff-password-12", { allClients: true });
    expect((await exportPdf(id, loginCookie(email, "staff-password-12"))).status).toBe(403);
    expect(await auditFor(id)).toHaveLength(0);
  });

  it("answers the same 404 for missing and unassigned clients and writes no audit", async () => {
    const mine = richClient();
    const other = richClient();
    const cookie = staffCookie({ clientIds: [mine] });
    const missing = await exportPdf("no-such-client", cookie);
    const foreign = await exportPdf(other, cookie);
    expect(missing.status).toBe(404);
    expect(foreign.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Cliente no encontrado" });
    expect(await foreign.json()).toEqual({ error: "Cliente no encontrado" });
    expect(await auditFor(other)).toHaveLength(0);
    expect((await exportPdf(other, cookie, "?accesos=1")).status).toBe(404);
  });

  it("leaves every credential out by default", async () => {
    const id = richClient();
    const text = await pdfText(new Uint8Array(await (await exportPdf(id, loginCookie())).arrayBuffer()));
    expect(text).toContain("Peña Muñoz");
    for (const secret of ["SuperSecretDgii1", "CertDigital#2026", "CardPass", "cardUser", "Firulais"]) expect(text).not.toContain(secret);
  });

  it("validates the accesos parameter and the permission", async () => {
    const id = richClient();
    const noPermission = staffCookie({ allClients: true, permissions: { viewCredentials: false } });
    const before = (await auditFor(id)).length;
    const denied = await exportPdf(id, noPermission, "?accesos=1");
    expect(denied.status).toBe(403);
    for (const bad of ["?accesos=2", "?accesos=true", "?accesos=", "?accesos=1&accesos=1"]) {
      expect((await exportPdf(id, loginCookie(), bad)).status, bad).toBe(400);
    }
    expect((await auditFor(id)).length).toBe(before);
    expect((await exportPdf(id, noPermission)).status).toBe(200);
  });

  it("includes the access section with text accesses and never the card codes or certificate file", async () => {
    const input = sampleClient({ rnc: `00600${String(++counter).padStart(6, "0")}`, name: `Acceso ${counter}` });
    input.credentials.certificado.password = "CertDigital#2026";
    input.credentials.card.user = "cardUser";
    input.credentials.card.password = "CardPass";
    input.credentials.card.matrix = { A1: "45" };
    const id = createClient(input).id;
    setCertificateAs(newUser({ allClients: true }), id, { name: "CERT_PRUEBA.p12", size: 10, storedName: "x" });
    getDb()
      .prepare("UPDATE clients SET credentials = ? WHERE id = ?")
      .run(encryptText(JSON.stringify({ ...getClient(id).credentials, card: { ...getClient(id).credentials.card, codes: { "1": "11111" }, serial: "0000001191458" } })), id);
    const res = await exportPdf(id, loginCookie(), "?accesos=1");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toMatch(/-con-accesos\.pdf"/);
    const text = await pdfText(new Uint8Array(await res.arrayBuffer()));
    for (const present of ["SuperSecretDgii1", "CertDigital#2026", "CardPass", "cardUser", "CONFIDENCIAL"]) expect(text).toContain(present);
    for (const absent of ["CERT_PRUEBA", "11111", "0000001191458"]) expect(text).not.toContain(absent);
  });

  it("audits successful exports with the user and without data values", async () => {
    const id = richClient();
    const cookie = loginCookie();
    await exportPdf(id, cookie);
    await exportPdf(id, cookie, "?accesos=1");
    const rows = await auditFor(id);
    expect(rows.map((row) => row.detail).sort()).toEqual(["accesos=no", "accesos=si"]);
    for (const row of rows) {
      expect(row.userEmail).toBe("admin@test.do");
      expect(JSON.stringify(row)).not.toContain("SuperSecretDgii1");
    }
  });

  it("exports inactive clients and new empty clients", async () => {
    const input = emptyClientInput();
    input.rnc = `00500${String(++counter).padStart(6, "0")}`;
    input.name = "Cliente vacío";
    input.status = "INACTIVO";
    const id = createClient(input).id;
    const res = await exportPdf(id, loginCookie());
    expect(res.status).toBe(200);
    const text = await pdfText(new Uint8Array(await res.arrayBuffer()));
    expect(text).toContain("Inactivo");
    expect(text).toContain("—");
    expect(text).toContain("Sin registros");
  });

  it("answers 500 without details for corrupt data and writes no audit", async () => {
    const id = richClient();
    getDb().prepare("UPDATE clients SET data = ? WHERE id = ?").run("{broken", id);
    const res = await exportPdf(id, loginCookie());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Error interno del servidor" });
    expect(await auditFor(id)).toHaveLength(0);
  });

  it("keeps the default export working with undecryptable credentials but fails the export with access", async () => {
    const id = richClient();
    getDb().prepare("UPDATE clients SET credentials = ? WHERE id = ?").run("enc:v1:not-decryptable", id);
    expect((await exportPdf(id, loginCookie())).status).toBe(200);
    const failed = await exportPdf(id, loginCookie(), "?accesos=1");
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "Error interno del servidor" });
    expect((await auditFor(id)).map((row) => row.detail)).toEqual(["accesos=no"]);
  });
});
