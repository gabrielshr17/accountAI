import { CARD_CODE_COUNT, STANDARD_CODE_LENGTH } from "./cardCodes";

export const DEFAULT_BASE_URL = "https://api.groq.com/openai/v1";

export const DEFAULT_MODEL = "qwen/qwen3.8-27b";

export const MAX_EXTRACT_BYTES = 4 * 1024 * 1024;

export const EXTRACT_TIMEOUT_MS = 60_000;

export const STANDARD_SERIAL_LENGTH = 13;

export type ExtractionReason = "provider_error" | "invalid_output" | "timeout" | "rate_limited_by_provider" | "image_unsupported";

export class ExtractionError extends Error {
  constructor(
    public reason: ExtractionReason,
    public status?: number,
  ) {
    super(reason);
  }
}

export type CodeFlag = "length" | "unreadable" | "missing" | "duplicate";

export type SerialFlag = "verify" | "length";

export interface ExtractedCard {
  serial: string | null;
  codes: Record<string, string>;
  flags: Record<string, CodeFlag[]>;
  serialFlags: SerialFlag[];
}

export type ProviderFn = (request: { model: string; imageDataUrl: string; signal: AbortSignal }) => Promise<string>;

export interface FallbackConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface ExtractionConfig {
  enabled: boolean;
  model: string;
  apiKey: string;
  baseUrl: string;
  fallback: FallbackConfig | null;
}

const PROMPT =
  'This is a photo of a coordinate card with a serial number and 40 numbered codes in 4 columns of 10. Transcribe exactly. Reply with JSON only: {"serial":"...","codes":{"1":"08940","2":"...","40":"..."}}. Keep leading zeros. If a digit is unreadable use "?".';

const CODE_VALUE = /^[0-9?]{1,8}$/;

const SERIAL_VALUE = /^[0-9?]{6,20}$/;

function normalizeBaseUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

function fallbackConfig(env: Record<string, string | undefined>): FallbackConfig | null {
  const apiKey = (env.CARD_EXTRACTION_FALLBACK_API_KEY ?? "").trim();
  const model = (env.CARD_EXTRACTION_FALLBACK_MODEL ?? "").trim();
  const baseUrl = normalizeBaseUrl((env.CARD_EXTRACTION_FALLBACK_BASE_URL ?? "").trim());
  if (apiKey === "" || model === "" || baseUrl === null) return null;
  return { apiKey, baseUrl, model };
}

export function extractionConfig(env: Record<string, string | undefined>): ExtractionConfig {
  const apiKey = (env.CARD_EXTRACTION_API_KEY ?? "").trim() || (env.GROQ_API_KEY ?? "").trim();
  const model = (env.CARD_EXTRACTION_MODEL ?? "").trim() || DEFAULT_MODEL;
  const rawBase = (env.CARD_EXTRACTION_BASE_URL ?? "").trim();
  const normalized = rawBase === "" ? DEFAULT_BASE_URL : normalizeBaseUrl(rawBase);
  const baseUrl = normalized ?? DEFAULT_BASE_URL;
  return { enabled: env.CARD_EXTRACTION_ENABLED === "true" && apiKey !== "" && normalized !== null, model, apiKey, baseUrl, fallback: fallbackConfig(env) };
}

function* balancedObjects(text: string): Generator<string> {
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const char = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === "{") depth += 1;
      else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          yield text.slice(start, i + 1);
          break;
        }
      }
    }
  }
}

function buildDraft(value: unknown): ExtractedCard | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { serial: rawSerial, codes: rawCodes } = value as Record<string, unknown>;
  if (typeof rawCodes !== "object" || rawCodes === null || Array.isArray(rawCodes)) return null;
  const source = rawCodes as Record<string, unknown>;
  const codes: Record<string, string> = {};
  const flags: Record<string, CodeFlag[]> = {};
  for (let i = 1; i <= CARD_CODE_COUNT; i += 1) {
    const key = String(i);
    const raw = source[key];
    if (typeof raw === "string" && CODE_VALUE.test(raw)) codes[key] = raw;
    else flags[key] = ["missing"];
  }
  if (Object.keys(codes).length === 0) return null;
  const counts = new Map<string, number>();
  for (const code of Object.values(codes)) if (!code.includes("?")) counts.set(code, (counts.get(code) ?? 0) + 1);
  for (const [key, code] of Object.entries(codes)) {
    const found: CodeFlag[] = [];
    if (code.includes("?")) found.push("unreadable");
    if (code.length !== STANDARD_CODE_LENGTH) found.push("length");
    if (!code.includes("?") && (counts.get(code) ?? 0) > 1) found.push("duplicate");
    if (found.length > 0) flags[key] = found;
  }
  const joinedSerial = typeof rawSerial === "string" ? rawSerial.replace(/[\s-]+/g, "") : "";
  const serial = SERIAL_VALUE.test(joinedSerial) ? joinedSerial : null;
  const serialFlags: SerialFlag[] = ["verify"];
  if (serial !== null && serial.length !== STANDARD_SERIAL_LENGTH) serialFlags.push("length");
  return { serial, codes, flags, serialFlags };
}

export function parseModelReply(text: string): ExtractedCard | null {
  for (const candidate of balancedObjects(text)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    const draft = buildDraft(parsed);
    if (draft) return draft;
  }
  return null;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError");
}

function reasonForStatus(status: number): ExtractionReason {
  if (status === 429) return "rate_limited_by_provider";
  if (status === 400 || status === 404) return "image_unsupported";
  return "provider_error";
}

export interface ChatProviderOptions {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
}

export function chatProvider({ baseUrl, apiKey, fetchImpl = fetch }: ChatProviderOptions): ProviderFn {
  return async ({ model, imageDataUrl, signal }) => {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 2000,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: PROMPT },
                { type: "image_url", image_url: { url: imageDataUrl } },
              ],
            },
          ],
        }),
        signal,
        cache: "no-store",
      });
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new ExtractionError("provider_error");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ExtractionError(reasonForStatus(response.status), response.status);
    }
    let content: unknown;
    try {
      const body = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
      content = body.choices?.[0]?.message?.content;
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new ExtractionError("invalid_output");
    }
    if (typeof content !== "string" || content === "") throw new ExtractionError("invalid_output");
    return content;
  };
}

export interface ReadCardInput {
  provider: ProviderFn;
  model: string;
  image: Buffer;
  mime: string;
  timeoutMs?: number;
}

export async function readCard({ provider, model, image, mime, timeoutMs = EXTRACT_TIMEOUT_MS }: ReadCardInput): Promise<ExtractedCard> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const expired = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener("abort", () => reject(new ExtractionError("timeout")), { once: true });
  });
  expired.catch(() => undefined);
  try {
    const imageDataUrl = `data:${mime};base64,${image.toString("base64")}`;
    const text = await Promise.race([provider({ model, imageDataUrl, signal: controller.signal }), expired]);
    const draft = parseModelReply(text);
    if (!draft) throw new ExtractionError("invalid_output");
    return draft;
  } catch (error) {
    if (error instanceof ExtractionError) throw error;
    throw new ExtractionError(isAbort(error) ? "timeout" : "provider_error");
  } finally {
    clearTimeout(timer);
  }
}

export interface FallbackTarget {
  provider: ProviderFn;
  model: string;
}

export interface ReadWithFallbackInput extends ReadCardInput {
  fallback?: FallbackTarget | null;
  onFallback?: (error: ExtractionError) => void;
}

export async function readCardWithFallback({ fallback, onFallback, ...input }: ReadWithFallbackInput): Promise<ExtractedCard> {
  try {
    return await readCard(input);
  } catch (error) {
    if (!(error instanceof ExtractionError) || !fallback) throw error;
    onFallback?.(error);
    try {
      return await readCard({ ...input, provider: fallback.provider, model: fallback.model });
    } catch {
      throw error;
    }
  }
}
