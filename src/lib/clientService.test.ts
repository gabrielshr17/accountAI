import { describe, expect, it } from "vitest";
import { sampleClient } from "../../test/fixtures";
import { createUser, listUsers } from "./auth";
import { createClient, createClientAs, deleteClient, getClient, listMatrices, listSummaries, openClient, ServiceError, updateClient, updateClientAs } from "./clientService";
import { decryptText, encryptText } from "./crypto";
import { getDb } from "./db";
import type { ClientInput, SessionUser } from "./types";

describe("clientService", () => {
  it("creates a client and stores the RNC as digits only", () => {
    const created = createClient(sampleClient({ rnc: "40299887769", name: "  Padded Name  " }));
    expect(created.rnc).toBe("40299887769");
    expect(created.name).toBe("Padded Name");
    expect(getClient(created.id).credentials.dgii.password).toBe("SuperSecretDgii1");
  });

  it("stores credentials encrypted and never in the data column", () => {
    const row = getDb().prepare("SELECT data, credentials FROM clients LIMIT 1").get() as { data: string; credentials: string };
    expect(row.credentials.startsWith("enc:v1:")).toBe(true);
    expect(row.credentials).not.toContain("SuperSecretDgii1");
    expect(row.data).not.toContain("SuperSecretDgii1");
    expect(row.data).not.toContain("credentials");
  });

  it("rejects duplicates, invalid RNCs and empty names", () => {
    expect(() => createClient(sampleClient())).toThrow(ServiceError);
    expect(() => createClient(sampleClient({ rnc: "123" }))).toThrow(/inválido/);
    expect(() => createClient(sampleClient({ rnc: "101010632", name: "   " }))).toThrow(/razón social/);
  });

  it("cleans a pasted RNC before validating and storing it", () => {
    const created = createClient(sampleClient({ rnc: "1-02-03040-5", name: "Pasted Rnc Co" }));
    expect(created.rnc).toBe("102030405");
    const row = getDb().prepare("SELECT rnc, data FROM clients WHERE id = ?").get(created.id) as { rnc: string; data: string };
    expect(row.rnc).toBe("102030405");
    expect((JSON.parse(row.data) as { rnc: string }).rnc).toBe("102030405");
  });

  it("applies no check digit rule and rejects other lengths with a clear message", () => {
    expect(createClient(sampleClient({ rnc: "101010644", name: "No Check Digit" })).rnc).toBe("101010644");
    for (const bad of ["", "1234", "1234567890", "123456789012", "abc"]) {
      expect(() => createClient(sampleClient({ rnc: bad, name: "Bad Length" }))).toThrow(/9 dígitos \(empresa\) u 11 \(cédula\)/);
    }
    for (const bad of [undefined, null, 101010632] as unknown[]) {
      expect(() => createClient(sampleClient({ rnc: bad as string, name: "Bad Type" }))).toThrow(ServiceError);
    }
  });

  it("does not leak credentials in summaries", () => {
    const summaries = listSummaries();
    expect(summaries.length).toBeGreaterThan(0);
    expect(JSON.stringify(summaries)).not.toContain("SuperSecretDgii1");
    expect(summaries[0]?.hasMatrix).toBe(true);
  });

  it("lists matrices separately", () => {
    expect(listMatrices()[0]?.matrix).toEqual({ A1: "45" });
  });

  it("updates without changing attachments and blocks duplicate RNCs", () => {
    const other = createClient(sampleClient({ rnc: "101010632", name: "Other Co" }));
    const updated = updateClient(other.id, sampleClient({ rnc: "101010632", name: "Renamed Co" }));
    expect(updated.name).toBe("Renamed Co");
    expect(() => updateClient(other.id, sampleClient({ rnc: "402-9988776-9" }))).toThrow(/Ya existe/);
  });

  it("deletes clients and reports 404 afterwards", () => {
    const doomed = createClient(sampleClient({ rnc: "00112345678", name: "Doomed" }));
    deleteClient(doomed.id);
    expect(() => getClient(doomed.id)).toThrow(/no encontrado/);
  });

  it("stores the digital certificate, free invoicer and representative fields, encrypted", () => {
    const input = sampleClient({ rnc: "00155555555", name: "Cert Co" });
    input.credentials.certificado = { password: "CertSecret-77" };
    input.credentials.facturador = { password: "FactSecret-88" };
    input.company.representativeCedula = "001-0000000-1";
    const created = createClient(input);
    const loaded = getClient(created.id);
    expect(loaded.credentials.certificado.password).toBe("CertSecret-77");
    expect(loaded.credentials.facturador.password).toBe("FactSecret-88");
    expect(loaded.company.representativeCedula).toBe("001-0000000-1");
    const row = getDb().prepare("SELECT data, credentials FROM clients WHERE id = ?").get(created.id) as { data: string; credentials: string };
    expect(row.credentials).not.toContain("CertSecret-77");
    expect(row.data).not.toContain("CertSecret-77");
    expect(row.data).not.toContain("FactSecret-88");
  });

  it("fills the new fields with empty values for records saved before they existed", () => {
    const created = createClient(sampleClient({ rnc: "00198765432", name: "Old Shape Co" }));
    const row = getDb().prepare("SELECT data, credentials FROM clients WHERE id = ?").get(created.id) as { data: string; credentials: string };
    const data = JSON.parse(row.data) as { company: Record<string, unknown> };
    delete data.company.representativeCedula;
    const creds = JSON.parse(decryptText(row.credentials)) as Record<string, unknown>;
    delete creds.certificado;
    delete creds.facturador;
    getDb()
      .prepare("UPDATE clients SET data = ?, credentials = ? WHERE id = ?")
      .run(JSON.stringify(data), encryptText(JSON.stringify(creds)), created.id);
    const loaded = getClient(created.id);
    expect(loaded.credentials.certificado).toEqual({ password: "" });
    expect(loaded.credentials.facturador).toEqual({ password: "" });
    expect(loaded.company.representativeCedula).toBe("");
  });

  it("loads a legacy credentials blob without mipyme with an empty mipyme and the rest intact", () => {
    const created = createClient(sampleClient({ rnc: "00188888881", name: "Legacy Mipyme Co" }));
    const row = getDb().prepare("SELECT credentials FROM clients WHERE id = ?").get(created.id) as { credentials: string };
    const creds = JSON.parse(decryptText(row.credentials)) as Record<string, unknown>;
    delete creds.mipyme;
    getDb().prepare("UPDATE clients SET credentials = ? WHERE id = ?").run(encryptText(JSON.stringify(creds)), created.id);
    const loaded = getClient(created.id);
    expect(loaded.credentials.mipyme).toEqual({ user: "", password: "" });
    expect(loaded.credentials.dgii.password).toBe("SuperSecretDgii1");
  });

  it("stores empty mipyme strings when the payload lacks the key", () => {
    const input = sampleClient({ rnc: "00188888882", name: "No Mipyme Payload Co" });
    const credentials = input.credentials as unknown as Record<string, unknown>;
    delete credentials.mipyme;
    const created = createClient(input);
    const row = getDb().prepare("SELECT credentials FROM clients WHERE id = ?").get(created.id) as { credentials: string };
    const stored = JSON.parse(decryptText(row.credentials)) as { mipyme: unknown; dgii: { password: string } };
    expect(stored.mipyme).toEqual({ user: "", password: "" });
    expect(stored.dgii.password).toBe("SuperSecretDgii1");
    expect(getClient(created.id).credentials.mipyme).toEqual({ user: "", password: "" });
  });

  it("round-trips mipyme and keeps its password out of the plaintext column", () => {
    const input = sampleClient({ rnc: "00188888883", name: "Mipyme Co" });
    input.credentials.mipyme = { user: "00188888883", password: "MipymeSecret-55" };
    const created = createClient(input);
    expect(getClient(created.id).credentials.mipyme).toEqual({ user: "00188888883", password: "MipymeSecret-55" });
    const row = getDb().prepare("SELECT data, credentials FROM clients WHERE id = ?").get(created.id) as { data: string; credentials: string };
    expect(row.credentials).not.toContain("MipymeSecret-55");
    expect(row.data).not.toContain("MipymeSecret-55");
  });

  it("normalizes a non-string mipyme on write", () => {
    const input = sampleClient({ rnc: "00188888884", name: "Odd Mipyme Co" });
    (input.credentials as unknown as Record<string, unknown>).mipyme = { user: 5, password: null };
    const created = createClient(input);
    expect(getClient(created.id).credentials.mipyme).toEqual({ user: "5", password: "" });
  });

  it("drops the old reception text the next time a record is saved", () => {
    const created = createClient(sampleClient({ rnc: "00166666666", name: "Legacy Reception Co" }));
    const row = getDb().prepare("SELECT credentials FROM clients WHERE id = ?").get(created.id) as { credentials: string };
    const creds = JSON.parse(decryptText(row.credentials)) as { certificado: Record<string, string> };
    creds.certificado = { reception: "Recibido por alguien", password: "StillHere-1" };
    getDb()
      .prepare("UPDATE clients SET credentials = ? WHERE id = ?")
      .run(encryptText(JSON.stringify(creds)), created.id);
    expect(getClient(created.id).credentials.certificado).toEqual({ password: "StillHere-1" });
    updateClient(created.id, sampleClient({ rnc: "00166666666", name: "Legacy Reception Co" }));
    const after = getDb().prepare("SELECT credentials FROM clients WHERE id = ?").get(created.id) as { credentials: string };
    expect(decryptText(after.credentials)).not.toContain("reception");
  });

  it("ignores internal fields sent when creating or updating a client", () => {
    const hostile = {
      ...sampleClient({ rnc: "00177777777", name: "Hostile Input Co" }),
      id: "forged-id",
      attachments: [{ id: "x", kind: "anexo", name: "stolen.pdf", description: "", mime: "application/pdf", size: 1, storedName: "someone-elses-file.pdf" }],
      createdAt: "1999-01-01T00:00:00.000Z",
      lastOpenedAt: "1999-01-01T00:00:00.000Z",
    };
    const created = createClient(hostile);
    expect(created.id).not.toBe("forged-id");
    expect(created.attachments).toEqual([]);
    expect(created.createdAt).not.toBe("1999-01-01T00:00:00.000Z");
    const updated = updateClient(created.id, { ...hostile, name: "Hostile Renamed" });
    expect(updated.name).toBe("Hostile Renamed");
    expect(updated.attachments).toEqual([]);
    expect(updated.id).toBe(created.id);
    expect(getClient(created.id).attachments).toEqual([]);
    const row = getDb().prepare("SELECT data FROM clients WHERE id = ?").get(created.id) as { data: string };
    expect(row.data).not.toContain("someone-elses-file.pdf");
  });

  it("rejects an unknown status", () => {
    expect(() => createClient({ ...sampleClient({ rnc: "00188888888", name: "Bad Status" }), status: "HACKED" as never })).toThrow(/estado/i);
  });
});

describe("credentials.custom", () => {
  const UAF_ID = "builtin-uaf";
  let counter = 0;

  function rncFor(): string {
    counter += 1;
    return `7${String(counter).padStart(8, "0")}`;
  }

  function withCustom(custom: unknown, overrides: Partial<ClientInput> = {}): ClientInput {
    const input = sampleClient({ rnc: rncFor(), name: "Custom Co", ...overrides });
    (input.credentials as { custom?: unknown }).custom = custom;
    return input;
  }

  function storedBlob(id: string): Record<string, unknown> {
    const row = getDb().prepare("SELECT credentials FROM clients WHERE id = ?").get(id) as { credentials: string };
    return JSON.parse(decryptText(row.credentials)) as Record<string, unknown>;
  }

  function blindUser(): SessionUser {
    counter += 1;
    return createUser(`blind-custom-${counter}@test.do`, "Blind", "accountant", "staff-password-12", {
      mustChangePassword: false,
      allClients: true,
      permissions: { viewCredentials: false, editClients: true, createClients: true },
    });
  }

  function adminUser(): SessionUser {
    const user = listUsers().find((u) => u.email === "admin@test.do");
    if (!user) throw new Error("seed admin missing");
    return user;
  }

  it("round-trips valid custom values and stores them inside the encrypted blob", () => {
    const created = createClient(withCustom({ [UAF_ID]: { usuario: "uaf-user", clave: "Uaf-Secret-9" } }));
    expect(getClient(created.id).credentials.custom).toEqual({ [UAF_ID]: { usuario: "uaf-user", clave: "Uaf-Secret-9" } });
    const row = getDb().prepare("SELECT data, credentials FROM clients WHERE id = ?").get(created.id) as { data: string; credentials: string };
    expect(row.data).not.toContain("Uaf-Secret-9");
    expect(row.credentials).not.toContain("Uaf-Secret-9");
  });

  it("rejects unknown type ids, unknown keys, oversized and non-string values with 400", () => {
    const attempts: unknown[] = [
      { "no-such-type": { usuario: "x" } },
      { [UAF_ID]: { nope: "x" } },
      { [UAF_ID]: { usuario: "x".repeat(501) } },
      { [UAF_ID]: { usuario: 42 } },
      { [UAF_ID]: "text" },
      "text",
      [],
    ];
    for (const custom of attempts) {
      let status: number | undefined;
      try {
        createClient(withCustom(custom));
      } catch (error) {
        status = error instanceof ServiceError ? error.status : -1;
      }
      expect(status).toBe(400);
    }
    expect(createClient(withCustom({ [UAF_ID]: { usuario: "x".repeat(500) } })).credentials.custom?.[UAF_ID]?.usuario).toHaveLength(500);
  });

  it("rejects keys on typed built-in types because they define no custom fields", () => {
    expect(() => createClient(withCustom({ "builtin-dgii": { password: "x" } }))).toThrow(ServiceError);
  });

  it("loads a legacy blob without custom as an empty object", () => {
    const created = createClient(sampleClient({ rnc: rncFor(), name: "Legacy Custom Co" }));
    const blob = storedBlob(created.id);
    delete blob.custom;
    getDb().prepare("UPDATE clients SET credentials = ? WHERE id = ?").run(encryptText(JSON.stringify(blob)), created.id);
    expect(getClient(created.id).credentials.custom).toEqual({});
  });

  it("keeps stored custom values when an older client omits custom on save", () => {
    const created = createClient(withCustom({ [UAF_ID]: { usuario: "keep-me", clave: "Keep-Secret-1" } }));
    const omitted = sampleClient({ rnc: created.rnc, name: "Omitted Custom Co" });
    delete (omitted.credentials as { custom?: unknown }).custom;
    updateClient(created.id, omitted);
    expect(getClient(created.id).credentials.custom).toEqual({ [UAF_ID]: { usuario: "keep-me", clave: "Keep-Secret-1" } });
  });

  it("merges custom per type id and per key, and lets an explicit empty string clear a value", () => {
    const created = createClient(withCustom({ [UAF_ID]: { usuario: "u1", clave: "c1" } }));
    updateClient(created.id, withCustom({ [UAF_ID]: { usuario: "u2" } }, { rnc: created.rnc, name: "Merged Co" }));
    expect(getClient(created.id).credentials.custom).toEqual({ [UAF_ID]: { usuario: "u2", clave: "c1" } });
    updateClient(created.id, withCustom({ [UAF_ID]: { clave: "" } }, { rnc: created.rnc, name: "Merged Co" }));
    expect(getClient(created.id).credentials.custom).toEqual({ [UAF_ID]: { usuario: "u2", clave: "" } });
  });

  it("does not wipe old card fields or card codes when the payload omits them", () => {
    const input = sampleClient({ rnc: rncFor(), name: "Old Card Co" });
    input.credentials.card = { ...input.credentials.card, type: "Matriz X", user: "card-user", password: "card-pass", matrix: { A1: "45" } };
    const created = createClient(input);
    const current = getClient(created.id);
    const withCodes = { ...current.credentials, card: { ...current.credentials.card, serial: "S-1", codes: { "01": "1234" }, sourceAttachmentId: "att-1" } };
    getDb().prepare("UPDATE clients SET credentials = ? WHERE id = ?").run(encryptText(JSON.stringify(withCodes)), created.id);
    const stripped = sampleClient({ rnc: created.rnc, name: "Old Card Co Renamed" });
    (stripped.credentials as { card: unknown }).card = {};
    updateClient(created.id, stripped);
    const card = getClient(created.id).credentials.card;
    expect(card).toMatchObject({ type: "Matriz X", user: "card-user", password: "card-pass", matrix: { A1: "45" }, serial: "S-1", codes: { "01": "1234" }, sourceAttachmentId: "att-1" });
    const noCard = sampleClient({ rnc: created.rnc, name: "Old Card Co Again" });
    delete (noCard.credentials as { card?: unknown }).card;
    updateClient(created.id, noCard);
    expect(getClient(created.id).credentials.card).toEqual(card);
  });

  it("keeps old card fields and codes when a full payload edits another credential", () => {
    const input = sampleClient({ rnc: rncFor(), name: "Full Payload Card Co" });
    input.credentials.card = { ...input.credentials.card, type: "Matriz Y", user: "card-user-2", password: "card-pass-2", matrix: { B2: "77" } };
    const created = createClient(input);
    const current = getClient(created.id);
    const withCodes = { ...current.credentials, card: { ...current.credentials.card, serial: "S-2", codes: { "02": "5678" } } };
    getDb().prepare("UPDATE clients SET credentials = ? WHERE id = ?").run(encryptText(JSON.stringify(withCodes)), created.id);
    const edited = getClient(created.id);
    const payload: ClientInput = { ...edited, credentials: { ...edited.credentials, sisalril: { ...edited.credentials.sisalril, user: "changed-user" } } };
    updateClient(created.id, payload);
    const after = getClient(created.id).credentials;
    expect(after.sisalril.user).toBe("changed-user");
    expect(after.card).toMatchObject({ type: "Matriz Y", user: "card-user-2", password: "card-pass-2", matrix: { B2: "77" }, serial: "S-2", codes: { "02": "5678" } });
  });

  it("blanks all custom values for users without view credentials", () => {
    const created = createClient(withCustom({ [UAF_ID]: { usuario: "hidden-user", clave: "Hidden-Secret-2" } }));
    const blind = openClient(blindUser(), created.id, false);
    expect(blind.credentials.custom).toEqual({});
    expect(JSON.stringify(blind)).not.toContain("Hidden-Secret-2");
    expect(JSON.stringify(blind)).not.toContain("hidden-user");
    const visible = openClient(adminUser(), created.id, false);
    expect(visible.credentials.custom).toEqual({ [UAF_ID]: { usuario: "hidden-user", clave: "Hidden-Secret-2" } });
  });

  it("does not overwrite stored custom secrets when a user without view credentials saves blanks", () => {
    const created = createClient(withCustom({ [UAF_ID]: { usuario: "stay-user", clave: "Stay-Secret-3" } }));
    const blind = blindUser();
    const redacted = openClient(blind, created.id, false);
    updateClientAs(blind, created.id, { rnc: redacted.rnc, name: "Renamed By Blind", status: redacted.status, company: redacted.company, credentials: redacted.credentials });
    const after = getClient(created.id);
    expect(after.name).toBe("Renamed By Blind");
    expect(after.credentials.custom).toEqual({ [UAF_ID]: { usuario: "stay-user", clave: "Stay-Secret-3" } });
  });

  it("ignores custom values sent by a user without view credentials on create", () => {
    const created = createClientAs(blindUser(), withCustom({ [UAF_ID]: { usuario: "sneaky" } }));
    expect(created.credentials.custom).toEqual({});
    expect(getClient(created.id).credentials.custom).toEqual({});
  });
});
