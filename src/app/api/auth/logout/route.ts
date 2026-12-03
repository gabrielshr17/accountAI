import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, destroySession } from "@/lib/auth";
import { handleError } from "@/lib/http";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    destroySession(request.cookies.get(SESSION_COOKIE)?.value);
    const response = NextResponse.json({ ok: true });
    response.cookies.delete(SESSION_COOKIE);
    return response;
  } catch (error) {
    return handleError(error, "logout");
  }
}
