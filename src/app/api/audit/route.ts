import { NextRequest, NextResponse } from "next/server";
import { listAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { handleError } from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    requireUser(request, "admin");
    return NextResponse.json(listAudit());
  } catch (error) {
    return handleError(error, "list audit");
  }
}
