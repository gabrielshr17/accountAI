import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as auditRoute } from "@/app/api/audit/route";
import { GET as availabilityRoute, PUT as saveCardRoute } from "@/app/api/clients/[id]/card/route";
import { POST as extractRoute } from "@/app/api/clients/[id]/card/extract/route";
import { DELETE as deleteFileRoute, POST as uploadFileRoute } from "@/app/api/clients/[id]/files/route";
import { GET as getClientRoute, PUT as putClientRoute } from "@/app/api/clients/[id]/route";
import { loginCookie, makeRequest, sampleClient } from "../../test/fixtures";
import { createUser } from "./auth";
import { ExtractionError, type ProviderFn } from "./cardExtraction";
import { replaceCardRuntime } from "./cardExtractionRuntime";
import { addAttachment, createClient, getClient } from "./clientService";
import { saveEncrypted } from "./fileStore";
import { createRateLimiter } from "./rateLimit";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000005ffffff0000000049454e44ae426082", "hex");

const SERIAL = "0000001191458";

const SAVED: Record<string, string> = {};
for (let i = 1; i <= 40; i += 1) SAVED[String(i)] = String(20000 + i * 11);

const REPLY_CODES: Record<string, string> = {};
for (let i = 1; i <= 40; i += 1) REPLY_CODES[String(i)] = String(10000 + i * 7);

const GOOD_REPLY = JSON.stringify({ serial: SERIAL, codes: REPLY_CODES });

let counter = 0;
let calls: { model: string; imageDataUrl: string }[] = [];

function provider(reply: string | Error = GOOD_REPLY): ProviderFn {
  return async ({ model, imageDataUrl }) => {
    calls.push({ model, imageDataUrl });
    if (reply instanceof Error) throw reply;
    return reply;
  };
}

function install(next: ProviderFn = provider(), limit = 5): void {
  replaceCardRuntime({ provider: next, limiter: createRateLimiter({ limit, windowMs: 3_600_000 }) });
}

function newClientId(): string {
  counter += 1;
  return createClient(sampleClient({ rnc: `00920${String(counter).padStart(6, "0")}`, name: `Extract Client ${counter}` })).id;
}

function staffCookie(options: Parameters<typeof createUser>[4] = {}): string {
  counter += 1;
  const email = `extract${counter}@test.do`;
  createUser(email, `Extract ${counter}`, "accountant", "staff-password-12", { mustChangePassword: false, ...options });
  return loginCookie(email, "staff-password-12");
}

async function withPhoto(id: string, mime = "image/png", kind = "tarjeta", bytes: Buffer = PNG): Promise<string> {
  const storedName = await saveEncrypted(bytes, `card-${id}`);
  return addAttachment(id, { kind: kind as "tarjeta", name: `card.${mime === "application/pdf" ? "pdf" : "png"}`, description: "", mime, size: bytes.length, storedName }).id;
}

function extract(id: string, cookie: string | undefined, body?: unknown, raw?: string) {
  const init: { method: string; cookie?: string; body?: unknown } = { method: "POST", cookie };
  if (body !== undefined) init.body = body;
  const request = makeRequest(`/api/clients/${id}/card/extract`, init);
  if (raw !== undefined) {
    const headers = new Headers(request.headers);
    return extractRoute(new (request.constructor as typeof Request)(request.url, { method: "POST", headers, body: raw }) as never, { params: Promise.resolve({ id }) });
  }
  return extractRoute(request, { params: Promise.resolve({ id }) });
}

function saveCard(id: string, cookie: string) {
  return saveCardRoute(makeRequest(`/api/clients/${id}/card`, { method: "PUT", cookie, body: { serial: SERIAL, codes: SAVED } }), { params: Promise.resolve({ id }) });
}

async function audit(cookie: string): Promise<{ action: string; detail: string | null; entityId: string | null }[]> {
  return (await (await auditRoute(makeRequest("/api/audit", { cookie }))).json()) as { action: string; detail: string | null; entityId: string | null }[];
}

beforeEach(() => {
  calls = [];
  vi.stubEnv("CARD_EXTRACTION_ENABLED", "true");
  vi.stubEnv("GROQ_API_KEY", "test-key-not-real");
  vi.stubEnv("CARD_EXTRACTION_MODEL", "");
  install();
});

afterEach(() => {
  replaceCardRuntime(undefined);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/clients/[id]/card/extract", () => {
  it("returns a draft built from the stored photo and changes nothing", async () => {
    const id = newClientId();
    await withPhoto(id);
    const cookie = loginCookie();
    const res = await extract(id, cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const draft = (await res.json()) as { serial: string; codes: Record<string, string>; serialFlags: string[] };
    expect(draft.serial).toBe(SERIAL);
    expect(draft.codes["1"]).toBe("10007");
    expect(draft.serialFlags).toEqual(["verify"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.model).toBe("qwen/qwen3.8-27b");
    expect(calls[0]?.imageDataUrl).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    expect(getClient(id).credentials.card.codes).toEqual({});
    expect(getClient(id).credentials.card.serial).toBe("");
    const rows = (await audit(cookie)).filter((a) => a.action === "card.extract" && a.entityId === id);
    expect(rows.map((r) => r.detail)).toEqual(["ok"]);
  });

  it("uses the configured model", async () => {
    vi.stubEnv("CARD_EXTRACTION_MODEL", "otro/modelo-vision");
    const id = newClientId();
    await withPhoto(id);
    await extract(id, loginCookie());
    expect(calls[0]?.model).toBe("otro/modelo-vision");
  });

  it("uses the latest jpg or png card and ignores a newer pdf", async () => {
    const id = newClientId();
    await withPhoto(id, "image/png", "tarjeta", Buffer.concat([PNG, Buffer.from("older")]));
    await withPhoto(id, "image/png", "tarjeta", PNG);
    await withPhoto(id, "application/pdf", "tarjeta", Buffer.from("%PDF-1.4"));
    await withPhoto(id, "image/png", "fachada", Buffer.from("other kind"));
    await extract(id, loginCookie());
    expect(calls[0]?.imageDataUrl).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
  });

  it("is a 404 when the feature is off, whatever else is true", async () => {
    const id = newClientId();
    await withPhoto(id);
    for (const [flag, key] of [
      ["false", "k"],
      ["", "k"],
      ["TRUE", "k"],
      ["true", ""],
      [undefined, "k"],
    ] as const) {
      vi.stubEnv("CARD_EXTRACTION_ENABLED", flag ?? "");
      vi.stubEnv("GROQ_API_KEY", key);
      const res = await extract(id, loginCookie());
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: string }).error).toBe("No encontrado");
    }
    expect(calls).toHaveLength(0);
  });

  it("requires a session, a finished password change, the permissions and visibility", async () => {
    const id = newClientId();
    await withPhoto(id);
    expect((await extract(id, undefined)).status).toBe(401);
    createUser("forced-extract@test.do", "Forced", "accountant", "temporary-pass-1");
    expect((await extract(id, loginCookie("forced-extract@test.do", "temporary-pass-1"))).status).toBe(403);
    expect((await extract(id, staffCookie({ allClients: true, permissions: { viewCredentials: false } }))).status).toBe(403);
    expect((await extract(id, staffCookie({ allClients: true, permissions: { editClients: false } }))).status).toBe(403);
    expect((await extract(id, staffCookie({ allClients: false }))).status).toBe(404);
    expect(calls).toHaveLength(0);
    expect((await extract(id, staffCookie({ allClients: true }))).status).toBe(200);
  });

  it("reads only the optional replace flag and ignores everything else", async () => {
    const id = newClientId();
    await withPhoto(id);
    const cookie = loginCookie();
    expect((await extract(id, cookie, { replace: false })).status).toBe(200);
    expect((await extract(id, cookie, { url: "http://evil.example/card.png", path: "/etc/passwd", attachmentId: "x", model: "attacker/model" })).status).toBe(200);
    expect(calls.every((c) => c.model === "qwen/qwen3.8-27b" && c.imageDataUrl === `data:image/png;base64,${PNG.toString("base64")}`)).toBe(true);
    for (const bad of [{ replace: "yes" }, { replace: 1 }, { replace: null }, [], "text", 5]) expect((await extract(id, cookie, bad)).status).toBe(400);
    expect((await extract(id, cookie, undefined, "{ not json")).status).toBe(400);
    expect((await extract(id, cookie, { pad: "x".repeat(300) })).status).toBe(400);
  });

  it("answers 409 without any provider call, charge or audit row when codes are saved", async () => {
    const id = newClientId();
    await withPhoto(id);
    const cookie = loginCookie();
    install(provider(), 2);
    expect((await saveCard(id, cookie)).status).toBe(200);
    const before = (await audit(cookie)).filter((a) => a.action === "card.extract").length;
    for (const body of [undefined, {}, { replace: false }]) {
      const res = await extract(id, cookie, body);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toBe("La tarjeta ya tiene códigos guardados. Confirme que desea reemplazarlos para leerla de nuevo");
    }
    expect(calls).toHaveLength(0);
    expect((await audit(cookie)).filter((a) => a.action === "card.extract").length).toBe(before);
    expect((await extract(id, cookie, { replace: true })).status).toBe(200);
    expect((await extract(id, cookie, { replace: true })).status).toBe(200);
    expect((await extract(id, cookie, { replace: true })).status).toBe(429);
  });

  it("replaces nothing even with the replace flag", async () => {
    const id = newClientId();
    await withPhoto(id);
    const cookie = loginCookie();
    await saveCard(id, cookie);
    const res = await extract(id, cookie, { replace: true });
    expect(res.status).toBe(200);
    expect(getClient(id).credentials.card.codes).toEqual(SAVED);
    expect(getClient(id).credentials.card.serial).toBe(SERIAL);
  });

  it("counts a card with only a serial as having no saved codes", async () => {
    const id = newClientId();
    await withPhoto(id);
    const client = getClient(id);
    expect(client.credentials.card.codes).toEqual({});
    expect((await extract(id, loginCookie())).status).toBe(200);
  });

  it("does not spend the hourly quota on requests that never reach the provider", async () => {
    install(provider(), 1);
    const cookie = staffCookie({ allClients: true });
    const none = newClientId();
    for (let i = 0; i < 3; i += 1) expect((await extract(none, cookie)).status).toBe(404);
    const pdf = newClientId();
    await withPhoto(pdf, "application/pdf", "tarjeta", Buffer.from("%PDF-1.4"));
    expect((await extract(pdf, cookie)).status).toBe(400);
    const big = newClientId();
    await withPhoto(big, "image/png", "tarjeta", Buffer.alloc(4 * 1024 * 1024 + 1, 7));
    expect((await extract(big, cookie)).status).toBe(400);
    const ok = newClientId();
    await withPhoto(ok);
    expect((await extract(ok, cookie)).status).toBe(200);
    expect((await extract(ok, cookie)).status).toBe(429);
  });

  it("limits each user to five reads per hour", async () => {
    install(provider(), 5);
    const id = newClientId();
    await withPhoto(id);
    const first = staffCookie({ allClients: true });
    const second = staffCookie({ allClients: true });
    for (let i = 0; i < 5; i += 1) expect((await extract(id, first)).status).toBe(200);
    const blocked = await extract(id, first);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(((await blocked.json()) as { error: string }).error).toBe("Demasiadas lecturas. Intente más tarde.");
    expect(calls).toHaveLength(5);
    expect((await extract(id, second)).status).toBe(200);
  });

  it("allows one read at a time per client", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    install(async ({ model, imageDataUrl }) => {
      calls.push({ model, imageDataUrl });
      await gate;
      return GOOD_REPLY;
    });
    const id = newClientId();
    await withPhoto(id);
    const cookie = loginCookie();
    const running = extract(id, cookie);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const second = await extract(id, cookie);
    expect(second.status).toBe(409);
    expect(((await second.json()) as { error: string }).error).toBe("Ya hay una lectura en curso para este cliente");
    release();
    expect((await running).status).toBe(200);
    install();
    expect((await extract(id, cookie)).status).toBe(200);
  });

  it("answers 404 without a card photo and 400 with only a pdf", async () => {
    const none = newClientId();
    const res = await extract(none, loginCookie());
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("No hay imagen de la tarjeta");
    const pdf = newClientId();
    await withPhoto(pdf, "application/pdf", "tarjeta", Buffer.from("%PDF-1.4"));
    const pdfRes = await extract(pdf, loginCookie());
    expect(pdfRes.status).toBe(400);
    expect(((await pdfRes.json()) as { error: string }).error).toContain("PDF");
    const wrongKind = newClientId();
    await withPhoto(wrongKind, "image/png", "fachada");
    expect((await extract(wrongKind, loginCookie())).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("refuses an image over 4 MB before sending anything", async () => {
    const id = newClientId();
    await withPhoto(id, "image/png", "tarjeta", Buffer.alloc(4 * 1024 * 1024 + 1, 7));
    const res = await extract(id, loginCookie());
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("La imagen es demasiado grande para leerla; cargue una versión más liviana");
    expect(calls).toHaveLength(0);
  });

  it("maps provider failures to 503 or 502, audits the outcome and logs only the reason", async () => {
    const cases: [ExtractionError, number, string][] = [
      [new ExtractionError("timeout"), 503, "provider_error"],
      [new ExtractionError("rate_limited_by_provider"), 503, "provider_error"],
      [new ExtractionError("provider_error"), 502, "provider_error"],
      [new ExtractionError("image_unsupported"), 502, "provider_error"],
      [new ExtractionError("invalid_output"), 502, "invalid_output"],
    ];
    for (const [error, status, outcome] of cases) {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      install(provider(error));
      const id = newClientId();
      await withPhoto(id);
      const cookie = loginCookie();
      const res = await extract(id, cookie);
      expect(res.status).toBe(status);
      const body = (await res.json()) as { error: string };
      expect(body.error).toContain("Puede escribir o pegar los códigos.");
      expect(logged).toHaveBeenCalledWith("card extraction failed", { clientId: id, reason: error.reason });
      expect(JSON.stringify(logged.mock.calls)).not.toContain("test-key-not-real");
      const rows = (await audit(cookie)).filter((a) => a.action === "card.extract" && a.entityId === id);
      expect(rows.map((r) => r.detail)).toEqual([outcome]);
      expect(getClient(id).credentials.card.codes).toEqual({});
      logged.mockRestore();
    }
  });

  it("tells the user the image was rejected and logs the provider status", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    install(provider(new ExtractionError("image_unsupported", 404)));
    const id = newClientId();
    await withPhoto(id);
    const res = await extract(id, loginCookie());
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("rechazó la imagen");
    expect(body.error).toContain("Puede escribir o pegar los códigos.");
    expect(logged).toHaveBeenCalledWith("card extraction failed", { clientId: id, reason: "image_unsupported", status: 404 });
    logged.mockRestore();
  });

  it("serves the reading from the fallback when the primary provider fails", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fallbackModels: string[] = [];
    replaceCardRuntime({
      provider: provider(new ExtractionError("provider_error", 500)),
      fallback: {
        model: "backup-model",
        provider: async ({ model }) => {
          fallbackModels.push(model);
          return GOOD_REPLY;
        },
      },
      limiter: createRateLimiter({ limit: 5, windowMs: 3_600_000 }),
    });
    const id = newClientId();
    await withPhoto(id);
    const cookie = loginCookie();
    const res = await extract(id, cookie);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { serial: string }).serial).toBe(SERIAL);
    expect(fallbackModels).toEqual(["backup-model"]);
    expect(logged).toHaveBeenCalledWith("card extraction primary failed, trying fallback", { clientId: id, reason: "provider_error", status: 500 });
    expect(JSON.stringify(logged.mock.calls)).not.toContain(SERIAL);
    const rows = (await audit(cookie)).filter((a) => a.action === "card.extract" && a.entityId === id);
    expect(rows.map((r) => r.detail)).toEqual(["ok"]);
    logged.mockRestore();
  });

  it("reports the primary failure when the fallback fails as well", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    replaceCardRuntime({
      provider: provider(new ExtractionError("image_unsupported", 404)),
      fallback: { model: "backup-model", provider: provider(new ExtractionError("timeout")) },
      limiter: createRateLimiter({ limit: 5, windowMs: 3_600_000 }),
    });
    const id = newClientId();
    await withPhoto(id);
    const res = await extract(id, loginCookie());
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain("rechazó la imagen");
    logged.mockRestore();
  });

  it("treats an unusable reply as invalid output and never logs it", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    install(provider("lo siento, no puedo leer 08940 en la imagen"));
    const id = newClientId();
    await withPhoto(id);
    const res = await extract(id, loginCookie());
    expect(res.status).toBe(502);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("08940");
    expect(JSON.stringify(await res.json())).not.toContain("08940");
  });

  it("maps an unexpected provider exception to a provider error", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    install(provider(new Error("secret internal detail 08940")));
    const id = newClientId();
    await withPhoto(id);
    const res = await extract(id, loginCookie());
    expect(res.status).toBe(502);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret internal detail");
    expect(logged).toHaveBeenCalledWith("card extraction failed", { clientId: id, reason: "provider_error" });
  });

  it("never exposes the key, the image or the codes in an audit row", async () => {
    const id = newClientId();
    await withPhoto(id);
    const cookie = loginCookie();
    await extract(id, cookie);
    const text = JSON.stringify(await audit(cookie));
    expect(text).not.toContain("test-key-not-real");
    expect(text).not.toContain(SERIAL);
    expect(text).not.toContain("10007");
    expect(text).not.toContain(PNG.toString("base64"));
  });
});

describe("GET /api/clients/[id]/card", () => {
  const availability = (id: string, cookie: string | undefined) => availabilityRoute(makeRequest(`/api/clients/${id}/card`, { cookie }), { params: Promise.resolve({ id }) });

  it("returns only whether the reader is available", async () => {
    const id = newClientId();
    const on = await availability(id, loginCookie());
    expect(await on.json()).toEqual({ extractionAvailable: true });
    vi.stubEnv("CARD_EXTRACTION_ENABLED", "false");
    expect(await (await availability(id, loginCookie())).json()).toEqual({ extractionAvailable: false });
    vi.stubEnv("CARD_EXTRACTION_ENABLED", "true");
    vi.stubEnv("GROQ_API_KEY", "");
    expect(await (await availability(id, loginCookie())).json()).toEqual({ extractionAvailable: false });
  });

  it("never returns card values, the key or the model", async () => {
    const id = newClientId();
    await saveCard(id, loginCookie());
    const text = JSON.stringify(await (await availability(id, loginCookie())).json());
    expect(text).not.toContain(SERIAL);
    expect(text).not.toContain("test-key-not-real");
    expect(text).not.toContain("qwen");
  });

  it("requires a session, the permissions and visibility", async () => {
    const id = newClientId();
    expect((await availability(id, undefined)).status).toBe(401);
    expect((await availability(id, staffCookie({ allClients: true, permissions: { viewCredentials: false } }))).status).toBe(403);
    expect((await availability(id, staffCookie({ allClients: true, permissions: { editClients: false } }))).status).toBe(403);
    expect((await availability(id, staffCookie({ allClients: false }))).status).toBe(404);
  });
});

describe("the provider is only called by an explicit read", () => {
  it("is not called by any other endpoint", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const ctx = { params: Promise.resolve({ id }) };
    await getClientRoute(makeRequest(`/api/clients/${id}`, { cookie }), ctx);
    await availabilityRoute(makeRequest(`/api/clients/${id}/card`, { cookie }), ctx);
    const client = getClient(id);
    await putClientRoute(
      makeRequest(`/api/clients/${id}`, {
        method: "PUT",
        cookie,
        body: { rnc: client.rnc, name: client.name, status: client.status, company: client.company, credentials: client.credentials },
      }),
      ctx,
    );
    const form = new FormData();
    form.append("file", new File([new Uint8Array(PNG)], "tarjeta.png", { type: "image/png" }));
    form.append("kind", "tarjeta");
    const uploaded = await uploadFileRoute(makeRequest(`/api/clients/${id}/files`, { method: "POST", cookie, form }), ctx);
    expect(uploaded.status).toBe(201);
    await saveCard(id, cookie);
    const created = (await uploaded.json()) as { id: string };
    await deleteFileRoute(makeRequest(`/api/clients/${id}/files?attachmentId=${created.id}`, { method: "DELETE", cookie }), ctx);
    expect(calls).toHaveLength(0);
  });

  it("keeps the saved codes when the photo is replaced or deleted and does not read again", async () => {
    const id = newClientId();
    const cookie = loginCookie();
    const ctx = { params: Promise.resolve({ id }) };
    const first = await withPhoto(id);
    await saveCard(id, cookie);
    await withPhoto(id);
    await deleteFileRoute(makeRequest(`/api/clients/${id}/files?attachmentId=${first}`, { method: "DELETE", cookie }), ctx);
    expect(getClient(id).credentials.card.codes).toEqual(SAVED);
    expect(calls).toHaveLength(0);
  });
});
