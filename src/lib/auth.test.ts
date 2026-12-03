import { beforeEach, describe, expect, it } from "vitest";
import { authenticate, changePassword, createSession, createUser, destroySession, getSessionUser, resetAttempts } from "./auth";
import { getDb } from "./db";

describe("auth", () => {
  beforeEach(() => {
    resetAttempts();
  });

  it("seeds the admin from the environment and authenticates", () => {
    const user = authenticate("ADMIN@test.do", "Admin-Password-2026", "ip-1");
    expect(user.role).toBe("admin");
  });

  it("rejects wrong passwords and unknown users with the same error", () => {
    expect(() => authenticate("admin@test.do", "nope", "ip-2")).toThrow(/Credenciales inválidas/);
    expect(() => authenticate("ghost@test.do", "nope", "ip-2")).toThrow(/Credenciales inválidas/);
  });

  it("locks out after repeated failures even with the right password", () => {
    for (let i = 0; i < 5; i++) expect(() => authenticate("admin@test.do", "bad", "ip-3")).toThrow(/inválidas/);
    expect(() => authenticate("admin@test.do", "Admin-Password-2026", "ip-3")).toThrow(/Demasiados intentos/);
    expect(authenticate("admin@test.do", "Admin-Password-2026", "ip-4").email).toBe("admin@test.do");
  });

  it("creates, resolves and destroys sessions", () => {
    const user = authenticate("admin@test.do", "Admin-Password-2026", "ip-5");
    const { token, maxAgeSeconds } = createSession(user.id, false);
    expect(maxAgeSeconds).toBeUndefined();
    expect(getSessionUser(token)?.id).toBe(user.id);
    destroySession(token);
    expect(getSessionUser(token)).toBeNull();
  });

  it("stores only a hash of the session token", () => {
    const user = authenticate("admin@test.do", "Admin-Password-2026", "ip-6");
    const { token } = createSession(user.id, true);
    const rows = getDb().prepare("SELECT token_hash FROM sessions").all() as { token_hash: string }[];
    expect(rows.some((r) => r.token_hash === token)).toBe(false);
  });

  it("expires sessions", () => {
    const user = authenticate("admin@test.do", "Admin-Password-2026", "ip-7");
    const { token } = createSession(user.id, false);
    getDb().prepare("UPDATE sessions SET expires_at = 1").run();
    expect(getSessionUser(token)).toBeNull();
  });

  it("validates new users", () => {
    expect(() => createUser("bad", "N", "accountant", "long-enough-pass")).toThrow(/Correo/);
    expect(() => createUser("a@b.do", "N", "accountant", "short")).toThrow(/al menos/);
    expect(() => createUser("admin@test.do", "N", "accountant", "long-enough-pass")).toThrow(/Ya existe/);
    expect(createUser("new@test.do", "New User", "accountant", "long-enough-pass").role).toBe("accountant");
  });

  it("changes passwords and revokes sessions", () => {
    const user = createUser("pw@test.do", "Pw User", "accountant", "first-password-1");
    const { token } = createSession(user.id, false);
    expect(() => changePassword(user.id, "wrong", "second-password-2")).toThrow(/incorrecta/);
    changePassword(user.id, "first-password-1", "second-password-2");
    expect(getSessionUser(token)).toBeNull();
    expect(authenticate("pw@test.do", "second-password-2", "ip-8").id).toBe(user.id);
  });
});
