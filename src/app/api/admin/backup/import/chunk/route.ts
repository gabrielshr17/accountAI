import { NextRequest, NextResponse } from "next/server";
import { CHUNK_BYTES } from "@/lib/backup/backupConfig";
import { receiveChunk } from "@/lib/backup/importService";
import { backupError, backupJson, queryId, requireBackupAdmin } from "@/lib/backup/routeGuard";
import { readBodyCapped } from "@/lib/http";
import { ServiceError } from "@/lib/serviceError";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

const OFFSET = /^\d{1,16}$/;

export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    const user = requireBackupAdmin(request);
    const rawOffset = request.nextUrl.searchParams.get("offset") ?? "";
    if (!OFFSET.test(rawOffset)) throw new ServiceError("Desplazamiento inválido", 400);
    const body = await readBodyCapped(request, CHUNK_BYTES);
    return backupJson(await receiveChunk(queryId(request), user.id, Number(rawOffset), body));
  } catch (error) {
    return backupError(error, "backup import chunk");
  }
}
