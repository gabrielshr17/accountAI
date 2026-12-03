import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { handleError } from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return NextResponse.json(requireUser(request, undefined, { allowPendingPasswordChange: true }));
  } catch (error) {
    return handleError(error, "me");
  }
}
