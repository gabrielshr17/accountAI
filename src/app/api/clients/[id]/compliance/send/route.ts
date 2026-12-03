import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { MAX_BODY_BYTES } from "@/lib/complianceConfig";
import { prepareSend } from "@/lib/complianceService";
import { handleError, readJsonLimited } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    const body = await readJsonLimited<unknown>(request, MAX_BODY_BYTES);
    const { period, channel } = prepareSend(user, id, body);
    recordAudit(user, "compliance.send", "client", id, `${period} ${channel}`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleError(error, "log compliance send");
  }
}
