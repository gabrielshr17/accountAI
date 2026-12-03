const DOMINICAN_PREFIXES = ["809", "829", "849"];

const EXTENSION_MARKER = /ext\.?|x|#/gi;

const MIN_DIGITS_BEFORE_EXTENSION = 7;

const EMAIL_PATTERN = /^[^@\s,;<>?&"]+@[^@\s,;<>?&"]+\.[^@\s,;<>?&"]+$/;

const MIN_INTERNATIONAL_DIGITS = 8;

const MAX_INTERNATIONAL_DIGITS = 15;

function cutExtension(text: string): string {
  for (const marker of text.matchAll(EXTENSION_MARKER)) {
    const before = text.slice(0, marker.index);
    if (before.replace(/\D/g, "").length >= MIN_DIGITS_BEFORE_EXTENSION) return before;
  }
  return text;
}

export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  const main = cutExtension(trimmed);
  const digits = main.replace(/\D/g, "");
  if (digits.length === 10 && DOMINICAN_PREFIXES.includes(digits.slice(0, 3))) return `1${digits}`;
  if (digits.length === 11 && digits.startsWith("1") && DOMINICAN_PREFIXES.includes(digits.slice(1, 4))) return digits;
  if (main.trimStart().startsWith("+") && digits.length >= MIN_INTERNATIONAL_DIGITS && digits.length <= MAX_INTERNATIONAL_DIGITS) return digits;
  return null;
}

export function normalizePhones(list: string[]): { digits: string[]; skipped: number } {
  const digits: string[] = [];
  let skipped = 0;
  for (const raw of list) {
    const normalized = normalizePhone(raw);
    if (normalized === null) skipped += 1;
    else if (!digits.includes(normalized)) digits.push(normalized);
  }
  return { digits, skipped };
}

export function isValidEmail(address: string): boolean {
  return EMAIL_PATTERN.test(address);
}

export function whatsappUrl(digits: string, message: string): string {
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function mailtoUrl(address: string, subject: string, message: string): string {
  return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
}
