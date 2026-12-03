import { NextRequest, NextResponse } from "next/server";
import { startImport } from "@/lib/backup/importService";
import { backupError, backupJson, owner, readBackupBody, reauthenticate, requireBackupAdmin } from "@/lib/backup/routeGuard";
import { ServiceError } from "@/lib/serviceError";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireBackupAdmin(request);
    const body = await readBackupBody(request);
    reauthenticate(request, user, body.password, "import/start");
    if (typeof body.size !== "number") throw new ServiceError("El tamaño del archivo no es válido", 400);
    return backupJson(await startImport(owner(user), body.size), 201);
  } catch (error) {
    return backupError(error, "backup import start");
  }
}
