import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { authenticate, clientIp, createSession, setSessionCookie } from "@/lib/auth";
import { ServiceError } from "@/lib/clientService";
import { handleError, readJson } from "@/lib/http";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body = await readJson<{ user?: string; password?: string; remember?: boolean }>(request).catch(() => ({}) as { user?: string; password?: string; remember?: boolean });
  const email = body.user ?? "";
  try {
    const user = authenticate(email, body.password ?? "", clientIp(request));
    const session = createSession(user.id, Boolean(body.remember));
    const response = NextResponse.json(user);
    setSessionCookie(response, session.token, session.maxAgeSeconds);
    recordAudit(user, "login", "session");
    return response;
  } catch (error) {
    if (error instanceof ServiceError && error.status === 401) recordAudit(null, "login.failed", "session", undefined, email.slice(0, 120));
    return handleError(error, "login");
  }
}
