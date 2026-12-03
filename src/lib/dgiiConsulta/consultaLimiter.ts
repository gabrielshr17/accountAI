import { createRateLimiter, type RateLimiter } from "../rateLimit";
import { CONSULTA_LIMIT, CONSULTA_WINDOW_MS } from "./consultaConfig";

const globalRef = globalThis as unknown as { accountaiConsultaLimiter?: RateLimiter };

export function consultaLimiter(): RateLimiter {
  globalRef.accountaiConsultaLimiter ??= createRateLimiter({ limit: CONSULTA_LIMIT, windowMs: CONSULTA_WINDOW_MS });
  return globalRef.accountaiConsultaLimiter;
}

export function replaceConsultaLimiter(next: RateLimiter | undefined): void {
  globalRef.accountaiConsultaLimiter = next;
}
