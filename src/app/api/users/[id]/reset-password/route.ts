import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser, resetUserPassword } from "@/lib/auth";
import { handleError } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const actor = requireUser(request, "admin");
    const { id } = await params;
    const temporaryPassword = resetUserPassword(id);
    recordAudit(actor, "user.reset-password", "user", id);
    return NextResponse.json({ temporaryPassword }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleError(error, "reset password");
  }
}
