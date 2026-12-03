import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { consultaClient } from "./consultaClient";
import { CONSULTA_MAX_BODY_BYTES, CONSULTA_TIMEOUT_MS, CONSULTA_URL } from "./consultaConfig";

const TOKEN_PAGE = [
  '<form><input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="vs+/=&amp;x" />',
  '<input type="hidden" name="__VIEWSTATEGENERATOR" id="__VIEWSTATEGENERATOR" value="GEN123" />',
  '<input type="hidden" name="__EVENTVALIDATION" id="__EVENTVALIDATION" value="ev/+==" /></form>',
].join("\n");

function fixture(name: string): string {
  return readFileSync(path.join(__dirname, "fixtures", `${name}.html`), "utf8");
}

type FetchFn = typeof fetch;
type Call = { url: string; init: RequestInit | undefined };

function html(body: string, init: ResponseInit = {}): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/html" }, ...init });
}

function getResponse(): Response {
  const headers = new Headers({ "content-type": "text/html" });
  headers.append("set-cookie", "ASP.NET_SessionId=abc123; path=/; HttpOnly");
  headers.append("set-cookie", "TS01=zzz; path=/");
  return new Response(TOKEN_PAGE, { status: 200, headers });
}

function redirect(): Response {
  return new Response(null, { status: 302, headers: { location: "https://evil.example/" } });
}

function scripted(responses: Array<Response | Error>): { fn: FetchFn; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...responses];
  const fn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    const next = queue.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  };
  return { fn: fn as FetchFn, calls };
}

describe("consultaClient", () => {
  it("performs a GET then a POST with tokens, cookies and form fields", async () => {
    const { fn, calls } = scripted([getResponse(), html(fixture("found-ggc"))]);
    const result = await consultaClient("101010632", fn);
    expect(result).toEqual({ state: "found", localAdmin: "ADM LOCAL GGC" });
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe(CONSULTA_URL);
    expect(calls[0].init?.method ?? "GET").toBe("GET");
    expect(calls[0].init?.redirect).toBe("manual");
    expect(calls[1].url).toBe(CONSULTA_URL);
    expect(calls[1].init?.method).toBe("POST");
    expect(calls[1].init?.redirect).toBe("manual");
    const headers = new Headers(calls[1].init?.headers);
    expect(headers.get("cookie")).toBe("ASP.NET_SessionId=abc123; TS01=zzz");
    expect(headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(headers.get("user-agent")).toBeTruthy();
    expect(headers.get("accept-language")).toBe("es");
    const body = new URLSearchParams(String(calls[1].init?.body));
    expect(body.get("__EVENTTARGET")).toBe("");
    expect(body.get("__EVENTARGUMENT")).toBe("");
    expect(body.get("__VIEWSTATE")).toBe("vs+/=&x");
    expect(body.get("__VIEWSTATEGENERATOR")).toBe("GEN123");
    expect(body.get("__EVENTVALIDATION")).toBe("ev/+==");
    expect(body.get("ctl00$cphMain$txtRNCCedula")).toBe("101010632");
    expect(body.get("ctl00$cphMain$btnBuscarPorRNC")).toBe("BUSCAR");
    expect(body.get("ctl00$cphMain$hidActiveTab")).toBe("");
    expect(calls[0].url).not.toContain("101010632");
  });

  it("passes an abort signal to both requests", async () => {
    const { fn, calls } = scripted([getResponse(), html(fixture("found-ggc"))]);
    await consultaClient("101010632", fn);
    expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal);
    expect(calls[1].init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("uses one total deadline of CONSULTA_TIMEOUT_MS for both requests", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const { fn, calls } = scripted([getResponse(), html(fixture("found-ggc"))]);
    await consultaClient("101010632", fn);
    expect(CONSULTA_TIMEOUT_MS).toBe(15000);
    expect(timeoutSpy).toHaveBeenCalledTimes(1);
    expect(timeoutSpy).toHaveBeenCalledWith(15000);
    expect(calls[0].init?.signal).toBe(calls[1].init?.signal);
    timeoutSpy.mockRestore();
  });

  it("returns unavailable on a network error and logs context", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { fn } = scripted([new Error("boom")]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "unavailable" });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("returns unavailable on a timeout", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { fn } = scripted([new DOMException("timed out", "TimeoutError")]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "unavailable" });
    spy.mockRestore();
  });

  it("returns unavailable when the GET is not 200", async () => {
    const { fn, calls } = scripted([html("x", { status: 500 })]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "unavailable" });
    expect(calls).toHaveLength(1);
  });

  it("returns unavailable when the POST is not 200", async () => {
    const { fn } = scripted([getResponse(), html("x", { status: 500 })]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "unavailable" });
  });

  it("returns unavailable on a redirect in either request", async () => {
    const first = scripted([redirect()]);
    expect(await consultaClient("101010632", first.fn)).toEqual({ state: "unavailable" });
    const second = scripted([getResponse(), redirect()]);
    expect(await consultaClient("101010632", second.fn)).toEqual({ state: "unavailable" });
    expect(second.calls).toHaveLength(2);
  });

  it("returns unavailable when the tokens are missing", async () => {
    const { fn, calls } = scripted([html("<html>no tokens</html>")]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "unavailable" });
    expect(calls).toHaveLength(1);
  });

  it("returns unavailable when content-length is over the cap", async () => {
    const big = html("small", { headers: { "content-length": String(CONSULTA_MAX_BODY_BYTES + 1) } });
    const { fn } = scripted([big]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "unavailable" });
  });

  it("returns unavailable when the streamed body exceeds the cap", async () => {
    const oversized = html("a".repeat(CONSULTA_MAX_BODY_BYTES + 10));
    const { fn } = scripted([getResponse(), oversized]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "unavailable" });
  });

  it("returns unavailable for a generic failure message", async () => {
    const { fn } = scripted([getResponse(), html(fixture("failure"))]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "unavailable" });
  });

  it("maps a results table without the row to unavailable", async () => {
    const { fn } = scripted([getResponse(), html(fixture("no-row"))]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "unavailable" });
  });

  it("logs the masked id, status and markers when the response cannot be classified", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { fn } = scripted([getResponse(), html(fixture("no-row"))]);
    await consultaClient("101010632", fn);
    const logged = spy.mock.calls.map((call) => call.join(" ")).join("\n");
    spy.mockRestore();
    expect(logged).toContain("101******");
    expect(logged).not.toContain("101010632");
    expect(logged).toContain("status 200");
    expect(logged).toContain("table=true");
    expect(logged).toContain("info=false");
    expect(logged).toContain("row=false");
  });

  it("maps the not-found page after confirming it with a second consultation", async () => {
    const { fn, calls } = scripted([getResponse(), html(fixture("not-found")), getResponse(), html(fixture("not-found"))]);
    expect(await consultaClient("999999999", fn)).toEqual({ state: "not_found" });
    expect(calls).toHaveLength(4);
  });

  it("trusts the second consultation when DGII wrongly answered not found first", async () => {
    const { fn, calls } = scripted([getResponse(), html(fixture("not-found")), getResponse(), html(fixture("found-ggc"))]);
    expect(await consultaClient("101010632", fn)).toEqual({ state: "found", localAdmin: "ADM LOCAL GGC" });
    expect(calls).toHaveLength(4);
  });

  it("keeps not found when the confirmation request fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { fn } = scripted([getResponse(), html(fixture("not-found")), new Error("boom")]);
    expect(await consultaClient("999999999", fn)).toEqual({ state: "not_found" });
    spy.mockRestore();
  });

  it("does not repeat the consultation for a found result", async () => {
    const { fn, calls } = scripted([getResponse(), html(fixture("found-ggc"))]);
    await consultaClient("101010632", fn);
    expect(calls).toHaveLength(2);
  });
});
