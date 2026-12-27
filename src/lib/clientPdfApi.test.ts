import { describe, expect, it } from "vitest";
import { sampleClient } from "../../test/fixtures";
import { createUser } from "./auth";
import { createClient, getClient, getClientForPdf, ServiceError } from "./clientService";
import { getDb } from "./db";
import type { SessionUser } from "./types";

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
