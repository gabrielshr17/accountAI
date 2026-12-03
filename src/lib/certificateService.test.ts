import { describe, expect, it } from "vitest";
import { sampleClient } from "../../test/fixtures";
import { createUser, listUsers } from "./auth";
import {
  assertCanDeleteCertificate,
  assertCanManageCertificate,
  clearCertificateAs,
  createClient,
  deleteClientAs,
  getCertificateFor,
  listSummaries,
  openClient,
  setCertificateAs,
  addAttachment,
} from "./clientService";
import type { SessionUser } from "./types";

let counter = 0;

function admin(): SessionUser {
  const user = listUsers().find((u) => u.role === "admin");
  if (!user) throw new Error("seed admin missing");
  return user;
}

function staff(options: Parameters<typeof createUser>[4] = {}): SessionUser {
  counter += 1;
  return createUser(`cert-staff${counter}@test.do`, `Cert Staff ${counter}`, "accountant", "temporary-pass-1", { mustChangePassword: false, allClients: true, ...options });
}

function newClient(): string {
  counter += 1;
  return createClient(sampleClient({ rnc: `00800${String(counter).padStart(6, "0")}`, name: `Cert Client ${counter}` })).id;
}

const file = (name: string, storedName: string) => ({ name, size: 120, storedName });

describe("certificate file on a client", () => {
  it("starts empty and stores one file, returning the one it replaces", () => {
    const id = newClient();
    expect(openClient(admin(), id, false).certificateFile).toBeNull();
    expect(setCertificateAs(admin(), id, file("a.p12", "stored-a.p12")).previous).toBeNull();
    const opened = openClient(admin(), id, false);
    expect(opened.certificateFile?.name).toBe("a.p12");
    expect(opened.certificateFile?.uploadedAt).toBeTruthy();
    expect(setCertificateAs(admin(), id, file("b.p12", "stored-b.p12")).previous?.storedName).toBe("stored-a.p12");
    expect(openClient(admin(), id, false).certificateFile?.name).toBe("b.p12");
  });

  it("clears the file and reports what was removed", () => {
    const id = newClient();
    setCertificateAs(admin(), id, file("gone.p12", "stored-gone.p12"));
    expect(clearCertificateAs(admin(), id).storedName).toBe("stored-gone.p12");
    expect(openClient(admin(), id, false).certificateFile).toBeNull();
    expect(() => clearCertificateAs(admin(), id)).toThrow(/no tiene/i);
    expect(() => getCertificateFor(admin(), id)).toThrow(/no tiene/i);
  });

  it("requires view credentials for every action and manage files to change it", () => {
    const id = newClient();
    setCertificateAs(admin(), id, file("secret.p12", "stored-secret.p12"));
    const blind = staff({ permissions: { viewCredentials: false } });
    expect(() => getCertificateFor(blind, id)).toThrow(/permiso/);
    expect(() => assertCanManageCertificate(blind, id)).toThrow(/permiso/);
    const readOnly = staff({ permissions: { manageFiles: false } });
    expect(getCertificateFor(readOnly, id).name).toBe("secret.p12");
    expect(() => assertCanManageCertificate(readOnly, id)).toThrow(/permiso/);
    expect(() => clearCertificateAs(readOnly, id)).toThrow(/permiso/);
    expect(() => assertCanManageCertificate(staff(), id)).not.toThrow();
  });

  it("lets a user without delete permission replace the certificate but not delete it", () => {
    const id = newClient();
    const uploader = staff();
    expect(uploader.permissions.deleteFiles).toBe(false);
    expect(setCertificateAs(uploader, id, file("first.p12", "stored-first.p12")).previous).toBeNull();
    expect(setCertificateAs(uploader, id, file("second.p12", "stored-second.p12")).previous?.storedName).toBe("stored-first.p12");
    expect(() => assertCanDeleteCertificate(uploader, id)).toThrow(/permiso/);
    expect(() => clearCertificateAs(uploader, id)).toThrow(/permiso/);
    expect(openClient(admin(), id, false).certificateFile?.name).toBe("second.p12");
  });

  it("requires view credentials, delete files and visibility to delete the certificate", () => {
    const id = newClient();
    setCertificateAs(admin(), id, file("keep.p12", "stored-keep.p12"));
    const noView = staff({ permissions: { deleteFiles: true, viewCredentials: false } });
    expect(() => assertCanDeleteCertificate(noView, id)).toThrow(/permiso/);
    const outsider = staff({ allClients: false, permissions: { deleteFiles: true } });
    expect(() => assertCanDeleteCertificate(outsider, id)).toThrow(/no encontrado/);
    const deleter = staff({ permissions: { deleteFiles: true, manageFiles: false } });
    expect(clearCertificateAs(deleter, id).name).toBe("keep.p12");
  });

  it("answers not found for clients the user cannot see", () => {
    const id = newClient();
    setCertificateAs(admin(), id, file("hidden.p12", "stored-hidden.p12"));
    const outsider = staff({ allClients: false });
    expect(() => getCertificateFor(outsider, id)).toThrow(/no encontrado/);
    expect(() => assertCanManageCertificate(outsider, id)).toThrow(/no encontrado/);
  });

  it("hides the file from users without the credentials permission", () => {
    const id = newClient();
    setCertificateAs(admin(), id, file("private.p12", "stored-private.p12"));
    const blind = staff({ permissions: { viewCredentials: false } });
    expect(openClient(blind, id, false).certificateFile).toBeNull();
  });

  it("does not count the certificate as an attachment", () => {
    const id = newClient();
    addAttachment(id, { kind: "anexo", name: "doc.pdf", description: "", mime: "application/pdf", size: 1, storedName: `doc-${id}.pdf` });
    setCertificateAs(admin(), id, file("cert.p12", "stored-cert-count.p12"));
    expect(listSummaries().find((c) => c.id === id)?.attachmentCount).toBe(1);
  });

  it("returns every stored file name when the client is deleted", () => {
    const id = newClient();
    addAttachment(id, { kind: "anexo", name: "doc.pdf", description: "", mime: "application/pdf", size: 1, storedName: `doc-del-${id}.pdf` });
    setCertificateAs(admin(), id, file("cert.p12", `cert-del-${id}.p12`));
    expect(deleteClientAs(admin(), id).sort()).toEqual([`cert-del-${id}.p12`, `doc-del-${id}.pdf`]);
  });

  it("never exposes the stored name to callers of the view functions", () => {
    const id = newClient();
    setCertificateAs(admin(), id, file("view.p12", "stored-view.p12"));
    const opened = openClient(admin(), id, false);
    expect(opened.certificateFile).toEqual({ name: "view.p12", size: 120, uploadedAt: expect.any(String) });
    expect(JSON.stringify(opened)).not.toContain("stored-view.p12");
  });

  it("returns the persisted timestamp when a file is set", () => {
    const id = newClient();
    const { current } = setCertificateAs(admin(), id, file("time.p12", "stored-time.p12"));
    expect(openClient(admin(), id, false).certificateFile?.uploadedAt).toBe(current.uploadedAt);
  });
});
