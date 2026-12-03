import fs from "node:fs";
import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import { completeExportDownload, openExportFile } from "@/lib/backup/exportService";
import { backupError, queryId, requireBackupAdmin } from "@/lib/backup/routeGuard";
import { ServiceError } from "@/lib/serviceError";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

function safeHeaderName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, "_");
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireBackupAdmin(request);
    const id = queryId(request);
    const file = openExportFile(id, user.id, Date.now());
    if (!file) throw new ServiceError("Operación no encontrada", 404);
    const source = fs.createReadStream(file.path);
    let finished = false;
    source.on("end", () => {
      finished = true;
    });
    source.on("close", () => {
      if (!finished) return;
      completeExportDownload(id).catch((error: unknown) => console.error("backup download cleanup failed", { reason: error instanceof Error ? error.name : "unknown" }));
    });
    return new NextResponse(Readable.toWeb(source) as ReadableStream<Uint8Array>, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(file.size),
        "Content-Disposition": `attachment; filename="${safeHeaderName(file.filename)}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return backupError(error, "backup download");
  }
}
