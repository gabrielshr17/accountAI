import { NextRequest, NextResponse } from "next/server";
import { deactivateAccessType, updateAccessType, type AccessTypeInput } from "@/lib/accessTypeService";
import { handleAccessTypeError } from "@/lib/accessTypeHttp";
import { requireUser } from "@/lib/auth";
import { readJson } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function PUT(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const actor = requireUser(request);
    const { id } = await params;
    const result = updateAccessType(actor, id, await readJson<AccessTypeInput>(request));
    return NextResponse.json(result.applied ? result.accessType : result);
  } catch (error) {
    return handleAccessTypeError(error, "update access type");
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const actor = requireUser(request);
    const { id } = await params;
    deactivateAccessType(actor, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleAccessTypeError(error, "deactivate access type");
  }
}
