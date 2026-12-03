import { cleanRnc, validateRnc } from "./rnc";

export interface MipymePrefillInput {
  rnc: string;
  user: string;
  handledRnc: string | null;
}

export interface MipymePrefillResult {
  user: string;
  handledRnc: string | null;
}

export function nextMipymePrefill({ rnc, user, handledRnc }: MipymePrefillInput): MipymePrefillResult {
  if (!validateRnc(rnc)) return { user, handledRnc: null };
  const cleaned = cleanRnc(rnc);
  if (handledRnc === cleaned) return { user, handledRnc };
  if (user !== "") return { user, handledRnc: cleaned };
  return { user: cleaned, handledRnc: cleaned };
}
