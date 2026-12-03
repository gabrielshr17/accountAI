import {
  CONSULTA_ACCEPT_LANGUAGE,
  CONSULTA_MAX_BODY_BYTES,
  CONSULTA_TIMEOUT_MS,
  CONSULTA_URL,
  CONSULTA_USER_AGENT,
  FIELD_ACTIVE_TAB,
  FIELD_RNC,
  FIELD_SUBMIT,
} from "./consultaConfig";
import { decodeEntities, parseConsultaHtml, type ConsultaResult } from "./parseConsultaHtml";

type FetchFn = typeof fetch;

type Tokens = { viewState: string; viewStateGenerator: string; eventValidation: string };

const UNAVAILABLE: ConsultaResult = { state: "unavailable" };

function maskedId(id: string): string {
  return `${id.slice(0, 3)}${"*".repeat(Math.max(id.length - 3, 0))}`;
}

function describeMarkers(html: string): string {
  const table = /id="cphMain_dvDatosContribuyentes"/i.test(html);
  const info = /id="cphMain_lblInformacion"/i.test(html);
  const row = /Administraci(?:o|&#243;|&#xF3;|&oacute;|ó)n\s+Local/i.test(html);
  return `table=${table} info=${info} row=${row}`;
}

function tokenValue(html: string, name: string): string | null {
  const tag = new RegExp(`<input\\b[^>]*\\bid="${name}"[^>]*>`, "i").exec(html);
  if (!tag) return null;
  const value = /\bvalue="([^"]*)"/i.exec(tag[0]);
  return value ? decodeEntities(value[1]) : null;
}

function extractTokens(html: string): Tokens | null {
  const viewState = tokenValue(html, "__VIEWSTATE");
  const viewStateGenerator = tokenValue(html, "__VIEWSTATEGENERATOR");
  const eventValidation = tokenValue(html, "__EVENTVALIDATION");
  if (viewState === null || viewStateGenerator === null || eventValidation === null) return null;
  return { viewState, viewStateGenerator, eventValidation };
}

function cookieHeader(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0].trim())
    .filter((pair) => pair.length > 0)
    .join("; ");
}

async function readCapped(response: Response): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > CONSULTA_MAX_BODY_BYTES) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > CONSULTA_MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

async function consultaOnce(id: string, fetchFn: FetchFn, signal: AbortSignal): Promise<ConsultaResult> {
  try {
    const baseHeaders: Record<string, string> = {
      "User-Agent": CONSULTA_USER_AGENT,
      "Accept-Language": CONSULTA_ACCEPT_LANGUAGE,
    };
    const page = await fetchFn(CONSULTA_URL, { method: "GET", redirect: "manual", signal, headers: baseHeaders });
    if (page.status !== 200) {
      await page.body?.cancel();
      console.error(`dgiiConsulta: GET answered ${page.status}`);
      return UNAVAILABLE;
    }
    const pageHtml = await readCapped(page);
    if (pageHtml === null) {
      console.error("dgiiConsulta: GET body over the size cap");
      return UNAVAILABLE;
    }
    const tokens = extractTokens(pageHtml);
    if (!tokens) {
      console.error("dgiiConsulta: form tokens missing from the page");
      return UNAVAILABLE;
    }
    const body = new URLSearchParams({
      __EVENTTARGET: "",
      __EVENTARGUMENT: "",
      __VIEWSTATE: tokens.viewState,
      __VIEWSTATEGENERATOR: tokens.viewStateGenerator,
      __EVENTVALIDATION: tokens.eventValidation,
      [FIELD_RNC]: id,
      [FIELD_SUBMIT]: "BUSCAR",
      [FIELD_ACTIVE_TAB]: "",
    });
    const headers: Record<string, string> = { ...baseHeaders, "Content-Type": "application/x-www-form-urlencoded" };
    const cookies = cookieHeader(page);
    if (cookies) headers.Cookie = cookies;
    const result = await fetchFn(CONSULTA_URL, { method: "POST", redirect: "manual", signal, headers, body: body.toString() });
    if (result.status !== 200) {
      await result.body?.cancel();
      console.error(`dgiiConsulta: POST answered ${result.status}`);
      return UNAVAILABLE;
    }
    const resultHtml = await readCapped(result);
    if (resultHtml === null) {
      console.error("dgiiConsulta: POST body over the size cap");
      return UNAVAILABLE;
    }
    const parsed = parseConsultaHtml(resultHtml);
    if (parsed.state === "unavailable") {
      console.error(`dgiiConsulta: response could not be classified for ${maskedId(id)} (status ${result.status}, ${describeMarkers(resultHtml)})`);
    }
    return parsed;
  } catch (error) {
    console.error("dgiiConsulta: request failed", error instanceof Error ? error.message : error);
    return UNAVAILABLE;
  }
}

export async function consultaClient(id: string, fetchFn: FetchFn = fetch): Promise<ConsultaResult> {
  const signal = AbortSignal.timeout(CONSULTA_TIMEOUT_MS);
  const first = await consultaOnce(id, fetchFn, signal);
  if (first.state !== "not_found") return first;
  const second = await consultaOnce(id, fetchFn, signal);
  return second.state === "unavailable" ? first : second;
}
