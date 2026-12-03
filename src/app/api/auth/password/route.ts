import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { SESSION_COOKIE, changePassword, requireUser } from "@/lib/auth";
import { handleError, readJson } from "@/lib/http";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireUser(request, undefined, { allowPendingPasswordChange: true });
    const body = await readJson<{ current?: string; next?: string }>(request);
    changePassword(user.id, body.current ?? "", body.next ?? "");
    recordAudit(user, "password.change", "user", user.id);
    const response = NextResponse.json({ ok: true });
    response.cookies.delete(SESSION_COOKIE);
    return response;
  } catch (error) {
    return handleError(error, "change password");
  }
}
