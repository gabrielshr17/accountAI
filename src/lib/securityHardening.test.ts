import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { POST as uploadFile } from "@/app/api/clients/[id]/files/route";
import { loginCookie, makeRequest, sampleClient } from "../../test/fixtures";
import { changePassword, clientIp, createUser, getSessionUser, resetAttempts, SESSION_COOKIE } from "./auth";
import { createClient } from "./clientService";
import { getUploadDir } from "./db";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000005ffffff0000000049454e44ae426082", "hex");

let counter = 0;

function ipOf(forwarded: string | null): string {
  return clientIp(makeRequest("/api/auth/login", { method: "POST", headers: forwarded === null ? {} : { "x-forwarded-for": forwarded } }));
}

describe("clientIp", () => {
  afterEach(() => {
    delete process.env.TRUSTED_PROXY_HOPS;
  });

  it("uses the entry added by the trusted proxy, never the one the client sent", () => {
    expect(ipOf("6.6.6.6, 203.0.113.7")).toBe("203.0.113.7");
    expect(ipOf("203.0.113.7")).toBe("203.0.113.7");
  });

  it("falls back to local without the header", () => {
    expect(ipOf(null)).toBe("local");
    expect(ipOf("")).toBe("local");
  });

  it("counts proxy hops from the end of the chain", () => {
    process.env.TRUSTED_PROXY_HOPS = "2";
    expect(ipOf("6.6.6.6, 203.0.113.7, 10.0.0.1")).toBe("203.0.113.7");
    expect(ipOf("10.0.0.1")).toBe("local");
  });

  it("ignores the header when no proxy is trusted", () => {
    process.env.TRUSTED_PROXY_HOPS = "0";
    expect(ipOf("203.0.113.7")).toBe("local");
  });

  it("treats an invalid hop count as one", () => {
    process.env.TRUSTED_PROXY_HOPS = "many";
    expect(ipOf("6.6.6.6, 203.0.113.7")).toBe("203.0.113.7");
  });
});

describe("changePassword lockout", () => {
  beforeEach(() => {
    resetAttempts();
  });

  function newUser(): { id: string } {
    counter += 1;
    return createUser(`hardening${counter}@test.do`, `Hardening ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false });
  }

  it("locks the account after five wrong current passwords, even with the right one", () => {
    const user = newUser();
    for (let i = 0; i < 5; i += 1) expect(() => changePassword(user.id, "wrong-password", "another-password-9")).toThrow(/actual es incorrecta/);
    expect(() => changePassword(user.id, "staff-password-12", "another-password-9")).toThrow(/Demasiados intentos/);
  });

  it("does not affect other users and resets after a success", () => {
    const first = newUser();
    const second = newUser();
    for (let i = 0; i < 5; i += 1) expect(() => changePassword(first.id, "wrong-password", "another-password-9")).toThrow();
    expect(() => changePassword(second.id, "staff-password-12", "another-password-9")).not.toThrow();
    const third = newUser();
    for (let i = 0; i < 4; i += 1) expect(() => changePassword(third.id, "wrong-password", "another-password-9")).toThrow();
    expect(() => changePassword(third.id, "staff-password-12", "another-password-9")).not.toThrow();
  });
});

describe("logout", () => {
  it("rejects a cross-site origin and keeps the session", async () => {
    const cookie = loginCookie();
    const token = cookie.slice(`${SESSION_COOKIE}=`.length);
    const res = await logoutRoute(makeRequest("/api/auth/logout", { method: "POST", cookie, origin: "https://evil.example" }));
    expect(res.status).toBe(403);
    expect(getSessionUser(token)).not.toBeNull();
  });

  it("closes the session for the same origin and when no origin is sent", async () => {
    const same = loginCookie();
    expect((await logoutRoute(makeRequest("/api/auth/logout", { method: "POST", cookie: same, origin: "http://localhost:3000" }))).status).toBe(200);
    expect(getSessionUser(same.slice(`${SESSION_COOKIE}=`.length))).toBeNull();
    const bare = loginCookie();
    expect((await logoutRoute(makeRequest("/api/auth/logout", { method: "POST", cookie: bare }))).status).toBe(200);
    expect(getSessionUser(bare.slice(`${SESSION_COOKIE}=`.length))).toBeNull();
  });
});

describe("attachment upload body cap", () => {
  function clientId(): string {
    counter += 1;
    return createClient(sampleClient({ rnc: `00900${String(counter).padStart(6, "0")}`, name: `Hardening Client ${counter}` })).id;
  }

  function form(size: number): FormData {
    const data = new FormData();
    data.append("file", new File([new Uint8Array(size).fill(1)], "doc.png", { type: "image/png" }));
    return data;
  }

  it("answers 413 from the declared length without reading the body", async () => {
    const id = clientId();
    const before = fs.readdirSync(getUploadDir()).length;
    const res = await uploadFile(makeRequest(`/api/clients/${id}/files`, { method: "POST", cookie: loginCookie(), form: form(10), headers: { "content-length": String(40 * 1024 * 1024) } }), {
      params: Promise.resolve({ id }),
    });
    expect(res.status).toBe(413);
    expect(fs.readdirSync(getUploadDir()).length).toBe(before);
  });

  it("stops reading a body that is larger than the cap when no length is declared", async () => {
    const id = clientId();
    const res = await uploadFile(makeRequest(`/api/clients/${id}/files`, { method: "POST", cookie: loginCookie(), form: form(27 * 1024 * 1024) }), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(413);
  });

  it("still accepts a normal upload", async () => {
    const id = clientId();
    const data = new FormData();
    data.append("file", new File([new Uint8Array(PNG)], "ok.png", { type: "image/png" }));
    const res = await uploadFile(makeRequest(`/api/clients/${id}/files`, { method: "POST", cookie: loginCookie(), form: data }), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(201);
  });
});
