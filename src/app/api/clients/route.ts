import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { createClientAs, listSummariesFor } from "@/lib/clientService";
import { handleError, readJson } from "@/lib/http";
import type { ClientInput } from "@/lib/types";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    return NextResponse.json(listSummariesFor(user));
  } catch (error) {
    return handleError(error, "list clients");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const created = createClientAs(user, await readJson<ClientInput>(request));
    recordAudit(user, "client.create", "client", created.id, created.rnc);
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return handleError(error, "create client");
  }
}
