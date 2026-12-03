import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { listMatricesFor } from "@/lib/clientService";
import { handleError } from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    recordAudit(user, "matrices.view", "matrix");
    return NextResponse.json(listMatricesFor(user));
  } catch (error) {
    return handleError(error, "list matrices");
  }
}
