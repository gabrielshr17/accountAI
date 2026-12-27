import { NextResponse } from "next/server";
import { ServiceError } from "./clientService";

export function handleError(error: unknown, context: string): NextResponse {
  if (error instanceof ServiceError) {
    const headers = error.status === 503 ? { "Retry-After": "30" } : undefined;
    return NextResponse.json({ error: error.message }, { status: error.status, headers });
  }
  console.error(context, error);
  return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
}

export async function readJsonLimited<T>(request: Request, maxBytes: number): Promise<T> {
  const invalid = new ServiceError("Cuerpo de solicitud inválido", 400);
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw invalid;
  }
  if (Buffer.byteLength(text, "utf8") > maxBytes) throw invalid;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw invalid;
  }
}

export async function readBodyCapped(request: Request, maxBytes: number, message = "El fragmento excede el tamaño permitido"): Promise<Buffer> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const parts: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new ServiceError(message, 413);
      }
      parts.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError("Cuerpo de solicitud inválido", 400);
  }
  return Buffer.concat(parts);
}

export async function readFormDataCapped(request: Request, maxBytes: number, message: string): Promise<FormData> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new ServiceError(message, 413);
  const body = await readBodyCapped(request, maxBytes, message);
  try {
    return await new Request(request.url, { method: "POST", headers: { "content-type": request.headers.get("content-type") ?? "" }, body: new Uint8Array(body) }).formData();
  } catch {
    throw new ServiceError("Cuerpo de solicitud inválido", 400);
  }
}

export async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new ServiceError("Cuerpo de solicitud inválido", 400);
  }
}
