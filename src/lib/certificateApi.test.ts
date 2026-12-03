import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GET as auditRoute } from "@/app/api/audit/route";
import { DELETE as deleteCertificate, GET as downloadCertificate, POST as uploadCertificate } from "@/app/api/clients/[id]/certificate/route";
import { GET as getFileRoute } from "@/app/api/files/[name]/route";
import { DELETE as deleteClientRoute, PUT as updateClientRoute } from "@/app/api/clients/[id]/route";
import { POST as createClientRoute } from "@/app/api/clients/route";
import { POST as uploadAttachment } from "@/app/api/clients/[id]/files/route";
import { loginCookie, makeRequest, sampleClient } from "../../test/fixtures";
import { createUser } from "./auth";
import { createClient, getClient } from "./clientService";
import { readDecrypted } from "./fileStore";
import { getUploadDir } from "./db";

let counter = 0;

function certBytes(size = 200, first = 0x30): Buffer {
  const data = Buffer.alloc(size, 7);
  data[0] = first;
  return data;
}

function newClientId(): string {
  counter += 1;
  return createClient(sampleClient({ rnc: `00900${String(counter).padStart(6, "0")}`, name: `Cert Api Client ${counter}` })).id;
}

function staffCookie(options: Parameters<typeof createUser>[4]): string {
  counter += 1;
  const email = `cert-api${counter}@test.do`;
  createUser(email, `Cert Api ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false, ...options });
  return loginCookie(email, "staff-password-12");
}

function formWith(name: string, type: string, data: Buffer): FormData {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(data)], name, { type }));
  return form;
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function upload(id: string, cookie: string, name = "cert.p12", type = "application/x-pkcs12", data = certBytes()) {
  return uploadCertificate(makeRequest(`/api/clients/${id}/certificate`, { method: "POST", cookie, form: formWith(name, type, data) }), ctx(id));
}

const get = (id: string, cookie?: string) => downloadCertificate(makeRequest(`/api/clients/${id}/certificate`, { cookie }), ctx(id));
const del = (id: string, cookie?: string) => deleteCertificate(makeRequest(`/api/clients/${id}/certificate`, { method: "DELETE", cookie }), ctx(id));

function filesOnDisk(): string[] {
  return fs.readdirSync(getUploadDir());
}

describe("certificate upload", () => {
  it("accepts valid files, hides the stored name and accepts alternative types", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const res = await upload(id, cookie);
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.name).toBe("cert.p12");
    expect(body.size).toBe(200);
    expect(body).not.toHaveProperty("storedName");
    expect((await upload(id, cookie, "cert.p12", "application/octet-stream")).status).toBe(201);
    expect((await upload(id, cookie, "CERT.PFX", "")).status).toBe(201);
  });

  it("rejects bad names, types, sizes and signatures without writing files", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const before = filesOnDisk().length;
    const cases: [string, string, Buffer][] = [
      ["cert.pem", "application/x-pkcs12", certBytes()],
      ["cert.p12.exe", "application/x-pkcs12", certBytes()],
      ["cert.png", "image/png", certBytes()],
      ["cert.p12", "image/png", certBytes()],
      ["cert.p12", "application/x-pkcs12", certBytes(1048577)],
      ["cert.p12", "application/x-pkcs12", Buffer.alloc(0)],
      ["cert.p12", "application/x-pkcs12", certBytes(200, 0x25)],
      ["cert.p12", "application/x-pkcs12", certBytes(200, 0x00)],
      ["cert.p12", "application/x-pkcs12", Buffer.from([0x30, 0, 0])],
    ];
    for (const [name, type, data] of cases) {
      expect((await upload(id, cookie, name, type, data)).status, `${name} ${type} ${data.length}`).toBe(400);
    }
    expect((await upload(id, cookie, "cert.p12", "application/x-pkcs12", certBytes(1048576))).status).toBe(201);
    expect(filesOnDisk().length).toBe(before + 1);
  });

  it("requires a file field", async () => {
    const id = newClientId();
    const form = new FormData();
    form.append("file", "just text");
    const res = await uploadCertificate(makeRequest(`/api/clients/${id}/certificate`, { method: "POST", cookie: loginCookie(), form }), ctx(id));
    expect(res.status).toBe(400);
  });

  it("stores the file encrypted and replaces the previous one", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const first = certBytes(300);
    await upload(id, cookie, "first.p12", "application/x-pkcs12", first);
    const firstStored = getClient(id).certificateFile?.storedName ?? "";
    expect(fs.readFileSync(path.join(getUploadDir(), firstStored)).equals(first)).toBe(false);
    expect((await readDecrypted(firstStored)).equals(first)).toBe(true);
    await upload(id, cookie, "second.p12");
    const current = getClient(id).certificateFile;
    expect(current?.name).toBe("second.p12");
    expect(filesOnDisk()).not.toContain(firstStored);
    expect(filesOnDisk()).toContain(current?.storedName);
    const audit = (await (await auditRoute(makeRequest("/api/audit", { cookie }))).json()) as { action: string; detail: string | null }[];
    expect(audit.some((a) => a.action === "certificate.upload" && a.detail === "second.p12 (reemplazo)")).toBe(true);
  });

  it("keeps only the base name of a path-like upload", async () => {
    const id = newClientId();
    await upload(id, loginCookie(), String.raw`..\..\evil.p12`);
    expect(getClient(id).certificateFile?.name).toBe("evil.p12");
  });
});

describe("certificate cleanup failures", () => {
  function blockStoredFile(storedName: string): void {
    const target = path.join(getUploadDir(), storedName);
    fs.rmSync(target);
    fs.mkdirSync(target);
  }

  it("keeps the new certificate when the old file cannot be removed", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    await upload(id, cookie, "old.p12");
    blockStoredFile(getClient(id).certificateFile?.storedName ?? "");
    const replacement = certBytes(222);
    expect((await upload(id, cookie, "new.p12", "application/x-pkcs12", replacement)).status).toBe(201);
    const res = await get(id, cookie);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(replacement)).toBe(true);
  });

  it("still reports a deletion that already happened when the file cannot be removed", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    await upload(id, cookie, "stuck.p12");
    blockStoredFile(getClient(id).certificateFile?.storedName ?? "");
    expect((await del(id, cookie)).status).toBe(200);
    expect(getClient(id).certificateFile).toBeNull();
    const audit = (await (await auditRoute(makeRequest("/api/audit", { cookie }))).json()) as { action: string; entityId: string | null }[];
    expect(audit.some((a) => a.action === "certificate.delete" && a.entityId === id)).toBe(true);
  });

  it("rejects an oversized declared body before reading it", async () => {
    const id = newClientId();
    const request = makeRequest(`/api/clients/${id}/certificate`, { method: "POST", cookie: loginCookie(), form: formWith("big.p12", "application/x-pkcs12", certBytes(10)) });
    const huge = new Request(request.url, {
      method: "POST",
      headers: { ...Object.fromEntries(request.headers), "content-length": String(50 * 1024 * 1024) },
      body: formWith("big.p12", "application/x-pkcs12", certBytes(10)),
    });
    const res = await uploadCertificate(new (request.constructor as typeof import("next/server").NextRequest)(huge), ctx(id));
    expect(res.status).toBe(400);
  });
});

describe("certificate download and delete", () => {
  it("serves decrypted bytes only as a hardened attachment", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const data = certBytes(321);
    await upload(id, cookie, "mi cert.p12", "application/x-pkcs12", data);
    const res = await get(id, cookie);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(data)).toBe(true);
    expect(res.headers.get("content-type")).toBe("application/x-pkcs12");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(res.headers.get("content-disposition")).toContain("mi cert.p12");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("answers 404 when there is no certificate", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    expect((await get(id, cookie)).status).toBe(404);
    expect((await del(id, cookie)).status).toBe(404);
  });

  it("is never served by the generic file route", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    await upload(id, cookie);
    const stored = getClient(id).certificateFile?.storedName ?? "";
    const res = await getFileRoute(makeRequest(`/api/files/${stored}`, { cookie }), { params: Promise.resolve({ name: stored }) });
    expect(res.status).toBe(404);
  });

  it("deletes the record and the file", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    await upload(id, cookie);
    const stored = getClient(id).certificateFile?.storedName ?? "";
    expect((await del(id, cookie)).status).toBe(200);
    expect(getClient(id).certificateFile).toBeNull();
    expect(filesOnDisk()).not.toContain(stored);
  });

  it("removes the certificate and attachments when the client is deleted", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    await upload(id, cookie);
    const form = new FormData();
    form.append("file", new File([new Uint8Array(Buffer.from("%PDF-1.4 test"))], "doc.pdf", { type: "application/pdf" }));
    await uploadAttachment(makeRequest(`/api/clients/${id}/files`, { method: "POST", cookie, form }), ctx(id));
    const record = getClient(id);
    const names = [record.certificateFile?.storedName ?? "", ...record.attachments.map((a) => a.storedName)];
    expect(names.every((n) => filesOnDisk().includes(n))).toBe(true);
    const res = await deleteClientRoute(makeRequest(`/api/clients/${id}`, { method: "DELETE", cookie }), ctx(id));
    expect(res.status).toBe(200);
    expect(names.some((n) => filesOnDisk().includes(n))).toBe(false);
  });
});

describe("certificate access rules", () => {
  it("returns 401 without a session", async () => {
    const id = newClientId();
    expect((await upload(id, "")).status).toBe(401);
    expect((await get(id)).status).toBe(401);
    expect((await del(id)).status).toBe(401);
  });

  it("returns 403 without view credentials, whatever else the user can do", async () => {
    const id = newClientId();
    await upload(id, loginCookie());
    const cookie = staffCookie({ allClients: true, permissions: { viewCredentials: false } });
    expect((await upload(id, cookie)).status).toBe(403);
    expect((await get(id, cookie)).status).toBe(403);
    expect((await del(id, cookie)).status).toBe(403);
  });

  it("lets a read-only user download but not change the file", async () => {
    const id = newClientId();
    await upload(id, loginCookie());
    const cookie = staffCookie({ allClients: true, permissions: { manageFiles: false } });
    expect((await get(id, cookie)).status).toBe(200);
    expect((await upload(id, cookie)).status).toBe(403);
    expect((await del(id, cookie)).status).toBe(403);
  });

  it("lets a user without delete permission replace the file but gets 403 on delete", async () => {
    const id = newClientId();
    const cookie = staffCookie({ allClients: true });
    expect((await upload(id, cookie, "first.p12")).status).toBe(201);
    expect((await upload(id, cookie, "second.p12")).status).toBe(201);
    expect((await del(id, cookie)).status).toBe(403);
    expect(getClient(id).certificateFile?.name).toBe("second.p12");
  });

  it("allows delete with delete permission and view credentials only", async () => {
    const id = newClientId();
    await upload(id, loginCookie());
    const blind = staffCookie({ allClients: true, permissions: { deleteFiles: true, viewCredentials: false } });
    expect((await del(id, blind)).status).toBe(403);
    const deleter = staffCookie({ allClients: true, permissions: { deleteFiles: true, manageFiles: false } });
    expect((await del(id, deleter)).status).toBe(200);
    expect(getClient(id).certificateFile).toBeNull();
  });

  it("returns 404 for clients the user cannot see", async () => {
    const id = newClientId();
    await upload(id, loginCookie());
    const cookie = staffCookie({ allClients: false, permissions: { deleteFiles: true } });
    expect((await get(id, cookie)).status).toBe(404);
    expect((await upload(id, cookie)).status).toBe(404);
    expect((await del(id, cookie)).status).toBe(404);
  });

  it("audits uploads, downloads and deletions without file contents", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    await upload(id, cookie, "audited.p12");
    await get(id, cookie);
    await del(id, cookie);
    const audit = (await (await auditRoute(makeRequest("/api/audit", { cookie }))).json()) as {
      action: string;
      entityId: string | null;
      detail: string | null;
      userEmail: string | null;
    }[];
    const mine = audit.filter((a) => a.entityId === id && a.action.startsWith("certificate."));
    expect(mine.map((a) => a.action).sort()).toEqual(["certificate.delete", "certificate.download", "certificate.upload"]);
    for (const entry of mine) {
      expect(entry.detail).toBe("audited.p12");
      expect(entry.userEmail).toBe("admin@test.do");
    }
  });
});

describe("hostile client bodies", () => {
  const hostile = (base: ReturnType<typeof sampleClient>) => ({
    ...base,
    certificateFile: { name: "x.p12", size: 1, storedName: "someone-elses-file.p12", uploadedAt: "1999-01-01T00:00:00.000Z" },
    attachments: [{ id: "x", kind: "anexo", name: "stolen.pdf", description: "", mime: "application/pdf", size: 1, storedName: "someone-elses-file.pdf" }],
    credentials: { ...base.credentials, certificado: { password: "KeepThis-1", reception: "free text" } },
  });

  it("cannot set the certificate, attachments or reception through PUT", async () => {
    const cookie = loginCookie();
    const id = newClientId();
    await upload(id, cookie, "legit.p12");
    const before = getClient(id);
    const body = hostile(sampleClient({ rnc: before.rnc, name: "Hostile Put" }));
    const res = await updateClientRoute(makeRequest(`/api/clients/${id}`, { method: "PUT", cookie, body }), ctx(id));
    expect(res.status).toBe(200);
    const after = getClient(id);
    expect(after.certificateFile).toEqual(before.certificateFile);
    expect(after.attachments).toEqual([]);
    expect(after.credentials.certificado).toEqual({ password: "KeepThis-1" });
    expect(JSON.stringify(after)).not.toContain("someone-elses-file");
  });

  it("cannot set the certificate, attachments or reception through POST", async () => {
    counter += 1;
    const body = hostile(sampleClient({ rnc: `00950${String(counter).padStart(6, "0")}`, name: "Hostile Post" }));
    const res = await createClientRoute(makeRequest("/api/clients", { method: "POST", cookie: loginCookie(), body }));
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: string };
    const stored = getClient(created.id);
    expect(stored.certificateFile).toBeNull();
    expect(stored.attachments).toEqual([]);
    expect(stored.credentials.certificado).toEqual({ password: "KeepThis-1" });
  });
});
