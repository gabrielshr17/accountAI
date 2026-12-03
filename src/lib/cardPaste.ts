import { CARD_CODE_COUNT } from "./cardCodes";

export interface CardPasteResult {
  serial: string | null;
  codes: Record<string, string>;
  recognized: number;
  ignoredIndexes: number[];
  duplicateIndexes: number[];
  sequential: boolean;
}

export const MAX_PASTE_LENGTH = 4000;

const SERIAL_PATTERN = /serial\s*(?:n(?:o|º|°|úm(?:ero)?)?\.?)?\s*[:#]?\s*(\d{6,20})(?!\d)/i;

const ENTRY_PATTERN = /(?<!\d)(\d{1,2})\s*[.:)=-]\s*(\d{1,12})(?!\d)/g;

const BARE_TOKEN = /^\d{3,8}$/;

function emptyResult(): CardPasteResult {
  return { serial: null, codes: {}, recognized: 0, ignoredIndexes: [], duplicateIndexes: [], sequential: false };
}

export function parseCardPaste(text: string): CardPasteResult {
  if (text.length > MAX_PASTE_LENGTH) return emptyResult();
  let rest = text.replace(/\s+/g, " ").trim();
  const result = emptyResult();
  const serialMatch = SERIAL_PATTERN.exec(rest);
  if (serialMatch) {
    result.serial = serialMatch[1] ?? null;
    rest = rest.replace(serialMatch[0], " ");
  }
  let matched = 0;
  for (const entry of rest.matchAll(ENTRY_PATTERN)) {
    matched += 1;
    const index = Number(entry[1]);
    const code = entry[2] ?? "";
    if (index < 1 || index > CARD_CODE_COUNT) {
      result.ignoredIndexes.push(index);
      continue;
    }
    const key = String(index);
    if (key in result.codes) {
      if (!result.duplicateIndexes.includes(index)) result.duplicateIndexes.push(index);
      continue;
    }
    result.codes[key] = code;
  }
  if (matched === 0) {
    const tokens = rest.split(" ").filter((token) => token !== "");
    if (tokens.length === CARD_CODE_COUNT && tokens.every((token) => BARE_TOKEN.test(token))) {
      tokens.forEach((token, i) => (result.codes[String(i + 1)] = token));
      result.sequential = true;
    }
  }
  result.recognized = Object.keys(result.codes).length;
  return result;
}
