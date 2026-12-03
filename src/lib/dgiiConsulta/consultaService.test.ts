import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSULTA_CACHE_MAX_ENTRIES, CONSULTA_DEFINITIVE_TTL_MS, CONSULTA_UNAVAILABLE_TTL_MS } from "./consultaConfig";
import { createConsultaService, getConsultaService, replaceConsultaService } from "./consultaService";
import type { ConsultaResult } from "./parseConsultaHtml";

type Client = (id: string) => Promise<ConsultaResult>;

function stubClient(results: ConsultaResult[]): { client: Client; spy: ReturnType<typeof vi.fn> } {
  const queue = [...results];
  const spy = vi.fn(async (): Promise<ConsultaResult> => queue.shift() ?? { state: "unavailable" });
  return { client: spy as unknown as Client, spy };
}

const FOUND: ConsultaResult = { state: "found", localAdmin: "ADM LOCAL GGC" };

describe("consultaService", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    replaceConsultaService(undefined);
  });

  it("serves a repeated lookup from the cache within 24 hours", async () => {
    const { client, spy } = stubClient([FOUND, { state: "not_found" }]);
    const service = createConsultaService({ client });
    expect(await service.lookup("101010632")).toEqual(FOUND);
    vi.advanceTimersByTime(CONSULTA_DEFINITIVE_TTL_MS - 1);
    expect(await service.lookup("101010632")).toEqual(FOUND);
    expect(spy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    expect(await service.lookup("101010632")).toEqual({ state: "not_found" });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("caches not_found and no_local_admin for 24 hours", async () => {
    const { client, spy } = stubClient([{ state: "not_found" }, { state: "no_local_admin" }]);
    const service = createConsultaService({ client });
    await service.lookup("111111111");
    await service.lookup("222222222");
    vi.advanceTimersByTime(CONSULTA_DEFINITIVE_TTL_MS - 1);
    await service.lookup("111111111");
    await service.lookup("222222222");
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("caches unavailable for only 60 seconds", async () => {
    const { client, spy } = stubClient([{ state: "unavailable" }, FOUND]);
    const service = createConsultaService({ client });
    expect(await service.lookup("101010632")).toEqual({ state: "unavailable" });
    vi.advanceTimersByTime(CONSULTA_UNAVAILABLE_TTL_MS - 1);
    expect(await service.lookup("101010632")).toEqual({ state: "unavailable" });
    expect(spy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    expect(await service.lookup("101010632")).toEqual(FOUND);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("shares one scrape between concurrent lookups of the same id", async () => {
    let release: (value: ConsultaResult) => void = () => undefined;
    const spy = vi.fn(
      () =>
        new Promise<ConsultaResult>((resolve) => {
          release = resolve;
        }),
    );
    const service = createConsultaService({ client: spy as unknown as Client });
    const first = service.lookup("101010632");
    const second = service.lookup("101010632");
    release(FOUND);
    expect(await first).toEqual(FOUND);
    expect(await second).toEqual(FOUND);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("refresh re-scrapes a cached unavailable", async () => {
    const { client, spy } = stubClient([{ state: "unavailable" }, FOUND]);
    const service = createConsultaService({ client });
    expect(await service.lookup("101010632")).toEqual({ state: "unavailable" });
    vi.advanceTimersByTime(CONSULTA_UNAVAILABLE_TTL_MS - 1);
    expect(await service.lookup("101010632", { refresh: true })).toEqual(FOUND);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("refresh never bypasses a definitive entry", async () => {
    const { client, spy } = stubClient([FOUND, { state: "not_found" }]);
    const service = createConsultaService({ client });
    expect(await service.lookup("101010632")).toEqual(FOUND);
    vi.advanceTimersByTime(CONSULTA_DEFINITIVE_TTL_MS - 1);
    expect(await service.lookup("101010632", { refresh: true })).toEqual(FOUND);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("a refresh joins an in-flight scrape", async () => {
    let release: (value: ConsultaResult) => void = () => undefined;
    const spy = vi.fn(
      () =>
        new Promise<ConsultaResult>((resolve) => {
          release = resolve;
        }),
    );
    const service = createConsultaService({ client: spy as unknown as Client });
    const first = service.lookup("101010632");
    const second = service.lookup("101010632", { refresh: true });
    release(FOUND);
    expect(await first).toEqual(FOUND);
    expect(await second).toEqual(FOUND);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("scrapes different ids separately", async () => {
    const { client, spy } = stubClient([FOUND, { state: "not_found" }]);
    const service = createConsultaService({ client });
    await Promise.all([service.lookup("101010632"), service.lookup("131098193")]);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("bounds the cache to 500 entries evicting the oldest", async () => {
    const spy = vi.fn(async (): Promise<ConsultaResult> => FOUND);
    const service = createConsultaService({ client: spy as unknown as Client });
    for (let i = 0; i < CONSULTA_CACHE_MAX_ENTRIES + 1; i += 1) {
      await service.lookup(String(100000000 + i));
    }
    expect(service.size()).toBe(CONSULTA_CACHE_MAX_ENTRIES);
    spy.mockClear();
    await service.lookup(String(100000000 + CONSULTA_CACHE_MAX_ENTRIES));
    expect(spy).not.toHaveBeenCalled();
    await service.lookup("100000000");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("returns unavailable and never throws when the client throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const client: Client = async () => {
      throw new Error("boom");
    };
    const service = createConsultaService({ client });
    expect(await service.lookup("101010632")).toEqual({ state: "unavailable" });
    errorSpy.mockRestore();
  });

  it("uses an injected clock", async () => {
    let now = 1000;
    const { client, spy } = stubClient([FOUND, FOUND]);
    const service = createConsultaService({ client, now: () => now });
    await service.lookup("101010632");
    now += CONSULTA_DEFINITIVE_TTL_MS + 1;
    await service.lookup("101010632");
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("exposes a replaceable singleton", async () => {
    const { client } = stubClient([FOUND]);
    const custom = createConsultaService({ client });
    replaceConsultaService(custom);
    expect(getConsultaService()).toBe(custom);
    replaceConsultaService(undefined);
    expect(getConsultaService()).not.toBe(custom);
    expect(getConsultaService()).toBe(getConsultaService());
  });
});
