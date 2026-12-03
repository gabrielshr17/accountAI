import { ServiceError } from "./clientService";

export const CERTIFICATE_MAX_SIZE = 1024 * 1024;

const EXTENSIONS: readonly string[] = [".p12", ".pfx"];
const MIME_TYPES: readonly string[] = ["application/x-pkcs12", "application/pkcs12", "application/octet-stream", ""];
const DISPLAY_NAME_LIMIT = 120;
const ASN1_SEQUENCE = 0x30;
const MIN_SIZE = 4;

export function certificateDisplayName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "").toWellFormed();
  const extension = EXTENSIONS.find((ext) => base.toLowerCase().endsWith(ext)) ?? "";
  const stem = Array.from(base.slice(0, base.length - extension.length));
  const kept = stem.slice(0, DISPLAY_NAME_LIMIT - extension.length).join("");
  return kept + base.slice(base.length - extension.length);
}

export function validateCertificateUpload(name: string, mime: string, data: Buffer): void {
  const lower = name.toLowerCase();
  if (!EXTENSIONS.some((ext) => lower.endsWith(ext)) || !MIME_TYPES.includes(mime)) {
    throw new ServiceError("Solo se permiten archivos .p12 o .pfx", 400);
  }
  if (data.length === 0) throw new ServiceError("El archivo está vacío", 400);
  if (data.length > CERTIFICATE_MAX_SIZE) throw new ServiceError("El certificado excede 1 MB", 400);
  if (data.length < MIN_SIZE || data[0] !== ASN1_SEQUENCE) throw new ServiceError("El contenido no es un certificado PKCS#12 válido", 400);
}

export function contentDispositionFor(name: string): string {
  const clean = certificateDisplayName(name).replace(/[\r\n]/g, "");
  const ascii = clean.replace(/[^A-Za-z0-9._ -]/g, "_").replace(/"/g, "_");
  const encoded = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
