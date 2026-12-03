import { afterEach, describe, expect, it, vi } from "vitest";
import { EXTRACT_TIMEOUT_MS, ExtractionError, chatProvider, extractionConfig, DEFAULT_BASE_URL, parseModelReply, readCard, readCardWithFallback, type ProviderFn } from "./cardExtraction";

function codes(count = 40, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (let i = 1; i <= count; i += 1) out[String(i)] = String(10000 + i * 7);
  return { ...out, ...overrides };
}

function reply(serial: string | null, c: Record<string, unknown>): string {
  return JSON.stringify({ serial, codes: c });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("extractionConfig", () => {
  it("is on only with the flag set to exactly true and a key", () => {
    expect(extractionConfig({ CARD_EXTRACTION_ENABLED: "true", GROQ_API_KEY: "k" }).enabled).toBe(true);
    for (const flag of [undefined, "", "false", "TRUE", "1", "yes", " true"]) expect(extractionConfig({ CARD_EXTRACTION_ENABLED: flag, GROQ_API_KEY: "k" }).enabled).toBe(false);
    expect(extractionConfig({ CARD_EXTRACTION_ENABLED: "true" }).enabled).toBe(false);
    expect(extractionConfig({ CARD_EXTRACTION_ENABLED: "true", GROQ_API_KEY: "" }).enabled).toBe(false);
    expect(extractionConfig({ CARD_EXTRACTION_ENABLED: "true", GROQ_API_KEY: "   " }).enabled).toBe(false);
  });

  it("accepts the generic key and falls back to GROQ_API_KEY", () => {
    expect(extractionConfig({ CARD_EXTRACTION_ENABLED: "true", CARD_EXTRACTION_API_KEY: "generic" })).toMatchObject({ enabled: true, apiKey: "generic" });
    expect(extractionConfig({ CARD_EXTRACTION_ENABLED: "true", GROQ_API_KEY: "legacy" })).toMatchObject({ enabled: true, apiKey: "legacy" });
    expect(extractionConfig({ CARD_EXTRACTION_ENABLED: "true", CARD_EXTRACTION_API_KEY: "generic", GROQ_API_KEY: "legacy" }).apiKey).toBe("generic");
  });

  it("defaults the base url and accepts only an https url or a local http one", () => {
    expect(extractionConfig({}).baseUrl).toBe(DEFAULT_BASE_URL);
    const on = { CARD_EXTRACTION_ENABLED: "true", CARD_EXTRACTION_API_KEY: "k" };
    expect(extractionConfig({ ...on, CARD_EXTRACTION_BASE_URL: "https://integrate.api.nvidia.com/v1/" })).toMatchObject({ enabled: true, baseUrl: "https://integrate.api.nvidia.com/v1" });
    expect(extractionConfig({ ...on, CARD_EXTRACTION_BASE_URL: "http://localhost:11434/v1" }).enabled).toBe(true);
    for (const bad of ["http://api.example.com/v1", "ftp://x/v1", "not a url", "https://user:pw@x.com/v1"]) {
      expect(extractionConfig({ ...on, CARD_EXTRACTION_BASE_URL: bad }).enabled).toBe(false);
    }
  });

  it("has no fallback unless key, https url and model are all set", () => {
    expect(extractionConfig({}).fallback).toBeNull();
    const full = { CARD_EXTRACTION_FALLBACK_API_KEY: "fb", CARD_EXTRACTION_FALLBACK_BASE_URL: "https://openrouter.ai/api/v1/", CARD_EXTRACTION_FALLBACK_MODEL: "google/gemini-2.5-flash" };
    expect(extractionConfig(full).fallback).toEqual({ apiKey: "fb", baseUrl: "https://openrouter.ai/api/v1", model: "google/gemini-2.5-flash" });
    for (const missing of Object.keys(full)) {
      const partial: Record<string, string> = { ...full };
      delete partial[missing];
      expect(extractionConfig(partial).fallback).toBeNull();
    }
    expect(extractionConfig({ ...full, CARD_EXTRACTION_FALLBACK_BASE_URL: "http://openrouter.ai/api/v1" }).fallback).toBeNull();
  });

  it("does not let a fallback alone enable the reader", () => {
    const full = { CARD_EXTRACTION_ENABLED: "true", CARD_EXTRACTION_FALLBACK_API_KEY: "fb", CARD_EXTRACTION_FALLBACK_BASE_URL: "https://openrouter.ai/api/v1", CARD_EXTRACTION_FALLBACK_MODEL: "m" };
    expect(extractionConfig(full).enabled).toBe(false);
  });

  it("defaults the model and lets the environment change it", () => {
    expect(extractionConfig({}).model).toBe("qwen/qwen3.8-27b");
    expect(extractionConfig({ CARD_EXTRACTION_MODEL: "otro/modelo" }).model).toBe("otro/modelo");
  });
});

describe("parseModelReply", () => {
  it("reads a clean reply and flags the serial for review", () => {
    const draft = parseModelReply(reply("0000001191458", codes()));
    expect(draft).not.toBeNull();
    expect(draft?.serial).toBe("0000001191458");
    expect(Object.keys(draft?.codes ?? {})).toHaveLength(40);
    expect(draft?.flags).toEqual({});
    expect(draft?.serialFlags).toEqual(["verify"]);
  });

  it("flags a serial that is not 13 characters, like the measured miss", () => {
    expect(parseModelReply(reply("000001191458", codes()))?.serialFlags).toEqual(["verify", "length"]);
  });

  it("ignores prose and code fences around the object", () => {
    const text = `Aquí está:\n\`\`\`json\n${reply("0000001191458", codes())}\n\`\`\`\nSi necesita algo más, avíseme.`;
    expect(parseModelReply(text)?.serial).toBe("0000001191458");
  });

  it("skips a stray brace object before the real one", () => {
    expect(parseModelReply(`nota {sin comillas} ${reply("0000001191458", codes())}`)?.serial).toBe("0000001191458");
  });

  it("keeps braces inside strings from confusing the scan", () => {
    const text = `{"serial":"0000001191458","note":"a } b { c","codes":${JSON.stringify(codes())}}`;
    expect(parseModelReply(text)?.serial).toBe("0000001191458");
  });

  it("flags codes that are not five characters, unreadable, missing and repeated", () => {
    const draft = parseModelReply(reply("0000001191458", codes(40, { "3": "3682", "4": "08?40", "5": "10007" })));
    expect(draft?.flags["3"]).toEqual(["length"]);
    expect(draft?.flags["4"]).toEqual(["unreadable"]);
    expect(draft?.flags["5"]).toEqual(["duplicate"]);
    expect(draft?.flags["1"]).toEqual(["duplicate"]);
  });

  it("flags absent and blank codes as missing and keeps going with fewer than 40", () => {
    const partial = codes(38);
    const draft = parseModelReply(reply("0000001191458", { ...partial, "7": "" }));
    expect(draft?.flags["39"]).toEqual(["missing"]);
    expect(draft?.flags["40"]).toEqual(["missing"]);
    expect(draft?.flags["7"]).toEqual(["missing"]);
    expect(draft?.codes["7"]).toBeUndefined();
    expect(Object.keys(draft?.codes ?? {})).toHaveLength(37);
  });

  it("keeps only the keys 1 to 40", () => {
    const draft = parseModelReply(reply("0000001191458", { ...codes(), "0": "11111", "41": "22222", abc: "33333" }));
    expect(Object.keys(draft?.codes ?? {}).sort((a, b) => Number(a) - Number(b))).toEqual(Array.from({ length: 40 }, (_, i) => String(i + 1)));
  });

  it("blanks values that are not digits or question marks and flags them", () => {
    const draft = parseModelReply(reply("0000001191458", codes(40, { "2": "12a45", "3": 12345, "4": "123456789", "6": null })));
    for (const key of ["2", "3", "4", "6"]) {
      expect(draft?.codes[key]).toBeUndefined();
      expect(draft?.flags[key]).toEqual(["missing"]);
    }
  });

  it("joins a serial printed in groups and keeps it flagged for review", () => {
    const draft = parseModelReply(reply("000 0001114975", codes()));
    expect(draft?.serial).toBe("0000001114975");
    expect(draft?.serialFlags).toEqual(["verify"]);
    expect(parseModelReply(reply("000-000 1114975", codes()))?.serial).toBe("0000001114975");
  });

  it("allows a slow vision model up to 60 seconds", () => {
    expect(EXTRACT_TIMEOUT_MS).toBe(60_000);
  });

  it("drops a serial that is not digits or question marks of a plausible length", () => {
    for (const serial of ["12345", "1".repeat(21), "ABC1191458", "", null]) expect(parseModelReply(reply(serial, codes()))?.serial).toBeNull();
    expect(parseModelReply(reply("00000?1191458", codes()))?.serial).toBe("00000?1191458");
  });

  it("returns null for anything that is not a usable reply", () => {
    for (const text of [
      "",
      "no hay objeto aquí",
      "{ roto",
      "[]",
      '{"serial":"1"}',
      '{"codes":[]}',
      '{"codes":"x"}',
      reply("0000001191458", {}),
      reply("0000001191458", { "41": "12345" }),
    ]) {
      expect(parseModelReply(text)).toBeNull();
    }
  });
});

describe("readCard", () => {
  it("sends the image as a data url with the configured model and returns the draft", async () => {
    const provider: ProviderFn = vi.fn(async () => reply("0000001191458", codes()));
    const draft = await readCard({ provider, model: "m/x", image: Buffer.from([1, 2, 3]), mime: "image/png" });
    expect(draft.serial).toBe("0000001191458");
    const call = vi.mocked(provider).mock.calls[0]?.[0];
    expect(call?.model).toBe("m/x");
    expect(call?.imageDataUrl).toBe(`data:image/png;base64,${Buffer.from([1, 2, 3]).toString("base64")}`);
    expect(call?.signal).toBeInstanceOf(AbortSignal);
  });

  it("maps an unusable reply to invalid_output", async () => {
    const provider: ProviderFn = async () => "lo siento, no puedo leer la imagen";
    await expect(readCard({ provider, model: "m", image: Buffer.from([1]), mime: "image/png" })).rejects.toMatchObject({ reason: "invalid_output" });
  });

  it("passes provider failures through with their reason", async () => {
    const provider: ProviderFn = async () => {
      throw new ExtractionError("rate_limited_by_provider");
    };
    await expect(readCard({ provider, model: "m", image: Buffer.from([1]), mime: "image/png" })).rejects.toMatchObject({ reason: "rate_limited_by_provider" });
  });

  it("turns an unexpected error into provider_error and an abort into timeout", async () => {
    const boom: ProviderFn = async () => {
      throw new Error("socket hang up with secret content");
    };
    await expect(readCard({ provider: boom, model: "m", image: Buffer.from([1]), mime: "image/png" })).rejects.toMatchObject({ reason: "provider_error" });
    const slow: ProviderFn = async () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    };
    await expect(readCard({ provider: slow, model: "m", image: Buffer.from([1]), mime: "image/png" })).rejects.toMatchObject({ reason: "timeout" });
    const aborted: ProviderFn = async () => {
      throw new DOMException("aborted", "AbortError");
    };
    await expect(readCard({ provider: aborted, model: "m", image: Buffer.from([1]), mime: "image/png" })).rejects.toMatchObject({ reason: "timeout" });
  });

  it("gives up after the timeout", async () => {
    const hang: ProviderFn = ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    await expect(readCard({ provider: hang, model: "m", image: Buffer.from([1]), mime: "image/png", timeoutMs: 20 })).rejects.toMatchObject({ reason: "timeout" });
  });
});

const BASE_URL = "https://llm.example.test/v1";

describe("chatProvider", () => {
  const input = { model: "qwen/qwen3.8-27b", imageDataUrl: "data:image/png;base64,AAAA", signal: new AbortController().signal };

  function fake(status: number, body: unknown) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    }) as typeof fetch;
    return { fetchImpl, calls };
  }

  it("posts the documented chat completion with the image and returns the text", async () => {
    const { fetchImpl, calls } = fake(200, { choices: [{ message: { content: "hola" } }] });
    expect(await chatProvider({ baseUrl: BASE_URL, apiKey: "secret-key", fetchImpl })(input)).toBe("hola");
    expect(calls[0]?.url).toBe("https://llm.example.test/v1/chat/completions");
    expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe("Bearer secret-key");
    expect(calls[0]?.init.cache).toBe("no-store");
    const sent = JSON.parse(String(calls[0]?.init.body)) as { model: string; temperature: number; messages: { content: { type: string; image_url?: { url: string } }[] }[] };
    expect(sent.model).toBe("qwen/qwen3.8-27b");
    expect(sent.temperature).toBe(0);
    expect(sent.messages[0]?.content.find((part) => part.type === "image_url")?.image_url?.url).toBe("data:image/png;base64,AAAA");
  });

  it("maps provider statuses to failure reasons", async () => {
    const expected: [number, string][] = [
      [429, "rate_limited_by_provider"],
      [400, "image_unsupported"],
      [404, "image_unsupported"],
      [401, "provider_error"],
      [403, "provider_error"],
      [500, "provider_error"],
      [503, "provider_error"],
    ];
    for (const [status, reason] of expected) {
      const { fetchImpl } = fake(status, { error: { message: "datos de la tarjeta 08940" } });
      await expect(chatProvider({ baseUrl: BASE_URL, apiKey: "k", fetchImpl })(input)).rejects.toMatchObject({ reason });
    }
  });

  it("keeps the provider HTTP status on the error without echoing the body", async () => {
    for (const status of [400, 404, 500]) {
      const { fetchImpl } = fake(status, { error: { message: "datos de la tarjeta 08940" } });
      const error = (await chatProvider({ baseUrl: BASE_URL, apiKey: "k", fetchImpl })(input).catch((e: unknown) => e)) as ExtractionError;
      expect(error.status).toBe(status);
      expect(error.message).not.toContain("08940");
    }
  });

  it("rejects an empty or malformed body as invalid output", async () => {
    for (const body of [{ choices: [] }, { choices: [{ message: {} }] }, { choices: [{ message: { content: 42 } }] }, "not json"]) {
      const { fetchImpl } = fake(200, body);
      await expect(chatProvider({ baseUrl: BASE_URL, apiKey: "k", fetchImpl })(input)).rejects.toMatchObject({ reason: "invalid_output" });
    }
  });

  it("never puts the key, the image or the reply into an error message", async () => {
    const { fetchImpl } = fake(500, { error: "echo secret-key and AAAA" });
    try {
      await chatProvider({ baseUrl: BASE_URL, apiKey: "secret-key", fetchImpl })(input);
      throw new Error("expected a rejection");
    } catch (error) {
      expect(String((error as Error).message)).not.toContain("secret-key");
      expect(String((error as Error).message)).not.toContain("AAAA");
    }
  });

  it("treats a network failure as a provider error", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    await expect(chatProvider({ baseUrl: BASE_URL, apiKey: "k", fetchImpl })(input)).rejects.toMatchObject({ reason: "provider_error" });
  });
});

describe("readCardWithFallback", () => {
  const image = Buffer.from("x");
  const good = reply("0000001191458", codes());

  function counting(result: string | ExtractionError): { fn: ProviderFn; calls: () => string[] } {
    const models: string[] = [];
    const fn: ProviderFn = async ({ model }) => {
      models.push(model);
      if (result instanceof ExtractionError) throw result;
      return result;
    };
    return { fn, calls: () => models };
  }

  it("does not touch the fallback when the primary works", async () => {
    const primary = counting(good);
    const backup = counting(good);
    const draft = await readCardWithFallback({ provider: primary.fn, model: "p", image, mime: "image/png", fallback: { provider: backup.fn, model: "b" } });
    expect(draft.serial).toBe("0000001191458");
    expect(backup.calls()).toEqual([]);
  });

  it("falls back to the second provider and model on any extraction failure", async () => {
    for (const reason of ["provider_error", "timeout", "rate_limited_by_provider", "image_unsupported", "invalid_output"] as const) {
      const primary = counting(new ExtractionError(reason));
      const backup = counting(good);
      const seen: string[] = [];
      const draft = await readCardWithFallback({
        provider: primary.fn,
        model: "p",
        image,
        mime: "image/png",
        fallback: { provider: backup.fn, model: "b" },
        onFallback: (error) => seen.push(error.reason),
      });
      expect(draft.serial).toBe("0000001191458");
      expect(backup.calls()).toEqual(["b"]);
      expect(seen).toEqual([reason]);
    }
  });

  it("rethrows the primary error when the fallback fails too", async () => {
    const primary = counting(new ExtractionError("image_unsupported", 404));
    const backup = counting(new ExtractionError("timeout"));
    await expect(readCardWithFallback({ provider: primary.fn, model: "p", image, mime: "image/png", fallback: { provider: backup.fn, model: "b" } })).rejects.toMatchObject({
      reason: "image_unsupported",
      status: 404,
    });
  });

  it("behaves like readCard without a fallback", async () => {
    const primary = counting(new ExtractionError("provider_error"));
    await expect(readCardWithFallback({ provider: primary.fn, model: "p", image, mime: "image/png", fallback: null })).rejects.toMatchObject({ reason: "provider_error" });
  });
});
