import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { handleError } from "@/lib/http";
import { getStorageStatus } from "@/lib/storage";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    requireUser(request, "admin");
    return NextResponse.json(getStorageStatus());
  } catch (error) {
    return handleError(error, "storage status");
  }
}
