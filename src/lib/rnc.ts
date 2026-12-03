export const RNC_ERROR = "RNC o cédula inválido: debe tener 9 dígitos (empresa) u 11 (cédula)";

const MAX_RAW_LENGTH = 64;

const RNC_PATTERN = /^(\d{9}|\d{11})$/;

export function cleanRnc(value: string): string {
  return value.replace(/[^0-9]/g, "");
}

export function validateRnc(value: unknown): boolean {
  if (typeof value !== "string" || value.length > MAX_RAW_LENGTH) return false;
  return RNC_PATTERN.test(cleanRnc(value));
}
