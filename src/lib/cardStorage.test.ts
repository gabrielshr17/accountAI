import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as auditRoute } from "@/app/api/audit/route";
import { PUT as saveCardRoute } from "@/app/api/clients/[id]/card/route";
import { PUT as updateClientRoute } from "@/app/api/clients/[id]/route";
import { loginCookie, makeRequest, sampleClient } from "../../test/fixtures";
import { createUser } from "./auth";
import { addAttachment, createClient, getClient, openClient, updateClient } from "./clientService";
import { encryptText } from "./crypto";
import { getDb } from "./db";
import { buildPlainText } from "./exportText";
import type { ClientInput } from "./types";

const SERIAL = "0000001191458";

const SAMPLE_CODES: Record<string, string> = {};
[
  "08940 07226 34672 21238 07081 36997 17072 08213 18871 30541",
  "20658 16372 19389 36676 22214 18491 24471 20890 12641 13575",
  "11363 33998 10428 26534 22076 16285 20804 14016 18396 22953",
  "30318 17088 07946 23138 33287 10907 34209 13820 15283 3682",
]
  .join(" ")
  .split(" ")
  .forEach((code, i) => (SAMPLE_CODES[String(i + 1)] = code));

let counter = 0;

function newClientId(extra: Partial<ClientInput> = {}): string {
  counter += 1;
  return createClient(sampleClient({ rnc: `00610${String(counter).padStart(6, "0")}`, name: `Card Client ${counter}`, ...extra })).id;
}

function staffCookie(options: Parameters<typeof createUser>[4]): string {
  counter += 1;
  const email = `card${counter}@test.do`;
  createUser(email, `Card ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false, ...options });
  return loginCookie(email, "staff-password-12");
}

function save(id: string, cookie: string | undefined, body: unknown) {
  return saveCardRoute(makeRequest(`/api/clients/${id}/card`, { method: "PUT", cookie, body }), { params: Promise.resolve({ id }) });
}

function raw(id: string): { data: string; credentials: string } {
  return getDb().prepare("SELECT data, credentials FROM clients WHERE id = ?").get(id) as { data: string; credentials: string };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("card model", () => {
  it("fills serial and codes for rows stored before the change", () => {
    counter += 1;
    const id = `legacy-card-${counter}`;
    const data = {
      id,
      rnc: `00611${String(counter).padStart(6, "0")}`,
      name: "Legacy Card Co",
      status: "ACTIVO",
      attachments: [],
      certificateFile: null,
      lastOpenedAt: "2026-01-01",
      createdAt: "2026-01-01",
    };
    const credentials = { card: { type: "Matriz 5x5 Coordenadas", user: "u", password: "p", matrix: { A1: "45" } } };
    getDb()
      .prepare("INSERT INTO clients (id, rnc, data, credentials) VALUES (?, ?, ?, ?)")
      .run(id, data.rnc, JSON.stringify(data), encryptText(JSON.stringify(credentials)));
    const card = getClient(id).credentials.card;
    expect(card).toEqual({ type: "Matriz 5x5 Coordenadas", user: "u", password: "p", matrix: { A1: "45" }, serial: "", codes: {}, sourceAttachmentId: null });
  });

  it("ignores serial and codes sent through the client form", () => {
    const id = newClientId();
    const cookie = loginCookie();
    return save(id, cookie, { serial: SERIAL, codes: SAMPLE_CODES }).then(async (res) => {
      expect(res.status).toBe(200);
      const form = sampleClient({ rnc: getClient(id).rnc, name: "Form Overwrite" });
      form.credentials.card.serial = "999999";
      form.credentials.card.codes = { "1": "11111" };
      form.credentials.card.sourceAttachmentId = "forged";
      const put = await updateClientRoute(makeRequest(`/api/clients/${id}`, { method: "PUT", cookie, body: form }), { params: Promise.resolve({ id }) });
      expect(put.status).toBe(200);
      const card = getClient(id).credentials.card;
      expect(card.serial).toBe(SERIAL);
      expect(card.codes).toEqual(SAMPLE_CODES);
      expect(card.sourceAttachmentId).toBeNull();
    });
  });

  it("creates clients with an empty card whatever the form says", () => {
    const form = sampleClient({ rnc: "00612000001", name: "Created With Codes" });
    form.credentials.card.serial = SERIAL;
    form.credentials.card.codes = SAMPLE_CODES;
    const created = createClient(form);
    expect(created.credentials.card.serial).toBe("");
    expect(created.credentials.card.codes).toEqual({});
  });

  it("keeps the codes out of the plain data column and hides them without view credentials", async () => {
    const id = newClientId();
    await save(id, loginCookie(), { serial: SERIAL, codes: SAMPLE_CODES });
    const row = raw(id);
    expect(row.data).not.toContain(SERIAL);
    expect(row.data).not.toContain("08940");
    expect(row.data).not.toContain("codes");
    expect(row.credentials.startsWith("enc:v1:")).toBe(true);
    expect(row.credentials).not.toContain(SERIAL);
    const blind = createUser("blind-card@test.do", "Blind", "accountant", "staff-password-12", {
      mustChangePassword: false,
      allClients: true,
      permissions: { viewCredentials: false },
    });
    const view = openClient(blind, id, false);
    expect(view.credentials.card.serial).toBe("");
    expect(view.credentials.card.codes).toEqual({});
    expect(JSON.stringify(view)).not.toContain(SERIAL);
  });

  it("keeps the stored codes when a user without view credentials edits the client", () => {
    const id = newClientId();
    return save(id, loginCookie(), { serial: SERIAL, codes: SAMPLE_CODES }).then(() => {
      const current = getClient(id);
      updateClient(id, { rnc: current.rnc, name: "Renamed", status: current.status, company: current.company, credentials: current.credentials });
      expect(getClient(id).credentials.card.codes).toEqual(SAMPLE_CODES);
    });
  });
});

describe("PUT /api/clients/[id]/card", () => {
  it("stores the sample card, including the four digit code", async () => {
    const id = newClientId();
    const res = await save(id, loginCookie(), { serial: SERIAL, codes: SAMPLE_CODES });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ serial: SERIAL, codes: SAMPLE_CODES });
    expect(getClient(id).credentials.card.codes["40"]).toBe("3682");
  });

  it("overwrites the previous card as a whole", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    await save(id, cookie, { serial: SERIAL, codes: SAMPLE_CODES });
    const second = { ...SAMPLE_CODES, "1": "99999" };
    await save(id, cookie, { serial: "123456", codes: second });
    expect(getClient(id).credentials.card.serial).toBe("123456");
    expect(getClient(id).credentials.card.codes["1"]).toBe("99999");
  });

  it("rejects malformed cards", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const without = (key: string) => {
      const copy = { ...SAMPLE_CODES };
      delete copy[key];
      return copy;
    };
    const bad: unknown[] = [
      { serial: SERIAL, codes: without("40") },
      { serial: SERIAL, codes: { ...SAMPLE_CODES, "41": "12345" } },
      { serial: SERIAL, codes: { ...SAMPLE_CODES, "0": "12345" } },
      { serial: SERIAL, codes: { ...SAMPLE_CODES, "5": "12a45" } },
      { serial: SERIAL, codes: { ...SAMPLE_CODES, "5": "" } },
      { serial: SERIAL, codes: { ...SAMPLE_CODES, "5": "12" } },
      { serial: SERIAL, codes: { ...SAMPLE_CODES, "5": "123456789" } },
      { serial: SERIAL, codes: { ...SAMPLE_CODES, "5": 12345 } },
      { serial: "00000A1191458", codes: SAMPLE_CODES },
      { serial: "12345", codes: SAMPLE_CODES },
      { serial: 1191458, codes: SAMPLE_CODES },
      { serial: SERIAL },
      { codes: SAMPLE_CODES },
      { serial: SERIAL, codes: [] },
      [],
      "text",
      null,
    ];
    for (const body of bad) expect((await save(id, cookie, body)).status).toBe(400);
    expect(getClient(id).credentials.card.codes).toEqual({});
  });

  it("rejects a body over 4096 bytes", async () => {
    const id = newClientId();
    const body = { serial: SERIAL, codes: SAMPLE_CODES, padding: "x".repeat(5000) };
    expect((await save(id, loginCookie(), body)).status).toBe(400);
    expect(getClient(id).credentials.card.serial).toBe("");
  });

  it("requires a session, view credentials, edit clients and visibility", async () => {
    const id = newClientId();
    const body = { serial: SERIAL, codes: SAMPLE_CODES };
    expect((await save(id, undefined, body)).status).toBe(401);
    expect((await save(id, staffCookie({ allClients: true, permissions: { viewCredentials: false } }), body)).status).toBe(403);
    expect((await save(id, staffCookie({ allClients: true, permissions: { editClients: false } }), body)).status).toBe(403);
    expect((await save(id, staffCookie({ allClients: false }), body)).status).toBe(404);
    expect((await save(id, staffCookie({ allClients: true }), body)).status).toBe(200);
  });

  it("records the latest image card as the source and ignores a forged one", async () => {
    const withoutPhoto = newClientId();
    await save(withoutPhoto, loginCookie(), { serial: SERIAL, codes: SAMPLE_CODES, sourceAttachmentId: "forged" });
    expect(getClient(withoutPhoto).credentials.card.sourceAttachmentId).toBeNull();

    const withPhoto = newClientId();
    const pdf = addAttachment(withPhoto, { kind: "tarjeta", name: "t.pdf", description: "", mime: "application/pdf", size: 1, storedName: "stored-card-pdf" });
    const first = addAttachment(withPhoto, { kind: "tarjeta", name: "a.png", description: "", mime: "image/png", size: 1, storedName: "stored-card-a" });
    const latest = addAttachment(withPhoto, { kind: "tarjeta", name: "b.png", description: "", mime: "image/png", size: 1, storedName: "stored-card-b" });
    addAttachment(withPhoto, { kind: "fachada", name: "f.png", description: "", mime: "image/png", size: 1, storedName: "stored-card-f" });
    await save(withPhoto, loginCookie(), { serial: SERIAL, codes: SAMPLE_CODES, sourceAttachmentId: first.id });
    expect(getClient(withPhoto).credentials.card.sourceAttachmentId).toBe(latest.id);
    expect(pdf.id).not.toBe(latest.id);
  });

  it("audits the save with a count and never with values", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const logged = vi.spyOn(console, "error");
    await save(id, cookie, { serial: SERIAL, codes: SAMPLE_CODES });
    const audit = (await (await auditRoute(makeRequest("/api/audit", { cookie }))).json()) as { action: string; entityId: string | null; detail: string | null }[];
    const rows = audit.filter((a) => a.action === "card.update" && a.entityId === id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).toBe("40 codigos");
    const everything = JSON.stringify(audit);
    expect(everything).not.toContain(SERIAL);
    expect(everything).not.toContain("08940");
    expect(JSON.stringify(logged.mock.calls)).not.toContain(SERIAL);
  });
});

describe("plain text export", () => {
  it("prints the serial and codes only when codes exist and keeps the matrix line", () => {
    const empty = sampleClient();
    const without = buildPlainText(empty, null);
    expect(without).not.toContain("Serie tarjeta");
    expect(without).not.toContain("Códigos tarjeta");
    expect(without).toContain("  Matriz: A1=45");

    const filled = sampleClient();
    filled.credentials.card.serial = SERIAL;
    filled.credentials.card.codes = SAMPLE_CODES;
    const text = buildPlainText(filled, null);
    expect(text).toContain(`  Serie tarjeta: ${SERIAL}`);
    expect(text).toContain("  Códigos tarjeta: 1=08940, 2=07226");
    expect(text).toContain("40=3682");
    expect(text).toContain("  Matriz: A1=45");
  });
});
