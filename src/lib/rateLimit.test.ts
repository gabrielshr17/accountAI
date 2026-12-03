import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rateLimit";

describe("createRateLimiter", () => {
  it("allows the limit and blocks the next call with a retry time", () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => now });
    for (let i = 0; i < 3; i += 1) expect(limiter.check("a")).toEqual({ allowed: true });
    now = 10_000;
    expect(limiter.check("a")).toEqual({ allowed: false, retryAfterSeconds: 50 });
  });

  it("keeps a separate budget per key", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0 });
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);
    expect(limiter.check("b").allowed).toBe(true);
  });

  it("works again once the oldest call leaves the rolling window", () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => now });
    limiter.check("a");
    now = 30_000;
    limiter.check("a");
    now = 59_999;
    expect(limiter.check("a").allowed).toBe(false);
    now = 60_000;
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);
  });

  it("does not count blocked calls against the window", () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => now });
    limiter.check("a");
    now = 500;
    limiter.check("a");
    limiter.check("a");
    now = 1000;
    expect(limiter.check("a").allowed).toBe(true);
  });
});
