import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { createUser, listUsers, requireUser } from "@/lib/auth";
import { handleError, readJson } from "@/lib/http";
import type { Permissions, UserRole } from "@/lib/types";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    requireUser(request, "admin");
    return NextResponse.json(listUsers());
  } catch (error) {
    return handleError(error, "list users");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const actor = requireUser(request, "admin");
    const body = await readJson<{
      email?: string;
      name?: string;
      role?: UserRole;
      password?: string;
      allClients?: boolean;
      permissions?: Partial<Permissions>;
      clientIds?: string[];
    }>(request);
    const created = createUser(body.email ?? "", body.name ?? "", body.role ?? "accountant", body.password ?? "", {
      allClients: body.allClients,
      permissions: body.permissions,
      clientIds: body.clientIds,
    });
    recordAudit(actor, "user.create", "user", created.id, created.email);
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return handleError(error, "create user");
  }
}
