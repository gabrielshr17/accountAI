import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { GET as auditRoute } from "@/app/api/audit/route";
import { GET as listClientsRoute } from "@/app/api/clients/route";
import { GET as getClientRoute } from "@/app/api/clients/[id]/route";
import { GET as getFile } from "@/app/api/files/[name]/route";
import { DELETE as deleteFile, POST as uploadFile, PUT as renameFile } from "@/app/api/clients/[id]/files/route";
import { loginCookie, makeRequest, sampleClient } from "../../test/fixtures";
import { createUser } from "./auth";
import { createClient, getClient, listSummaries } from "./clientService";
import { getUploadDir } from "./db";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000005ffffff0000000049454e44ae426082", "hex");

let counter = 0;

function newClientId(): string {
  counter += 1;
  return createClient(sampleClient({ rnc: `00700${String(counter).padStart(6, "0")}`, name: `Attachment Client ${counter}` })).id;
}

function staffCookie(options: Parameters<typeof createUser>[4]): string {
  counter += 1;
  const email = `attach${counter}@test.do`;
  createUser(email, `Attach ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false, ...options });
  return loginCookie(email, "staff-password-12");
}

function upload(id: string, cookie: string, fields: Record<string, string | Blob>, name = "doc.png") {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(PNG)], name, { type: "image/png" }));
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return uploadFile(makeRequest(`/api/clients/${id}/files`, { method: "POST", cookie, form }), { params: Promise.resolve({ id }) });
}

function uploadCount(): number {
  return fs.readdirSync(getUploadDir()).length;
}

describe("custom attachment names", () => {
  it("stores a normalized label for the other kind and audits it", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const res = await upload(id, cookie, { kind: "otro", label: "  Poder   notarial  " }, "poder.png");
    expect(res.status).toBe(201);
    const created = (await res.json()) as { label: string; kind: string; name: string };
    expect(created).toMatchObject({ kind: "otro", label: "Poder notarial", name: "poder.png" });
    expect(getClient(id).attachments[0]?.label).toBe("Poder notarial");
    const audit = (await (await auditRoute(makeRequest("/api/audit", { cookie }))).json()) as { action: string; entityId: string | null; detail: string | null }[];
    expect(audit.some((a) => a.action === "file.upload" && a.entityId === id && a.detail === "poder.png (Poder notarial)")).toBe(true);
  });

  it("accepts a 60 code point label with accents", async () => {
    const id = newClientId();
    const label = `${"ñé".repeat(29)}ab`;
    expect((await upload(id, loginCookie(), { kind: "otro", label })).status).toBe(201);
    expect(getClient(id).attachments[0]?.label).toBe(label);
  });

  it("rejects an invalid label for the other kind without storing the file", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const before = uploadCount();
    const bad: Record<string, string | Blob>[] = [
      { kind: "otro" },
      { kind: "otro", label: "" },
      { kind: "otro", label: "   " },
      { kind: "otro", label: "x".repeat(61) },
      { kind: "otro", label: "a\u0000b" },
      { kind: "otro", label: "a\nb" },
      { kind: "otro", label: "a‮b" },
      { kind: "otro", label: new Blob(["not a string"]) },
    ];
    for (const fields of bad) expect((await upload(id, cookie, fields)).status).toBe(400);
    expect(uploadCount()).toBe(before);
    expect(getClient(id).attachments).toHaveLength(0);
  });

  it("stores a label on a standard kind and rejects an invalid non-empty one", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    expect((await upload(id, cookie, { kind: "contrato", label: "Contrato 2026" })).status).toBe(201);
    expect(getClient(id).attachments[0]).toMatchObject({ kind: "contrato", label: "Contrato 2026" });
    const before = uploadCount();
    expect((await upload(id, cookie, { kind: "contrato", label: "x".repeat(61) })).status).toBe(400);
    expect(uploadCount()).toBe(before);
  });

  it("ignores an empty label on a standard kind and leaves older attachments without a label", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const res = await upload(id, cookie, { kind: "fachada", label: "" });
    expect(res.status).toBe(201);
    expect("label" in ((await res.json()) as object)).toBe(false);
    expect(getClient(id).attachments[0]?.label).toBeUndefined();
  });

  it("answers 403 before validating the label for a user who cannot manage files", async () => {
    const id = newClientId();
    const cookie = staffCookie({ allClients: true, permissions: { manageFiles: false } });
    expect((await upload(id, cookie, { kind: "otro", label: "" })).status).toBe(403);
  });
});

interface Stored {
  id: string;
  kind: string;
  name: string;
  storedName: string;
  mime: string;
  size: number;
  label?: string;
}

async function seed(id: string, fields: Record<string, string> = { kind: "fachada" }, name = "frente.png"): Promise<Stored> {
  const res = await upload(id, loginCookie(), fields, name);
  expect(res.status).toBe(201);
  return (await res.json()) as Stored;
}

function rename(id: string, attachmentId: string | null, cookie: string | undefined, body: unknown) {
  const query = attachmentId === null ? "" : `?attachmentId=${attachmentId}`;
  return renameFile(makeRequest(`/api/clients/${id}/files${query}`, { method: "PUT", cookie, body }), { params: Promise.resolve({ id }) });
}

describe("rename attachments", () => {
  it("sets the label and keeps every other field", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const original = await seed(id);
    const res = await rename(id, original.id, cookie, { label: "  Escritura   2020 " });
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Stored;
    expect(updated).toEqual({ ...original, label: "Escritura 2020" });
    expect(getClient(id).attachments[0]).toMatchObject({ id: original.id, name: "frente.png", storedName: original.storedName, kind: "fachada", label: "Escritura 2020" });
  });

  it("audits the rename with the previous title and the new label", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const original = await seed(id);
    await rename(id, original.id, cookie, { label: "Escritura 2020" });
    await rename(id, original.id, cookie, { label: "Escritura 2021" });
    const audit = (await (await auditRoute(makeRequest("/api/audit", { cookie }))).json()) as { action: string; entityId: string | null; detail: string | null }[];
    const details = audit.filter((a) => a.action === "file.rename" && a.entityId === id).map((a) => a.detail);
    expect(details).toContain("frente.png: Fachada del Local -> Escritura 2020");
    expect(details).toContain("frente.png: Escritura 2020 -> Escritura 2021");
  });

  it("treats the same label as a successful write that is still audited", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const original = await seed(id, { kind: "otro", label: "Poder" });
    expect((await rename(id, original.id, cookie, { label: "Poder" })).status).toBe(200);
    expect(getClient(id).attachments[0]?.label).toBe("Poder");
  });

  it("validates the request in order", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const original = await seed(id);
    expect((await rename(id, null, cookie, { label: "X" })).status).toBe(400);
    expect((await rename(id, original.id, cookie, [])).status).toBe(400);
    expect((await rename(id, original.id, cookie, undefined)).status).toBe(400);
    for (const label of [undefined, "", "   ", "x".repeat(61), "a\u0000b", "a\nb", "a\u202eb", 42]) {
      expect((await rename(id, original.id, cookie, { label })).status).toBe(400);
    }
    expect((await rename(id, "does-not-exist", cookie, { label: "X" })).status).toBe(404);
    expect(getClient(id).attachments[0]?.label).toBeUndefined();
  });

  it("does not rename an attachment of another client", async () => {
    const mine = newClientId();
    const other = newClientId();
    const theirs = await seed(other);
    expect((await rename(mine, theirs.id, loginCookie(), { label: "X" })).status).toBe(404);
    expect(getClient(other).attachments[0]?.label).toBeUndefined();
  });

  it("requires a session, manage files and visibility", async () => {
    const id = newClientId();
    const original = await seed(id);
    expect((await rename(id, original.id, undefined, { label: "X" })).status).toBe(401);
    const readOnly = staffCookie({ allClients: true, permissions: { manageFiles: false } });
    expect((await rename(id, original.id, readOnly, { label: "X" })).status).toBe(403);
    const deleteOnly = staffCookie({ allClients: true, permissions: { manageFiles: false, deleteFiles: true } });
    expect((await rename(id, original.id, deleteOnly, { label: "X" })).status).toBe(403);
    const outsider = staffCookie({ allClients: false });
    expect((await rename(id, original.id, outsider, { label: "X" })).status).toBe(404);
    const allowed = staffCookie({ allClients: true });
    expect((await rename(id, original.id, allowed, { label: "X" })).status).toBe(200);
  });
});

describe("card photo protection", () => {
  const view = (id: string, cookie: string) => getClientRoute(makeRequest(`/api/clients/${id}`, { cookie }), { params: Promise.resolve({ id }) });
  const serve = (name: string, cookie: string) => getFile(makeRequest(`/api/files/${name}`, { cookie }), { params: Promise.resolve({ name }) });
  const remove = (id: string, attachmentId: string, cookie: string) =>
    deleteFile(makeRequest(`/api/clients/${id}/files?attachmentId=${attachmentId}`, { method: "DELETE", cookie }), { params: Promise.resolve({ id }) });

  it("hides the card photo from users without view credentials", async () => {
    const id = newClientId();
    const card = await seed(id, { kind: "tarjeta" }, "tarjeta.png");
    const other = await seed(id, { kind: "fachada" }, "frente.png");
    const blind = staffCookie({ allClients: true, permissions: { viewCredentials: false, deleteFiles: true } });
    expect((await serve(card.storedName, blind)).status).toBe(404);
    expect((await serve(other.storedName, blind)).status).toBe(200);
    const payload = (await (await view(id, blind)).json()) as { attachments: Stored[] };
    expect(payload.attachments.map((a) => a.kind)).toEqual(["fachada"]);
    expect(JSON.stringify(payload)).not.toContain(card.storedName);
    expect(listSummaries().find((c) => c.id === id)?.attachmentCount).toBe(2);
    const blindList = (await (await listClientsRoute(makeRequest("/api/clients", { cookie: blind }))).json()) as { id: string; attachmentCount: number }[];
    expect(blindList.find((c) => c.id === id)?.attachmentCount).toBe(1);
    const sightedList = (await (await listClientsRoute(makeRequest("/api/clients", { cookie: staffCookie({ allClients: true }) }))).json()) as {
      id: string;
      attachmentCount: number;
    }[];
    expect(sightedList.find((c) => c.id === id)?.attachmentCount).toBe(2);
  });

  it("serves the card photo to users with view credentials", async () => {
    const id = newClientId();
    const card = await seed(id, { kind: "tarjeta" }, "tarjeta.png");
    const sighted = staffCookie({ allClients: true });
    const res = await serve(card.storedName, sighted);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);
    const payload = (await (await view(id, sighted)).json()) as { attachments: Stored[] };
    expect(payload.attachments.map((a) => a.kind)).toEqual(["tarjeta"]);
  });

  it("rejects upload, rename and delete of a card photo without view credentials", async () => {
    const id = newClientId();
    const card = await seed(id, { kind: "tarjeta" }, "tarjeta.png");
    const blind = staffCookie({ allClients: true, permissions: { viewCredentials: false, deleteFiles: true } });
    const before = uploadCount();
    expect((await upload(id, blind, { kind: "tarjeta" })).status).toBe(403);
    expect(uploadCount()).toBe(before);
    expect((await rename(id, card.id, blind, { label: "X" })).status).toBe(403);
    expect((await remove(id, card.id, blind)).status).toBe(403);
    expect(getClient(id).attachments).toHaveLength(1);
    expect(getClient(id).attachments[0]?.label).toBeUndefined();
  });

  it("still lets that user handle the other kinds", async () => {
    const id = newClientId();
    const blind = staffCookie({ allClients: true, permissions: { viewCredentials: false, deleteFiles: true } });
    const res = await upload(id, blind, { kind: "fachada" });
    expect(res.status).toBe(201);
    const created = (await res.json()) as Stored;
    expect((await rename(id, created.id, blind, { label: "Frente" })).status).toBe(200);
    expect((await remove(id, created.id, blind)).status).toBe(200);
  });

  it("lets a user with view credentials upload, rename and delete a card photo", async () => {
    const id = newClientId();
    const sighted = staffCookie({ allClients: true, permissions: { deleteFiles: true } });
    const res = await upload(id, sighted, { kind: "tarjeta" });
    expect(res.status).toBe(201);
    const created = (await res.json()) as Stored;
    expect((await rename(id, created.id, sighted, { label: "Tarjeta 2026" })).status).toBe(200);
    expect((await remove(id, created.id, sighted)).status).toBe(200);
  });
});
