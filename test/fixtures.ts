import { NextRequest } from "next/server";
import { authenticate, createSession, SESSION_COOKIE } from "@/lib/auth";
import { emptyClientInput, type ClientInput } from "@/lib/types";

export function sampleClient(overrides: Partial<ClientInput> = {}): ClientInput {
  const input = emptyClientInput();
  input.rnc = "40299887769";
  input.name = "ACME TEST, S.R.L.";
  input.credentials.dgii.password = "SuperSecretDgii1";
  input.credentials.card.matrix = { A1: "45" };
  return { ...input, ...overrides };
}

export function loginCookie(email = "admin@test.do", password = "Admin-Password-2026"): string {
  const user = authenticate(email, password, "test");
  const session = createSession(user.id, false);
  return `${SESSION_COOKIE}=${session.token}`;
}

export function makeRequest(
  url: string,
  init: { method?: string; cookie?: string; body?: unknown; origin?: string; form?: FormData; raw?: Uint8Array; headers?: Record<string, string> } = {},
): NextRequest {
  const headers: Record<string, string> = { host: "localhost:3000", ...init.headers };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.origin) headers.origin = init.origin;
  let body: BodyInit | undefined;
  if (init.raw) {
    headers["content-type"] = "application/octet-stream";
    body = new Uint8Array(init.raw);
  } else if (init.form) body = init.form;
  else if (init.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  return new NextRequest(`http://localhost:3000${url}`, { method: init.method ?? "GET", headers, body });
}
