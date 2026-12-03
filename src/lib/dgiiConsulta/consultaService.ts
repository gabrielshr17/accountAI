import { consultaClient } from "./consultaClient";
import { CONSULTA_CACHE_MAX_ENTRIES, CONSULTA_DEFINITIVE_TTL_MS, CONSULTA_UNAVAILABLE_TTL_MS } from "./consultaConfig";
import type { ConsultaResult } from "./parseConsultaHtml";

export type ConsultaService = {
  lookup(id: string, options?: { refresh?: boolean }): Promise<ConsultaResult>;
  size(): number;
};

type ConsultaServiceOptions = {
  client?: (id: string) => Promise<ConsultaResult>;
  now?: () => number;
};

type CacheEntry = { result: ConsultaResult; expiresAt: number };

export function createConsultaService(options: ConsultaServiceOptions = {}): ConsultaService {
  const client = options.client ?? ((id: string) => consultaClient(id));
  const now = options.now ?? Date.now;
  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<ConsultaResult>>();

  function store(id: string, result: ConsultaResult): void {
    const ttl = result.state === "unavailable" ? CONSULTA_UNAVAILABLE_TTL_MS : CONSULTA_DEFINITIVE_TTL_MS;
    cache.delete(id);
    cache.set(id, { result, expiresAt: now() + ttl });
    while (cache.size > CONSULTA_CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next();
      if (oldest.done) break;
      cache.delete(oldest.value);
    }
  }

  async function scrape(id: string): Promise<ConsultaResult> {
    try {
      return await client(id);
    } catch (error) {
      console.error("dgiiConsulta: client failed", error instanceof Error ? error.message : error);
      return { state: "unavailable" };
    }
  }

  function lookup(id: string, options?: { refresh?: boolean }): Promise<ConsultaResult> {
    const cached = cache.get(id);
    if (cached) {
      const bypass = options?.refresh === true && cached.result.state === "unavailable";
      if (cached.expiresAt > now() && !bypass) return Promise.resolve(cached.result);
      cache.delete(id);
    }
    const pending = inFlight.get(id);
    if (pending) return pending;
    const started = scrape(id)
      .then((result) => {
        store(id, result);
        return result;
      })
      .finally(() => {
        inFlight.delete(id);
      });
    inFlight.set(id, started);
    return started;
  }

  return { lookup, size: () => cache.size };
}

const globalRef = globalThis as unknown as { accountaiConsultaService?: ConsultaService };

export function getConsultaService(): ConsultaService {
  globalRef.accountaiConsultaService ??= createConsultaService();
  return globalRef.accountaiConsultaService;
}

export function replaceConsultaService(next: ConsultaService | undefined): void {
  globalRef.accountaiConsultaService = next;
}
