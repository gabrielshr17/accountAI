import type { LocalAdminLookup } from "../types";

export type ConsultaResult = LocalAdminLookup;

export const MAX_LOCAL_ADMIN_LENGTH = 120;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  ntilde: "ñ",
  Ntilde: "Ñ",
  uuml: "ü",
  Uuml: "Ü",
};

const INFO_PATTERN = /<span[^>]*id="cphMain_lblInformacion"[^>]*>([\s\S]*?)<\/span>/i;
const ROW_PATTERN = /<td[^>]*>\s*(?:<[^>]+>\s*)*Administraci(?:o|&#243;|&#xF3;|&oacute;|ó)n\s+Local\s*(?:<\/?[^>]+>\s*)*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/i;
const NOT_FOUND_PATTERN = /no se encuentra inscrit/i;

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match: string, body: string) => {
    if (body.startsWith("#")) {
      const isHex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return match;
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body] ?? match;
  });
}

function clean(raw: string): string {
  const withoutTags = raw.replace(/<[^>]*>/g, " ");
  return decodeEntities(withoutTags).replace(/\s+/g, " ").trim();
}

export function parseConsultaHtml(html: string): ConsultaResult {
  const info = INFO_PATTERN.exec(html);
  if (info) {
    const message = clean(info[1]);
    if (NOT_FOUND_PATTERN.test(message)) return { state: "not_found" };
    if (message) return { state: "unavailable" };
  }
  const row = ROW_PATTERN.exec(html);
  if (row) {
    const value = clean(row[1]).slice(0, MAX_LOCAL_ADMIN_LENGTH).trim();
    return value ? { state: "found", localAdmin: value } : { state: "no_local_admin" };
  }
  return { state: "unavailable" };
}
