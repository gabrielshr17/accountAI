import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { ServiceError } from "@/lib/clientService";
import { handleError } from "@/lib/http";
import { lookupLimiter } from "@/lib/padron/lookupLimiter";
import { getPadronService } from "@/lib/padron/padronService";
import { cleanRnc, RNC_ERROR, validateRnc } from "@/lib/rnc";

interface Ctx {
  params: Promise<{ id: string }>;
}

function maskedId(id: string): string {
  return `${id.slice(0, 3)}${"*".repeat(id.length - 3)}`;
}

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const verdict = lookupLimiter().check(user.id);
    if (!verdict.allowed) {
      return NextResponse.json({ error: "Demasiadas consultas. Espere un momento." }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(verdict.retryAfterSeconds) } });
    }
    const { id: raw } = await params;
    if (!validateRnc(raw)) throw new ServiceError(RNC_ERROR, 400);
    const id = cleanRnc(raw);
    const service = getPadronService();
    const result = service.lookup(id);
    void service.ensureFresh();
    if (result.state === "found") {
      recordAudit(user, "rnc.lookup", "rnc", undefined, `${maskedId(id)} found`);
      const { name, activity, estado } = result.record;
      return NextResponse.json({ state: "found", record: { id, name, activity, estado } }, { headers: NO_STORE });
    }
    if (result.state === "not_found") recordAudit(user, "rnc.lookup", "rnc", undefined, `${maskedId(id)} not_found`);
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    return handleError(error, "rnc lookup");
  }
}
