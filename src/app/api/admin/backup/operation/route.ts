import { NextRequest, NextResponse } from "next/server";
import { cancelExport } from "@/lib/backup/exportService";
import { cancelImport } from "@/lib/backup/importService";
import { describeOperation, findOperation } from "@/lib/backup/operation";
import { backupError, backupJson, queryId, requireBackupAdmin } from "@/lib/backup/routeGuard";
import { ServiceError } from "@/lib/serviceError";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

const NOT_FOUND = "Operación no encontrada";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireBackupAdmin(request);
    const op = findOperation(queryId(request), user.id, Date.now());
    if (!op) throw new ServiceError(NOT_FOUND, 404);
    return backupJson(describeOperation(op));
  } catch (error) {
    return backupError(error, "backup operation");
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireBackupAdmin(request);
    const op = findOperation(queryId(request), user.id, Date.now());
    if (!op) throw new ServiceError(NOT_FOUND, 404);
    if (op.state === "applying") throw new ServiceError("La restauración está en curso y no se puede cancelar", 409);
    if (op.kind === "export") await cancelExport(op);
    else await cancelImport(op);
    return backupJson({ ok: true });
  } catch (error) {
    return backupError(error, "backup cancel");
  }
}
