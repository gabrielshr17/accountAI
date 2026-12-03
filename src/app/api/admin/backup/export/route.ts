import { NextRequest, NextResponse } from "next/server";
import { startExport } from "@/lib/backup/exportService";
import { backupError, backupJson, owner, readBackupBody, reauthenticate, requireBackupAdmin } from "@/lib/backup/routeGuard";
import { ServiceError } from "@/lib/serviceError";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireBackupAdmin(request);
    const body = await readBackupBody(request);
    reauthenticate(request, user, body.password, "export");
    if (body.passphrase !== undefined && typeof body.passphrase !== "string") throw new ServiceError("Cuerpo de solicitud inválido", 400);
    const { operationId } = await startExport(owner(user), { passphrase: body.passphrase });
    return backupJson({ operationId }, 202);
  } catch (error) {
    return backupError(error, "backup export");
  }
}
