import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser, setUserActive } from "@/lib/auth";
import { handleError, readJson } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const actor = requireUser(request, "admin");
    const { id } = await params;
    const body = await readJson<{ active?: boolean }>(request);
    const updated = setUserActive(actor, id, body.active === true);
    recordAudit(actor, updated.active ? "user.activate" : "user.deactivate", "user", id, updated.email);
    return NextResponse.json(updated);
  } catch (error) {
    return handleError(error, "set user active");
  }
}
