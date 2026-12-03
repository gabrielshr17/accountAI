import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { deleteClientAs, openClient, updateClientAs } from "@/lib/clientService";
import { removeStored } from "@/lib/fileStore";
import { handleError, readJson } from "@/lib/http";
import type { ClientInput } from "@/lib/types";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    const touch = request.nextUrl.searchParams.get("touch") === "1";
    const client = openClient(user, id, touch);
    recordAudit(user, "client.view", "client", id, client.rnc);
    return NextResponse.json(client);
  } catch (error) {
    return handleError(error, "get client");
  }
}

export async function PUT(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    const updated = updateClientAs(user, id, await readJson<ClientInput>(request));
    recordAudit(user, "client.update", "client", id, updated.rnc);
    return NextResponse.json(updated);
  } catch (error) {
    return handleError(error, "update client");
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    const storedNames = deleteClientAs(user, id);
    await Promise.all(storedNames.map((name) => removeStored(name)));
    recordAudit(user, "client.delete", "client", id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleError(error, "delete client");
  }
}
