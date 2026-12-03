import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { destroyUserSessions, requireUser } from "@/lib/auth";
import { handleError } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const actor = requireUser(request, "admin");
    const { id } = await params;
    destroyUserSessions(id);
    recordAudit(actor, "user.logout-everywhere", "user", id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleError(error, "logout user");
  }
}
