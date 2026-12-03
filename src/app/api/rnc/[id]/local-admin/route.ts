import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { ServiceError } from "@/lib/clientService";
import { consultaLimiter } from "@/lib/dgiiConsulta/consultaLimiter";
import { getConsultaService } from "@/lib/dgiiConsulta/consultaService";
import { handleError } from "@/lib/http";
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
    const verdict = consultaLimiter().check(user.id);
    if (!verdict.allowed) {
      return NextResponse.json({ error: "Demasiadas consultas. Espere un momento." }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(verdict.retryAfterSeconds) } });
    }
    const { id: raw } = await params;
    if (!validateRnc(raw)) throw new ServiceError(RNC_ERROR, 400);
    const id = cleanRnc(raw);
    const refresh = request.nextUrl.searchParams.get("refresh") === "1";
    const result = await getConsultaService().lookup(id, { refresh });
    recordAudit(user, "rnc.localadmin", "rnc", undefined, `${maskedId(id)} ${result.state}${refresh ? " refresh" : ""}`);
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    return handleError(error, "rnc local admin lookup");
  }
}
