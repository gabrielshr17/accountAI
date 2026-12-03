import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser, updateUser, type UserUpdate } from "@/lib/auth";
import { handleError, readJson } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function PUT(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const actor = requireUser(request, "admin");
    const { id } = await params;
    const updated = updateUser(actor, id, await readJson<UserUpdate>(request));
    recordAudit(actor, "user.update", "user", id, updated.email);
    return NextResponse.json(updated);
  } catch (error) {
    return handleError(error, "update user");
  }
}
