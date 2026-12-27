import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractionConfig, type ExtractionConfig, type FallbackTarget, type ProviderFn } from "./cardExtraction";
import { EXTRACT_LIMIT, EXTRACT_WINDOW_MS, acquireRead, cardFallback, cardProvider, currentConfig, extractLimiter, releaseRead, replaceCardRuntime } from "./cardExtractionRuntime";
import { createRateLimiter } from "./rateLimit";

const CONFIG: ExtractionConfig = { enabled: true, model: "m1", apiKey: "primary-key", baseUrl: "https://api.example.com", fallback: null };

const FALLBACK_CONFIG: ExtractionConfig = {
  ...CONFIG,
  fallback: { apiKey: "fallback-key", baseUrl: "https://fallback.example.com", model: "m-fallback" },
};

function provider(): ProviderFn {
  return async () => "{}";
}

function fallbackTarget(): FallbackTarget {
  return { provider: provider(), model: "m-injected" };
}

beforeEach(() => {
  replaceCardRuntime(undefined);
});

afterEach(() => {
  replaceCardRuntime(undefined);
  vi.unstubAllEnvs();
});

describe("acquireRead and releaseRead", () => {
  it("grants one read per client and blocks a second until release", () => {
    expect(acquireRead("c1")).toBe(true);
    expect(acquireRead("c1")).toBe(false);
    releaseRead("c1");
    expect(acquireRead("c1")).toBe(true);
  });

  it("keeps different clients independent", () => {
    expect(acquireRead("c1")).toBe(true);
    expect(acquireRead("c2")).toBe(true);
    expect(acquireRead("c2")).toBe(false);
  });

  it("releasing an unknown client is a no-op", () => {
    expect(() => releaseRead("nobody")).not.toThrow();
    expect(acquireRead("nobody")).toBe(true);
  });

  it("replaceCardRuntime resets in-flight reads", () => {
    expect(acquireRead("c1")).toBe(true);
    replaceCardRuntime(undefined);
    expect(acquireRead("c1")).toBe(true);
    replaceCardRuntime({});
    expect(acquireRead("c1")).toBe(true);
  });
});

describe("extractLimiter", () => {
  it("returns the same limiter instance until replaced", () => {
    expect(extractLimiter()).toBe(extractLimiter());
  });

  it("blocks after EXTRACT_LIMIT checks within the window", () => {
    const limiter = extractLimiter();
    for (let i = 0; i < EXTRACT_LIMIT; i += 1) expect(limiter.check("u1")).toEqual({ allowed: true });
    expect(limiter.check("u1").allowed).toBe(false);
    expect(limiter.check("u2").allowed).toBe(true);
  });

  it("uses an injected limiter and creates a fresh one after reset", () => {
    const injected = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0 });
    replaceCardRuntime({ limiter: injected });
    expect(extractLimiter()).toBe(injected);
    replaceCardRuntime(undefined);
    expect(extractLimiter()).not.toBe(injected);
    expect(EXTRACT_WINDOW_MS).toBe(60 * 60 * 1000);
  });
});

describe("cardProvider", () => {
  it("returns the injected provider when one is set", () => {
    const injected = provider();
    replaceCardRuntime({ provider: injected });
    expect(cardProvider(CONFIG)).toBe(injected);
  });

  it("builds a chat provider from the config when none is injected", () => {
    expect(typeof cardProvider(CONFIG)).toBe("function");
  });
});

describe("cardFallback", () => {
  it("returns the injected fallback when a provider is injected, ignoring config", () => {
    const injected = fallbackTarget();
    replaceCardRuntime({ provider: provider(), fallback: injected });
    expect(cardFallback(FALLBACK_CONFIG)).toBe(injected);
  });

  it("returns null when a provider is injected but no fallback is injected", () => {
    replaceCardRuntime({ provider: provider() });
    expect(cardFallback(FALLBACK_CONFIG)).toBeNull();
  });

  it("returns null when no provider is injected and the config has no fallback", () => {
    expect(cardFallback(CONFIG)).toBeNull();
  });

  it("builds a fallback from the config when no provider is injected", () => {
    const fallback = cardFallback(FALLBACK_CONFIG);
    expect(fallback).not.toBeNull();
    expect(fallback?.model).toBe("m-fallback");
    expect(typeof fallback?.provider).toBe("function");
  });
});

describe("currentConfig", () => {
  it("reads extraction settings from process.env", () => {
    vi.stubEnv("CARD_EXTRACTION_API_KEY", "env-key");
    vi.stubEnv("CARD_EXTRACTION_MODEL", "env-model");
    vi.stubEnv("CARD_EXTRACTION_ENABLED", "true");
    vi.stubEnv("CARD_EXTRACTION_BASE_URL", "https://env.example.com/");
    expect(currentConfig()).toEqual(expect.objectContaining({ enabled: true, apiKey: "env-key", model: "env-model", baseUrl: "https://env.example.com" }));
  });

  it("stays disabled without an api key even when enabled is true", () => {
    vi.stubEnv("CARD_EXTRACTION_ENABLED", "true");
    vi.stubEnv("CARD_EXTRACTION_API_KEY", "");
    vi.stubEnv("GROQ_API_KEY", "");
    expect(currentConfig().enabled).toBe(false);
  });
});
