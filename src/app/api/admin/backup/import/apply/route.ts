import { NextRequest, NextResponse } from "next/server";
import { applyImport } from "@/lib/backup/restoreService";
import { backupError, backupJson, owner, readBackupBody, reauthenticate, requireBackupAdmin } from "@/lib/backup/routeGuard";
import { ServiceError } from "@/lib/serviceError";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireBackupAdmin(request);
    const body = await readBackupBody(request);
    if (typeof body.operationId !== "string") throw new ServiceError("Operación no encontrada", 404);
    const result = await applyImport(owner(user), body.operationId, {
      confirmation: body.confirmation,
      acknowledgeAdminChange: body.acknowledgeAdminChange,
      authorize: () => reauthenticate(request, user, body.password, "import/apply"),
    });
    return backupJson(result);
  } catch (error) {
    return backupError(error, "backup import apply");
  }
}
