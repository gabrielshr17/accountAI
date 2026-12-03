import { ServiceError } from "./serviceError";

export const CARD_CODE_COUNT = 40;

export const CARD_COLUMNS = 4;

export const CARD_ROWS = CARD_CODE_COUNT / CARD_COLUMNS;

export const STANDARD_CODE_LENGTH = 5;

const SERIAL_PATTERN = /^\d{6,20}$/;

const CODE_PATTERN = /^\d{3,8}$/;

export type CardFlag = "empty" | "length" | "invalid" | "duplicate";

export interface CardDraft {
  serial: string;
  codes: Record<string, string>;
}

export interface CardValidation {
  valid: boolean;
  flags: Record<string, CardFlag>;
  serialError: string | null;
}

export function parseCardInput(body: unknown): CardDraft {
  const invalid = (): ServiceError => new ServiceError("Tarjeta inválida: la serie debe tener 6 a 20 dígitos y los 40 códigos de 3 a 8 dígitos", 400);
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw invalid();
  const { serial, codes } = body as Record<string, unknown>;
  if (typeof serial !== "string" || !SERIAL_PATTERN.test(serial)) throw invalid();
  if (typeof codes !== "object" || codes === null || Array.isArray(codes)) throw invalid();
  const entries = Object.entries(codes as Record<string, unknown>);
  if (entries.length !== CARD_CODE_COUNT) throw invalid();
  const clean: Record<string, string> = {};
  for (let i = 1; i <= CARD_CODE_COUNT; i += 1) {
    const value = (codes as Record<string, unknown>)[String(i)];
    if (typeof value !== "string" || !CODE_PATTERN.test(value)) throw invalid();
    clean[String(i)] = value;
  }
  return { serial, codes: clean };
}

export function emptyCardCodes(): Record<string, string> {
  return {};
}

export function isValidSerial(serial: string): boolean {
  return SERIAL_PATTERN.test(serial);
}

export function isSaveableCode(code: string): boolean {
  return CODE_PATTERN.test(code);
}

function baseFlag(code: string | undefined): CardFlag | null {
  if (code === undefined || code.trim() === "") return "empty";
  if (!CODE_PATTERN.test(code)) return "invalid";
  if (code.length !== STANDARD_CODE_LENGTH) return "length";
  return null;
}

export function validateCard(card: CardDraft): CardValidation {
  const flags: Record<string, CardFlag> = {};
  const counts = new Map<string, number>();
  for (let i = 1; i <= CARD_CODE_COUNT; i += 1) {
    const code = card.codes[String(i)];
    if (code !== undefined && CODE_PATTERN.test(code)) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  let blocking = false;
  for (let i = 1; i <= CARD_CODE_COUNT; i += 1) {
    const key = String(i);
    const code = card.codes[key];
    const flag = baseFlag(code) ?? ((counts.get(code ?? "") ?? 0) > 1 ? "duplicate" : null);
    if (flag === null) continue;
    flags[key] = flag;
    if (flag === "empty" || flag === "invalid") blocking = true;
  }
  const serialError = isValidSerial(card.serial) ? null : "La serie debe tener entre 6 y 20 dígitos";
  return { valid: serialError === null && !blocking, flags, serialError };
}
