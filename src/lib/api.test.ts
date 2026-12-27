import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GET as getFile } from "@/app/api/files/[name]/route";
import { GET as listClients, POST as postClient } from "@/app/api/clients/route";
import { DELETE as deleteFile, POST as uploadFile } from "@/app/api/clients/[id]/files/route";
import { POST as login } from "@/app/api/auth/login/route";
import { GET as listUsers } from "@/app/api/users/route";
import { GET as listAudit } from "@/app/api/audit/route";
import { GET as meRoute } from "@/app/api/auth/me/route";
import { POST as changePasswordRoute } from "@/app/api/auth/password/route";
import { PUT as updateUserRoute } from "@/app/api/users/[id]/route";
import { POST as activeRoute } from "@/app/api/users/[id]/active/route";
import { POST as resetRoute } from "@/app/api/users/[id]/reset-password/route";
import { POST as logoutUserRoute } from "@/app/api/users/[id]/logout/route";
import { GET as getClientRoute } from "@/app/api/clients/[id]/route";
import { GET as storageRoute } from "@/app/api/storage/route";
import { loginCookie, makeRequest, sampleClient } from "../../test/fixtures";
import { getUploadDir } from "./db";
import { ApiClient } from "./apiClient";
import { createUser } from "./auth";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000005ffffff0000000049454e44ae426082", "hex");

describe("api routes", () => {
  it("blocks unauthenticated requests", async () => {
    expect((await listClients(makeRequest("/api/clients"))).status).toBe(401);
    expect((await getFile(makeRequest("/api/files/x.png"), { params: Promise.resolve({ name: "x.png" }) })).status).toBe(401);
  });

  it("logs in through the route and sets a hardened cookie", async () => {
    const bad = await login(makeRequest("/api/auth/login", { method: "POST", body: { user: "admin@test.do", password: "wrong" } }));
    expect(bad.status).toBe(401);
    const ok = await login(makeRequest("/api/auth/login", { method: "POST", body: { user: "admin@test.do", password: "Admin-Password-2026", remember: true } }));
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
  });

  it("rejects cross-origin mutations", async () => {
    const cookie = loginCookie();
    const res = await postClient(makeRequest("/api/clients", { method: "POST", cookie, origin: "http://evil.example", body: sampleClient() }));
    expect(res.status).toBe(403);
  });

  it("creates clients, hides credentials from the list and audits", async () => {
    const cookie = loginCookie();
    const created = await postClient(makeRequest("/api/clients", { method: "POST", cookie, origin: "http://localhost:3000", body: sampleClient() }));
    expect(created.status).toBe(201);
    const list = await (await listClients(makeRequest("/api/clients", { cookie }))).text();
    expect(list).toContain("ACME TEST");
    expect(list).not.toContain("SuperSecretDgii1");
    const audit = (await (await listAudit(makeRequest("/api/audit", { cookie }))).json()) as { action: string }[];
    expect(audit.some((a) => a.action === "client.create")).toBe(true);
  });

  it("restricts admin endpoints to admins", async () => {
    createUser("acct@test.do", "Accountant", "accountant", "accountant-pass-1", { mustChangePassword: false });
    const cookie = loginCookie("acct@test.do", "accountant-pass-1");
    expect((await listUsers(makeRequest("/api/users", { cookie }))).status).toBe(403);
    expect((await listAudit(makeRequest("/api/audit", { cookie }))).status).toBe(403);
    expect((await storageRoute(makeRequest("/api/storage", { cookie }))).status).toBe(403);
  });

  it("reports the storage status to admins only", async () => {
    expect((await storageRoute(makeRequest("/api/storage"))).status).toBe(401);
    process.env.ACCOUNTAI_REQUIRE_PERSISTENT_DISK = "true";
    try {
      const res = await storageRoute(makeRequest("/api/storage", { cookie: loginCookie() }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ required: true, persistent: false });
    } finally {
      delete process.env.ACCOUNTAI_REQUIRE_PERSISTENT_DISK;
    }
  });

  it("uploads encrypted files, serves them decrypted and validates content", async () => {
    const cookie = loginCookie();
    const created = (await (await postClient(makeRequest("/api/clients", { method: "POST", cookie, body: sampleClient({ rnc: "101010632", name: "Files Co" }) }))).json()) as {
      id: string;
    };
    const ctx = { params: Promise.resolve({ id: created.id }) };

    const fake = new FormData();
    fake.append("file", new File([Buffer.from("not really a png")], "fake.png", { type: "image/png" }));
    expect((await uploadFile(makeRequest(`/api/clients/${created.id}/files`, { method: "POST", cookie, form: fake }), ctx)).status).toBe(400);

    const form = new FormData();
    form.append("file", new File([PNG], "pixel.png", { type: "image/png" }));
    form.append("kind", "fachada");
    const uploaded = await uploadFile(makeRequest(`/api/clients/${created.id}/files`, { method: "POST", cookie, form }), ctx);
    expect(uploaded.status).toBe(201);
    const attachment = (await uploaded.json()) as { storedName: string };

    const onDisk = fs.readFileSync(path.join(getUploadDir(), attachment.storedName));
    expect(onDisk.equals(PNG)).toBe(false);

    const served = await getFile(makeRequest(`/api/files/${attachment.storedName}`, { cookie }), { params: Promise.resolve({ name: attachment.storedName }) });
    expect(served.status).toBe(200);
    expect(Buffer.from(await served.arrayBuffer()).equals(PNG)).toBe(true);
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");

    const traversal = await getFile(makeRequest("/api/files/..%2F..%2Faccountai.db", { cookie }), { params: Promise.resolve({ name: "../../accountai.db" }) });
    expect(traversal.status).toBe(404);
  });

  it("separates uploading from deleting attachments", async () => {
    const adminCookie = loginCookie();
    const created = (await (
      await postClient(makeRequest("/api/clients", { method: "POST", cookie: adminCookie, body: sampleClient({ rnc: "101010644", name: "Delete Files Co" }) }))
    ).json()) as {
      id: string;
    };
    const ctx = { params: Promise.resolve({ id: created.id }) };
    const send = async (cookie: string) => {
      const form = new FormData();
      form.append("file", new File([PNG], "pixel.png", { type: "image/png" }));
      const res = await uploadFile(makeRequest(`/api/clients/${created.id}/files`, { method: "POST", cookie, form }), ctx);
      return (await res.json()) as { id: string; storedName: string };
    };
    const remove = (cookie: string, attachmentId: string) =>
      deleteFile(makeRequest(`/api/clients/${created.id}/files?attachmentId=${attachmentId}`, { method: "DELETE", cookie }), ctx);

    createUser("uploader@test.do", "Uploader", "accountant", "uploader-pass-123", { mustChangePassword: false, allClients: true });
    const uploader = loginCookie("uploader@test.do", "uploader-pass-123");
    const mine = await send(uploader);
    expect((await remove(uploader, mine.id)).status).toBe(403);
    expect(fs.existsSync(path.join(getUploadDir(), mine.storedName))).toBe(true);
    const audit = (await (await listAudit(makeRequest("/api/audit", { cookie: adminCookie }))).json()) as { action: string }[];
    expect(audit.some((a) => a.action === "file.delete")).toBe(false);

    createUser("deleter@test.do", "Deleter", "accountant", "deleter-pass-1234", {
      mustChangePassword: false,
      allClients: true,
      permissions: { manageFiles: false, deleteFiles: true },
    });
    const deleter = loginCookie("deleter@test.do", "deleter-pass-1234");
    expect((await remove(deleter, mine.id)).status).toBe(200);
    expect(fs.existsSync(path.join(getUploadDir(), mine.storedName))).toBe(false);

    const second = await send(adminCookie);
    expect((await remove(adminCookie, second.id)).status).toBe(200);
  });

  it("returns 404 for unknown clients", async () => {
    const cookie = loginCookie();
    const res = await getClientRoute(makeRequest("/api/clients/nope", { cookie }), { params: Promise.resolve({ id: "nope" }) });
    expect(res.status).toBe(404);
  });

  it("blocks every route except password change until a temporary password is replaced", async () => {
    createUser("forced@test.do", "Forced", "accountant", "temporary-pass-1");
    const cookie = loginCookie("forced@test.do", "temporary-pass-1");
    const blocked = await listClients(makeRequest("/api/clients", { cookie }));
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { error: string }).error).toBe("Debe cambiar su contraseña");
    const me = await meRoute(makeRequest("/api/auth/me", { cookie }));
    expect(me.status).toBe(200);
    expect(((await me.json()) as { mustChangePassword: boolean }).mustChangePassword).toBe(true);
    const changed = await changePasswordRoute(makeRequest("/api/auth/password", { method: "POST", cookie, body: { current: "temporary-pass-1", next: "chosen-by-user-77" } }));
    expect(changed.status).toBe(200);
    const fresh = loginCookie("forced@test.do", "chosen-by-user-77");
    expect((await listClients(makeRequest("/api/clients", { cookie: fresh }))).status).toBe(200);
  });

  it("applies per-user client access through the routes", async () => {
    const adminCookie = loginCookie();
    const made = (await (
      await postClient(makeRequest("/api/clients", { method: "POST", cookie: adminCookie, body: sampleClient({ rnc: "00512345678", name: "Hidden Co" }) }))
    ).json()) as { id: string };
    createUser("limited@test.do", "Limited", "accountant", "limited-pass-123", { mustChangePassword: false });
    const cookie = loginCookie("limited@test.do", "limited-pass-123");
    expect(await (await listClients(makeRequest("/api/clients", { cookie }))).json()).toEqual([]);
    const res = await getClientRoute(makeRequest(`/api/clients/${made.id}`, { cookie }), { params: Promise.resolve({ id: made.id }) });
    expect(res.status).toBe(404);
  });

  it("lets admins manage users through the routes and protects them from non-admins", async () => {
    const adminCookie = loginCookie();
    const target = createUser("managed@test.do", "Managed", "accountant", "managed-pass-1234", { mustChangePassword: false });
    const ctx = { params: Promise.resolve({ id: target.id }) };
    const edited = await updateUserRoute(makeRequest(`/api/users/${target.id}`, { method: "PUT", cookie: adminCookie, body: { name: "Managed Renamed", allClients: true } }), ctx);
    expect(edited.status).toBe(200);
    expect(((await edited.json()) as { name: string }).name).toBe("Managed Renamed");
    const off = await activeRoute(makeRequest(`/api/users/${target.id}/active`, { method: "POST", cookie: adminCookie, body: { active: false } }), ctx);
    expect(((await off.json()) as { active: boolean }).active).toBe(false);
    const reset = await resetRoute(makeRequest(`/api/users/${target.id}/reset-password`, { method: "POST", cookie: adminCookie }), ctx);
    expect(((await reset.json()) as { temporaryPassword: string }).temporaryPassword.length).toBeGreaterThanOrEqual(10);
    const out = await logoutUserRoute(makeRequest(`/api/users/${target.id}/logout`, { method: "POST", cookie: adminCookie }), ctx);
    expect(out.status).toBe(200);
    createUser("peer@test.do", "Peer", "accountant", "peer-pass-12345", { mustChangePassword: false });
    const peerCookie = loginCookie("peer@test.do", "peer-pass-12345");
    expect((await updateUserRoute(makeRequest(`/api/users/${target.id}`, { method: "PUT", cookie: peerCookie, body: { role: "admin" } }), ctx)).status).toBe(403);
    expect((await resetRoute(makeRequest(`/api/users/${target.id}/reset-password`, { method: "POST", cookie: peerCookie }), ctx)).status).toBe(403);
    const audit = (await (await listAudit(makeRequest("/api/audit", { cookie: adminCookie }))).json()) as { action: string }[];
    for (const action of ["user.update", "user.deactivate", "user.reset-password", "user.logout-everywhere"]) expect(audit.some((a) => a.action === action)).toBe(true);
  });
});

describe("ApiClient pdf download", () => {
  it("builds the export url with and without access", () => {
    expect(ApiClient.clientPdfUrl("abc", false)).toBe("/api/clients/abc/pdf");
    expect(ApiClient.clientPdfUrl("abc", true)).toBe("/api/clients/abc/pdf?accesos=1");
    expect(ApiClient.clientPdfUrl("a/b c", false)).toBe("/api/clients/a%2Fb%20c/pdf");
  });

  it("returns the blob and the file name from the response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("%PDF-1.7", { status: 200, headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="ficha-1-20261227.pdf"; filename*=UTF-8''ficha-1-20261227.pdf` } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const result = await ApiClient.downloadClientPdf("abc", true);
      expect(fetchMock).toHaveBeenCalledWith("/api/clients/abc/pdf?accesos=1", { credentials: "same-origin" });
      expect(result.fileName).toBe("ficha-1-20261227.pdf");
      expect(await result.blob.text()).toBe("%PDF-1.7");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back to a generic file name", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("%PDF-1.7", { status: 200 })));
    try {
      expect((await ApiClient.downloadClientPdf("abc", false)).fileName).toBe("ficha.pdf");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("raises the server message on errors and a generic one when the body is not json", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error: "No tiene permiso para realizar esta acción" }, { status: 403 })));
    try {
      await expect(ApiClient.downloadClientPdf("abc", true)).rejects.toMatchObject({ message: "No tiene permiso para realizar esta acción", status: 403 });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("<html>", { status: 502 })));
      await expect(ApiClient.downloadClientPdf("abc", false)).rejects.toMatchObject({ message: "Servicio no disponible", status: 502 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
