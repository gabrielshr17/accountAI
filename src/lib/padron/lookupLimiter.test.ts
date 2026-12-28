import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRateLimiter } from "../rateLimit";
import { lookupLimiter, replaceLookupLimiter } from "./lookupLimiter";
import { LOOKUP_LIMIT, LOOKUP_WINDOW_MS } from "./padronConfig";

beforeEach(() => {
  replaceLookupLimiter(undefined);
});

afterEach(() => {
  replaceLookupLimiter(undefined);
});

describe("lookupLimiter", () => {
  it("returns a single shared instance", () => {
    expect(lookupLimiter()).toBe(lookupLimiter());
  });

  it("enforces LOOKUP_LIMIT per key", () => {
    expect(LOOKUP_LIMIT).toBe(30);
    expect(LOOKUP_WINDOW_MS).toBe(60_000);
    const limiter = lookupLimiter();
    for (let i = 0; i < LOOKUP_LIMIT; i += 1) expect(limiter.check("user-1").allowed).toBe(true);
    expect(limiter.check("user-1").allowed).toBe(false);
    expect(limiter.check("user-2").allowed).toBe(true);
  });

  it("uses an injected limiter and recreates a fresh one after reset", () => {
    const injected = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0 });
    replaceLookupLimiter(injected);
    expect(lookupLimiter()).toBe(injected);
    replaceLookupLimiter(undefined);
    expect(lookupLimiter()).not.toBe(injected);
  });
});
