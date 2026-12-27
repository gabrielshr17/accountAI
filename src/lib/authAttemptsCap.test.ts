import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./crypto", async (importOriginal) => {
  const original = await importOriginal<typeof import("./crypto")>();
  return { ...original, verifyPassword: () => false };
});

import { authenticate, resetAttempts } from "./auth";

describe("failed attempt tracking", () => {
  beforeEach(() => {
    resetAttempts();
  });

  it("evicts the oldest entries once the table is full instead of growing without limit", () => {
    for (let i = 0; i < 5; i += 1) expect(() => authenticate("victim@test.do", "bad", "ip-first")).toThrow(/inválidas/);
    expect(() => authenticate("victim@test.do", "bad", "ip-first")).toThrow(/Demasiados intentos/);
    for (let i = 0; i < 10100; i += 1) expect(() => authenticate(`user${i}@test.do`, "bad", `ip-${i}`)).toThrow(/inválidas/);
    expect(() => authenticate("victim@test.do", "bad", "ip-first")).toThrow(/inválidas/);
  });

  it("keeps locking out an active attacker while the table is full", () => {
    for (let i = 0; i < 10100; i += 1) expect(() => authenticate(`user${i}@test.do`, "bad", `ip-${i}`)).toThrow(/inválidas/);
    for (let i = 0; i < 5; i += 1) expect(() => authenticate("target@test.do", "bad", "ip-attacker")).toThrow(/inválidas/);
    expect(() => authenticate("target@test.do", "bad", "ip-attacker")).toThrow(/Demasiados intentos/);
  });
});
