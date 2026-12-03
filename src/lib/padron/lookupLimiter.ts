import { createRateLimiter, type RateLimiter } from "../rateLimit";
import { LOOKUP_LIMIT, LOOKUP_WINDOW_MS } from "./padronConfig";

const globalRef = globalThis as unknown as { accountaiRncLimiter?: RateLimiter };

export function lookupLimiter(): RateLimiter {
  globalRef.accountaiRncLimiter ??= createRateLimiter({ limit: LOOKUP_LIMIT, windowMs: LOOKUP_WINDOW_MS });
  return globalRef.accountaiRncLimiter;
}

export function replaceLookupLimiter(next: RateLimiter | undefined): void {
  globalRef.accountaiRncLimiter = next;
}
