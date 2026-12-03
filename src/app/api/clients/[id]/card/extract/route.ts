import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { ExtractionError, MAX_EXTRACT_BYTES, readCardWithFallback } from "@/lib/cardExtraction";
import { acquireRead, cardFallback, cardProvider, currentConfig, extractLimiter, releaseRead } from "@/lib/cardExtractionRuntime";
import { assertCanReadCard, hasSavedCardCodes, selectCardPhotoToRead, ServiceError } from "@/lib/clientService";
import { readDecrypted } from "@/lib/fileStore";
import { handleError } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

const MAX_BODY_BYTES = 256;

const UNAVAILABLE = "El servicio de lectura no está disponible ahora. Puede escribir o pegar los códigos.";

const FAILED = "No se pudo leer la tarjeta automáticamente. Puede escribir o pegar los códigos.";

const REJECTED = "El servicio rechazó la imagen. Pruebe con otra foto. Puede escribir o pegar los códigos.";

async function readReplaceFlag(request: NextRequest): Promise<boolean> {
  const invalid = new ServiceError("Cuerpo de solicitud inválido", 400);
  const text = await request.text().catch(() => {
    throw invalid;
  });
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw invalid;
  if (text.trim() === "") return false;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw invalid;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw invalid;
  const replace = (body as Record<string, unknown>).replace;
  if (replace !== undefined && typeof replace !== "boolean") throw invalid;
  return replace === true;
}

export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  let acquired: string | null = null;
  try {
    const user = requireUser(request);
    const config = currentConfig();
    if (!config.enabled) throw new ServiceError("No encontrado", 404);
    const { id } = await params;
    const replace = await readReplaceFlag(request);
    assertCanReadCard(user, id);
    if (hasSavedCardCodes(id) && !replace) {
      throw new ServiceError("La tarjeta ya tiene códigos guardados. Confirme que desea reemplazarlos para leerla de nuevo", 409);
    }
    const photo = selectCardPhotoToRead(id);
    if (!acquireRead(id)) throw new ServiceError("Ya hay una lectura en curso para este cliente", 409);
    acquired = id;
    let image: Buffer;
    try {
      image = await readDecrypted(photo.storedName);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new ServiceError("No hay imagen de la tarjeta", 404);
      throw error;
    }
    if (image.length > MAX_EXTRACT_BYTES) throw new ServiceError("La imagen es demasiado grande para leerla; cargue una versión más liviana", 400);
    const verdict = extractLimiter().check(user.id);
    if (!verdict.allowed) {
      return NextResponse.json(
        { error: "Demasiadas lecturas. Intente más tarde." },
        { status: 429, headers: { "Retry-After": String(verdict.retryAfterSeconds), "Cache-Control": "no-store" } },
      );
    }
    try {
      const draft = await readCardWithFallback({
        provider: cardProvider(config),
        model: config.model,
        image,
        mime: photo.mime,
        fallback: cardFallback(config),
        onFallback: (primary) => console.error("card extraction primary failed, trying fallback", { clientId: id, reason: primary.reason, status: primary.status }),
      });
      recordAudit(user, "card.extract", "client", id, "ok");
      return NextResponse.json(draft, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      const reason = error instanceof ExtractionError ? error.reason : "provider_error";
      const status = error instanceof ExtractionError ? error.status : undefined;
      console.error("card extraction failed", status === undefined ? { clientId: id, reason } : { clientId: id, reason, status });
      recordAudit(user, "card.extract", "client", id, reason === "invalid_output" ? "invalid_output" : "provider_error");
      const unavailable = reason === "timeout" || reason === "rate_limited_by_provider";
      const message = unavailable ? UNAVAILABLE : reason === "image_unsupported" ? REJECTED : FAILED;
      return NextResponse.json({ error: message }, { status: unavailable ? 503 : 502, headers: { "Cache-Control": "no-store" } });
    }
  } catch (error) {
    return handleError(error, "extract card");
  } finally {
    if (acquired !== null) releaseRead(acquired);
  }
}
