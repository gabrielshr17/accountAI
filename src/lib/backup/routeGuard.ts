import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { clientIp, originState, requireUser, verifyReauth } from "../auth";
import { handleError, readJsonLimited } from "../http";
import { ServiceError } from "../serviceError";
import type { SessionUser } from "../types";
import { ChunkOffsetError } from "./importService";

const MAX_JSON_BYTES = 4096;

const NO_STORE = { "Cache-Control": "no-store" };

export const BACKUP_HEADERS = NO_STORE;

export function requireBackupAdmin(request: NextRequest): SessionUser {
  const user = requireUser(request, "admin");
  if (request.method !== "GET" && request.method !== "HEAD" && originState(request) !== "match") throw new ServiceError("Origen no permitido", 403);
  return user;
}

export function backupJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function backupError(error: unknown, context: string): NextResponse {
  if (error instanceof ChunkOffsetError) return backupJson({ error: error.message, received: error.received }, error.status);
  const response = handleError(error, context);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function readBackupBody(request: NextRequest): Promise<Record<string, unknown>> {
  const body = await readJsonLimited<unknown>(request, MAX_JSON_BYTES);
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new ServiceError("Cuerpo de solicitud inválido", 400);
  return body as Record<string, unknown>;
}

export function reauthenticate(request: NextRequest, user: SessionUser, password: unknown, route: string): void {
  verifyReauth(user, password, clientIp(request), route);
}

export function owner(user: SessionUser): { id: string; email: string } {
  return { id: user.id, email: user.email };
}

export function queryId(request: NextRequest): string {
  return request.nextUrl.searchParams.get("id") ?? "";
}
