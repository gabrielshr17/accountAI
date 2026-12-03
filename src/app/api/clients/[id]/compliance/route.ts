import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { MAX_BODY_BYTES } from "@/lib/complianceConfig";
import { getHistoryFor, setCellAs } from "@/lib/complianceService";
import { handleError, readJsonLimited } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    return NextResponse.json(getHistoryFor(user, id, request.nextUrl.searchParams.get("months")));
  } catch (error) {
    return handleError(error, "get client compliance");
  }
}

export async function PUT(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    const body = await readJsonLimited<unknown>(request, MAX_BODY_BYTES);
    const { cell, previousStatus } = setCellAs(user, id, body);
    const stored = cell.status === "VENCIDO" ? "PENDIENTE" : cell.status;
    recordAudit(user, "compliance.update", "client", id, `${cell.period} ${cell.obligation} ${previousStatus}->${stored}`);
    return NextResponse.json(cell);
  } catch (error) {
    return handleError(error, "update client compliance");
  }
}
