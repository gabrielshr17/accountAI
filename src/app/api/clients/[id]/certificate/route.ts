import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { CERTIFICATE_MAX_SIZE, certificateDisplayName, contentDispositionFor, validateCertificateUpload } from "@/lib/certificate";
import { assertCanManageCertificate, clearCertificateAs, getCertificateFor, ServiceError, setCertificateAs } from "@/lib/clientService";
import { readDecrypted, removeStored, saveEncrypted } from "@/lib/fileStore";
import { handleError } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

const MAX_REQUEST_BYTES = CERTIFICATE_MAX_SIZE + 64 * 1024;

async function removeQuietly(storedName: string, context: string): Promise<void> {
  try {
    await removeStored(storedName);
  } catch (error) {
    console.error(`${context}: could not remove ${storedName}`, error);
  }
}

export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    assertCanManageCertificate(user, id);
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (declaredLength > MAX_REQUEST_BYTES) throw new ServiceError("El certificado excede 1 MB", 400);
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ServiceError("Archivo requerido", 400);
    if (file.size > CERTIFICATE_MAX_SIZE) throw new ServiceError("El certificado excede 1 MB", 400);
    const data = Buffer.from(await file.arrayBuffer());
    validateCertificateUpload(file.name, file.type, data);
    const displayName = certificateDisplayName(file.name);
    const storedName = await saveEncrypted(data, displayName);
    let saved: ReturnType<typeof setCertificateAs>;
    try {
      saved = setCertificateAs(user, id, { name: displayName, size: data.length, storedName });
    } catch (error) {
      await removeQuietly(storedName, "upload certificate rollback");
      throw error;
    }
    if (saved.previous && saved.previous.storedName !== storedName) await removeQuietly(saved.previous.storedName, "replace certificate");
    recordAudit(user, "certificate.upload", "client", id, saved.previous ? `${displayName} (reemplazo)` : displayName);
    return NextResponse.json({ name: saved.current.name, size: saved.current.size, uploadedAt: saved.current.uploadedAt }, { status: 201 });
  } catch (error) {
    return handleError(error, "upload certificate");
  }
}

export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    const file = getCertificateFor(user, id);
    const data = await readDecrypted(file.storedName);
    recordAudit(user, "certificate.download", "client", id, file.name);
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": "application/x-pkcs12",
        "Content-Disposition": contentDispositionFor(file.name),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return NextResponse.json({ error: "Archivo no encontrado" }, { status: 404 });
    }
    return handleError(error, "download certificate");
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    const removed = clearCertificateAs(user, id);
    recordAudit(user, "certificate.delete", "client", id, removed.name);
    await removeQuietly(removed.storedName, "delete certificate");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleError(error, "delete certificate");
  }
}
