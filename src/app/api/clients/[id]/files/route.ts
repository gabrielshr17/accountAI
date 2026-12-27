import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { parseAttachmentLabel } from "@/lib/attachmentLabel";
import {
  addAttachment,
  assertCanDeleteFiles,
  assertCanHandleAttachment,
  assertCanHandleKind,
  assertCanManageFiles,
  removeAttachment,
  renameAttachment,
  ServiceError,
} from "@/lib/clientService";
import { removeStored, saveEncrypted } from "@/lib/fileStore";
import { handleError, readFormDataCapped, readJsonLimited } from "@/lib/http";
import type { AttachmentKind } from "@/lib/types";

interface Ctx {
  params: Promise<{ id: string }>;
}

const MAX_SIZE = 25 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_SIZE + 1024 * 1024;
const MAX_RENAME_BODY_BYTES = 1024;
const ALLOWED = ["image/jpeg", "image/png", "application/pdf"];
const KINDS: AttachmentKind[] = ["contrato", "fachada", "propuesta", "tarjeta", "anexo", "otro"];

function matchesSignature(mime: string, data: Buffer): boolean {
  if (mime === "application/pdf") return data.subarray(0, 4).toString("latin1") === "%PDF";
  if (mime === "image/png") return data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return data[0] === 0xff && data[1] === 0xd8;
}

export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    assertCanManageFiles(user, id);
    const form = await readFormDataCapped(request, MAX_REQUEST_BYTES, "El archivo excede 25MB");
    const file = form.get("file");
    const kindRaw = String(form.get("kind") ?? "anexo") as AttachmentKind;
    const kind = KINDS.includes(kindRaw) ? kindRaw : "anexo";
    assertCanHandleKind(user, kind);
    const labelRaw = form.get("label");
    const label = kind === "otro" || (typeof labelRaw === "string" && labelRaw !== "") ? parseAttachmentLabel(labelRaw) : undefined;
    if (!(file instanceof File)) throw new ServiceError("Archivo requerido", 400);
    if (!ALLOWED.includes(file.type)) throw new ServiceError("Solo JPG, PNG o PDF", 400);
    if (file.size > MAX_SIZE) throw new ServiceError("El archivo excede 25MB", 400);
    const data = Buffer.from(await file.arrayBuffer());
    if (!matchesSignature(file.type, data)) throw new ServiceError("El contenido no coincide con el tipo de archivo", 400);
    const storedName = await saveEncrypted(data, file.name);
    try {
      const created = addAttachment(id, { kind, label, name: file.name, description: "", mime: file.type, size: file.size, storedName });
      recordAudit(user, "file.upload", "client", id, label ? `${file.name} (${label})` : file.name);
      return NextResponse.json(created, { status: 201 });
    } catch (error) {
      await removeStored(storedName);
      throw error;
    }
  } catch (error) {
    return handleError(error, "upload file");
  }
}

export async function PUT(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    assertCanManageFiles(user, id);
    const attachmentId = request.nextUrl.searchParams.get("attachmentId");
    if (!attachmentId) throw new ServiceError("attachmentId requerido", 400);
    assertCanHandleAttachment(user, id, attachmentId);
    const body = await readJsonLimited<unknown>(request, MAX_RENAME_BODY_BYTES);
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new ServiceError("Cuerpo de solicitud inválido", 400);
    const { attachment, previousTitle } = renameAttachment(id, attachmentId, (body as Record<string, unknown>).label);
    recordAudit(user, "file.rename", "client", id, `${attachment.name}: ${previousTitle} -> ${attachment.label}`);
    return NextResponse.json(attachment);
  } catch (error) {
    return handleError(error, "rename file");
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    assertCanDeleteFiles(user, id);
    const attachmentId = request.nextUrl.searchParams.get("attachmentId");
    if (!attachmentId) throw new ServiceError("attachmentId requerido", 400);
    assertCanHandleAttachment(user, id, attachmentId);
    const removed = removeAttachment(id, attachmentId);
    if (removed) await removeStored(removed.storedName);
    recordAudit(user, "file.delete", "client", id, removed?.name);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleError(error, "delete file");
  }
}
