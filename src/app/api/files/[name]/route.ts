import { NextRequest, NextResponse } from "next/server";
import path from "node:path";
import { requireUser } from "@/lib/auth";
import { findAttachmentFor, ServiceError } from "@/lib/clientService";
import { readDecrypted } from "@/lib/fileStore";
import { handleError } from "@/lib/http";

interface Ctx {
  params: Promise<{ name: string }>;
}

export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { name } = await params;
    const safe = path.basename(name);
    const attachment = findAttachmentFor(user, safe);
    if (!attachment) throw new ServiceError("Archivo no encontrado", 404);
    const data = await readDecrypted(safe);
    const headers: Record<string, string> = {
      "Content-Type": attachment.mime,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    };
    const download = request.nextUrl.searchParams.get("download");
    if (download) headers["Content-Disposition"] = `attachment; filename="${download.replace(/["\r\n]/g, "")}"`;
    return new NextResponse(new Uint8Array(data), { headers });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return NextResponse.json({ error: "Archivo no encontrado" }, { status: 404 });
    }
    return handleError(error, "serve file");
  }
}
