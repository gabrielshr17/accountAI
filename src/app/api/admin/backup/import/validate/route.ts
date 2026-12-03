import { NextRequest, NextResponse } from "next/server";
import { validateImport } from "@/lib/backup/importService";
import { backupError, backupJson, owner, readBackupBody, requireBackupAdmin } from "@/lib/backup/routeGuard";
import { ServiceError } from "@/lib/serviceError";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireBackupAdmin(request);
    const body = await readBackupBody(request);
    if (typeof body.operationId !== "string") throw new ServiceError("Cuerpo de solicitud inválido", 400);
    if (body.passphrase !== undefined && typeof body.passphrase !== "string") throw new ServiceError("Cuerpo de solicitud inválido", 400);
    return backupJson(await validateImport(owner(user), body.operationId, body.passphrase), 202);
  } catch (error) {
    return backupError(error, "backup import validate");
  }
}
