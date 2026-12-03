import { ServiceError } from "./serviceError";

export const MAX_LABEL_LENGTH = 60;

const FORBIDDEN = /[\p{Cc}؜​-‏‪-‮⁠-⁯﻿]/u;

export function parseAttachmentLabel(raw: unknown): string {
  if (raw === undefined || raw === null) throw new ServiceError("El nombre del documento es obligatorio", 400);
  if (typeof raw !== "string") throw new ServiceError("El nombre del documento contiene caracteres no válidos", 400);
  const normalized = raw.normalize("NFC");
  if (FORBIDDEN.test(normalized)) throw new ServiceError("El nombre del documento contiene caracteres no válidos", 400);
  const value = normalized.replace(/\s+/gu, " ").trim();
  if (value === "") throw new ServiceError("El nombre del documento es obligatorio", 400);
  if (Array.from(value).length > MAX_LABEL_LENGTH) throw new ServiceError(`El nombre del documento no puede superar ${MAX_LABEL_LENGTH} caracteres`, 400);
  return value;
}
