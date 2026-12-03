import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { getMessageFor } from "@/lib/complianceService";
import { handleError } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    return NextResponse.json(getMessageFor(user, id, request.nextUrl.searchParams.get("period")));
  } catch (error) {
    return handleError(error, "get compliance message");
  }
}
