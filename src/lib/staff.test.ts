import { beforeEach, describe, expect, it } from "vitest";
import { sampleClient } from "../../test/fixtures";
import { authenticate, changePassword, createSession, createUser, getSessionUser, listUsers, resetAttempts, resetUserPassword, setUserActive, updateUser } from "./auth";
import {
  assertCanDeleteFiles,
  assertCanManageFiles,
  createClient,
  createClientAs,
  deleteClientAs,
  findAttachmentFor,
  listMatricesFor,
  listSummariesFor,
  openClient,
  updateClientAs,
  addAttachment,
} from "./clientService";
import { getDb } from "./db";
import type { SessionUser } from "./types";

const ADMIN_EMAIL = "admin@test.do";
let counter = 0;

function admin(): SessionUser {
  const user = listUsers().find((u) => u.email === ADMIN_EMAIL);
  if (!user) throw new Error("seed admin missing");
  return user;
}

function accountant(options: Parameters<typeof createUser>[4] = {}): SessionUser {
  counter += 1;
  return createUser(`staff${counter}@test.do`, `Staff ${counter}`, "accountant", "temporary-pass-1", { mustChangePassword: false, ...options });
}

function newClient(): string {
  counter += 1;
  return createClient(sampleClient({ rnc: `00200${String(counter).padStart(6, "0")}`, name: `Client ${counter}` })).id;
}

describe("staff management", () => {
  beforeEach(() => {
    resetAttempts();
  });

  it("does not let an administrator deactivate or demote themselves", () => {
    const root = admin();
    expect(() => setUserActive(root, root.id, false)).toThrow(/a sí mismo/);
    expect(() => updateUser(root, root.id, { role: "accountant" })).toThrow(/a sí mismo/);
  });

  it("lets an administrator deactivate another administrator while one remains", () => {
    const second = createUser("second-admin@test.do", "Second", "admin", "temporary-pass-1", { mustChangePassword: false });
    expect(setUserActive(admin(), second.id, false).active).toBe(false);
    expect(setUserActive(admin(), second.id, true).active).toBe(true);
  });

  it("never removes the last active administrator, whoever asks", () => {
    const solo = createUser("solo-admin@test.do", "Solo", "admin", "temporary-pass-1", { mustChangePassword: false });
    const others = listUsers().filter((u) => u.role === "admin" && u.active && u.id !== solo.id);
    for (const other of others) setUserActive(solo, other.id, false);
    const helper = accountant();
    expect(() => setUserActive(helper, solo.id, false)).toThrow(/al menos un administrador/);
    for (const other of others) setUserActive(solo, other.id, true);
  });

  it("deactivating a user blocks login and kills live sessions at once", () => {
    const target = accountant();
    const { token } = createSession(target.id, true);
    expect(getSessionUser(token)?.id).toBe(target.id);
    setUserActive(admin(), target.id, false);
    expect(getSessionUser(token)).toBeNull();
    expect(() => authenticate(target.email, "temporary-pass-1", "ip-staff-1")).toThrow(/Credenciales inválidas/);
    setUserActive(admin(), target.id, true);
    expect(authenticate(target.email, "temporary-pass-1", "ip-staff-2").id).toBe(target.id);
  });

  it("records the last login", () => {
    const target = accountant();
    expect(target.lastLoginAt).toBeNull();
    const signedIn = authenticate(target.email, "temporary-pass-1", "ip-staff-3");
    expect(signedIn.lastLoginAt).not.toBeNull();
    expect(listUsers().find((u) => u.id === target.id)?.lastLoginAt).toBe(signedIn.lastLoginAt);
  });

  it("resets a password to a temporary one that must be changed", () => {
    const target = accountant();
    const { token } = createSession(target.id, false);
    const temporary = resetUserPassword(target.id);
    expect(temporary.length).toBeGreaterThanOrEqual(10);
    expect(getSessionUser(token)).toBeNull();
    expect(() => authenticate(target.email, "temporary-pass-1", "ip-staff-4")).toThrow();
    const user = authenticate(target.email, temporary, "ip-staff-5");
    expect(user.mustChangePassword).toBe(true);
    expect(() => changePassword(user.id, temporary, temporary)).toThrow(/distinta/);
    changePassword(user.id, temporary, "brand-new-password-9");
    expect(authenticate(target.email, "brand-new-password-9", "ip-staff-6").mustChangePassword).toBe(false);
  });

  it("new users must change the initial password by default", () => {
    const created = createUser("must-change@test.do", "Must Change", "accountant", "temporary-pass-1");
    expect(created.mustChangePassword).toBe(true);
  });

  it("edits profile and revokes sessions when the role or email changes", () => {
    const target = accountant();
    const { token } = createSession(target.id, false);
    const renamed = updateUser(admin(), target.id, { name: "Renamed Person" });
    expect(renamed.name).toBe("Renamed Person");
    expect(getSessionUser(token)?.id).toBe(target.id);
    updateUser(admin(), target.id, { email: `moved-${target.email}` });
    expect(getSessionUser(token)).toBeNull();
    expect(() => updateUser(admin(), target.id, { email: ADMIN_EMAIL })).toThrow(/Ya existe/);
    expect(() => updateUser(admin(), target.id, { email: "not-an-email" })).toThrow(/Correo/);
  });

  it("migrates old users to full access with delete turned off", () => {
    const row = getDb().prepare("SELECT all_clients FROM users WHERE email = ?").get(ADMIN_EMAIL) as { all_clients: number };
    expect(row.all_clients).toBe(1);
    const legacy = accountant({ allClients: true });
    expect(legacy.permissions.deleteClients).toBe(false);
  });
});

describe("per-user client access", () => {
  it("shows an accountant only the clients assigned to them", () => {
    const a = newClient();
    const b = newClient();
    const user = accountant({ clientIds: [a] });
    expect(listSummariesFor(user).map((c) => c.id)).toEqual([a]);
    expect(openClient(user, a, false).id).toBe(a);
    expect(() => openClient(user, b, false)).toThrow(/no encontrado/);
    expect(() => updateClientAs(user, b, sampleClient({ rnc: "00198765432", name: "x" }))).toThrow(/no encontrado/);
    expect(() => assertCanManageFiles(user, b)).toThrow(/no encontrado/);
  });

  it("new users start with no clients, and allClients shows everything", () => {
    newClient();
    expect(listSummariesFor(accountant())).toEqual([]);
    expect(listSummariesFor(accountant({ allClients: true })).length).toBeGreaterThan(1);
    expect(listSummariesFor(admin()).length).toBeGreaterThan(1);
  });

  it("assigns the creator to clients they create", () => {
    const user = accountant();
    counter += 1;
    const created = createClientAs(user, sampleClient({ rnc: `00300${String(counter).padStart(6, "0")}`, name: "Made By Staff" }));
    expect(listSummariesFor(user).map((c) => c.id)).toEqual([created.id]);
  });

  it("hides files of unassigned clients", () => {
    const id = newClient();
    addAttachment(id, { kind: "anexo", name: "secret.pdf", description: "", mime: "application/pdf", size: 1, storedName: `stored-${id}.pdf` });
    expect(findAttachmentFor(admin(), `stored-${id}.pdf`)?.name).toBe("secret.pdf");
    expect(() => findAttachmentFor(accountant(), `stored-${id}.pdf`)).toThrow(/no encontrado/);
    expect(findAttachmentFor(accountant({ clientIds: [id] }), `stored-${id}.pdf`)?.name).toBe("secret.pdf");
  });

  it("enforces create, edit, delete and file permissions", () => {
    const id = newClient();
    const none = accountant({ allClients: true, permissions: { createClients: false, editClients: false, deleteClients: false, manageFiles: false } });
    expect(() => createClientAs(none, sampleClient({ rnc: "00411111111", name: "No" }))).toThrow(/permiso/);
    expect(() => updateClientAs(none, id, sampleClient({ rnc: "00411111112", name: "No" }))).toThrow(/permiso/);
    expect(() => deleteClientAs(none, id)).toThrow(/permiso/);
    expect(() => assertCanManageFiles(none, id)).toThrow(/permiso/);
    const deleter = accountant({ allClients: true, permissions: { deleteClients: true } });
    expect(() => deleteClientAs(deleter, id)).not.toThrow();
  });

  it("keeps file deletion off by default and separate from managing files", () => {
    const id = newClient();
    const defaults = accountant({ allClients: true });
    expect(defaults.permissions.manageFiles).toBe(true);
    expect(defaults.permissions.deleteFiles).toBe(false);
    expect(() => assertCanManageFiles(defaults, id)).not.toThrow();
    expect(() => assertCanDeleteFiles(defaults, id)).toThrow(/permiso/);
    const deleter = accountant({ allClients: true, permissions: { manageFiles: false, deleteFiles: true } });
    expect(() => assertCanDeleteFiles(deleter, id)).not.toThrow();
    expect(() => assertCanManageFiles(deleter, id)).toThrow(/permiso/);
    expect(admin().permissions.deleteFiles).toBe(true);
  });

  it("answers not found for deleting files of clients the user cannot see", () => {
    const id = newClient();
    const outsider = accountant({ allClients: false, permissions: { deleteFiles: true } });
    expect(() => assertCanDeleteFiles(outsider, id)).toThrow(/no encontrado/);
  });

  it("validates the deleteFiles permission as a boolean and drops unknown keys", () => {
    const yes = accountant({ permissions: { deleteFiles: true } });
    expect(yes.permissions.deleteFiles).toBe(true);
    const junk = accountant({ permissions: { deleteFiles: "yes", unknownKey: true } as never });
    expect(junk.permissions.deleteFiles).toBe(false);
    expect(Object.keys(junk.permissions).sort()).toEqual(["createClients", "deleteClients", "deleteFiles", "editClients", "manageFiles", "viewCredentials"]);
    const flipped = updateUser(admin(), yes.id, { permissions: { deleteFiles: false } });
    expect(flipped.permissions.deleteFiles).toBe(false);
    expect(flipped.permissions.manageFiles).toBe(true);
  });

  it("hides credentials and matrices without the credentials permission, and never overwrites them", () => {
    const id = newClient();
    const blind = accountant({ allClients: true, permissions: { viewCredentials: false } });
    const opened = openClient(blind, id, false);
    expect(JSON.stringify(opened.credentials)).not.toContain("SuperSecretDgii1");
    expect(() => listMatricesFor(blind)).toThrow(/permiso/);
    const edited = sampleClient({ rnc: openClient(admin(), id, false).rnc, name: "Edited Without Creds" });
    edited.credentials.dgii.password = "attacker-value";
    updateClientAs(blind, id, edited);
    const stored = openClient(admin(), id, false);
    expect(stored.name).toBe("Edited Without Creds");
    expect(stored.credentials.dgii.password).toBe("SuperSecretDgii1");
  });

  it("rejects assignments to clients that do not exist", () => {
    expect(() => accountant({ clientIds: ["ghost"] })).toThrow(/no encontrado/);
  });

  it("removes assignments when a client is deleted", () => {
    const id = newClient();
    const user = accountant({ clientIds: [id] });
    deleteClientAs(admin(), id);
    expect(listUsers().find((u) => u.id === user.id)?.clientIds).toEqual([]);
  });
});
