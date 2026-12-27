import { NextRequest, NextResponse } from "next/server";
import { listAccessTypes } from "@/lib/accessTypeService";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { buildClientPdf, pdfContentDisposition, pdfFileName } from "@/lib/clientPdf";
import { buildAccessSections } from "@/lib/clientPdfData";
import { getClientForPdf, ServiceError } from "@/lib/clientService";
import { handleError } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

function wantsAccess(request: NextRequest): boolean {
  const values = request.nextUrl.searchParams.getAll("accesos");
  if (values.length === 0) return false;
  if (values.length === 1 && values[0] === "1") return true;
  throw new ServiceError("El parámetro accesos solo admite el valor 1", 400);
}

export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    const includeAccess = wantsAccess(request);
    const source = getClientForPdf(user, id, includeAccess);
    const now = new Date();
    const access = source.credentials ? buildAccessSections(source.credentials, listAccessTypes(user)) : null;
    const bytes = await buildClientPdf({ client: source.client, access, now });
    recordAudit(user, "client.export_pdf", "client", id, includeAccess ? "accesos=si" : "accesos=no");
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": pdfContentDisposition(pdfFileName(source.client.name, source.client.rnc, now, includeAccess)),
        "Content-Length": String(bytes.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return handleError(error, "export client pdf");
  }
}
