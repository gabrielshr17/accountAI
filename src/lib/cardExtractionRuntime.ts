import { chatProvider, extractionConfig, type ExtractionConfig, type FallbackTarget, type ProviderFn } from "./cardExtraction";
import { createRateLimiter, type RateLimiter } from "./rateLimit";

export const EXTRACT_LIMIT = 5;

export const EXTRACT_WINDOW_MS = 60 * 60 * 1000;

interface Runtime {
  provider?: ProviderFn;
  fallback?: FallbackTarget;
  limiter?: RateLimiter;
  inFlight: Set<string>;
}

const globalRef = globalThis as unknown as { accountaiCardExtraction?: Runtime };

function runtime(): Runtime {
  globalRef.accountaiCardExtraction ??= { inFlight: new Set() };
  return globalRef.accountaiCardExtraction;
}

export function currentConfig(): ExtractionConfig {
  return extractionConfig(process.env);
}

export function cardProvider(config: ExtractionConfig): ProviderFn {
  return runtime().provider ?? chatProvider({ baseUrl: config.baseUrl, apiKey: config.apiKey });
}

export function cardFallback(config: ExtractionConfig): FallbackTarget | null {
  const state = runtime();
  if (state.provider) return state.fallback ?? null;
  if (!config.fallback) return null;
  return { provider: chatProvider({ baseUrl: config.fallback.baseUrl, apiKey: config.fallback.apiKey }), model: config.fallback.model };
}

export function extractLimiter(): RateLimiter {
  const state = runtime();
  state.limiter ??= createRateLimiter({ limit: EXTRACT_LIMIT, windowMs: EXTRACT_WINDOW_MS });
  return state.limiter;
}

export function acquireRead(clientId: string): boolean {
  const { inFlight } = runtime();
  if (inFlight.has(clientId)) return false;
  inFlight.add(clientId);
  return true;
}

export function releaseRead(clientId: string): void {
  runtime().inFlight.delete(clientId);
}

export function replaceCardRuntime(next: { provider?: ProviderFn; fallback?: FallbackTarget; limiter?: RateLimiter } | undefined): void {
  globalRef.accountaiCardExtraction = next ? { provider: next.provider, fallback: next.fallback, limiter: next.limiter, inFlight: new Set() } : undefined;
}
