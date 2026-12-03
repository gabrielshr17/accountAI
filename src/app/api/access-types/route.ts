import { NextRequest, NextResponse } from "next/server";
import { createAccessType, listAccessTypes, type AccessTypeInput } from "@/lib/accessTypeService";
import { handleAccessTypeError } from "@/lib/accessTypeHttp";
import { requireUser } from "@/lib/auth";
import { readJson } from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const actor = requireUser(request);
    return NextResponse.json({ accessTypes: listAccessTypes(actor) });
  } catch (error) {
    return handleAccessTypeError(error, "list access types");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const actor = requireUser(request);
    const created = createAccessType(actor, await readJson<AccessTypeInput>(request));
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return handleAccessTypeError(error, "create access type");
  }
}
