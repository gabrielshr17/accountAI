import { NextRequest, NextResponse } from "next/server";
import { backupError, backupJson, requireBackupAdmin } from "@/lib/backup/routeGuard";
import { listSafetyCopies } from "@/lib/backup/safetyService";
import { getDataDir } from "@/lib/db";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    requireBackupAdmin(request);
    return backupJson(listSafetyCopies(getDataDir()));
  } catch (error) {
    return backupError(error, "backup safety list");
  }
}
