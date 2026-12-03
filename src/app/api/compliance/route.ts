import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { getBoardFor } from "@/lib/complianceService";
import { handleError } from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    return NextResponse.json(getBoardFor(user, request.nextUrl.searchParams.get("period")));
  } catch (error) {
    return handleError(error, "get compliance board");
  }
}
