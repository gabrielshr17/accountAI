import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRateLimiter } from "../rateLimit";
import { CONSULTA_LIMIT, CONSULTA_WINDOW_MS } from "./consultaConfig";
import { consultaLimiter, replaceConsultaLimiter } from "./consultaLimiter";

beforeEach(() => {
  replaceConsultaLimiter(undefined);
});

afterEach(() => {
  replaceConsultaLimiter(undefined);
});

describe("consultaLimiter", () => {
  it("returns a single shared instance", () => {
    expect(consultaLimiter()).toBe(consultaLimiter());
  });

  it("enforces CONSULTA_LIMIT per key", () => {
    expect(CONSULTA_LIMIT).toBe(30);
    expect(CONSULTA_WINDOW_MS).toBe(60_000);
    const limiter = consultaLimiter();
    for (let i = 0; i < CONSULTA_LIMIT; i += 1) expect(limiter.check("rnc-1").allowed).toBe(true);
    expect(limiter.check("rnc-1").allowed).toBe(false);
    expect(limiter.check("rnc-2").allowed).toBe(true);
  });

  it("uses an injected limiter and recreates a fresh one after reset", () => {
    const injected = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0 });
    replaceConsultaLimiter(injected);
    expect(consultaLimiter()).toBe(injected);
    replaceConsultaLimiter(undefined);
    expect(consultaLimiter()).not.toBe(injected);
  });
});
