export const CODE_COUNT = 40;

export const MIN_EXACT = 38;

export const MIN_PHOTOS = 20;

export const MIN_SHARE = 0.9;

export interface Truth {
  serial: string;
  codes: Record<string, string>;
}

export interface Reading {
  serial: string | null;
  codes: Record<string, string>;
}

export interface PhotoScore {
  exact: number;
  misses: number[];
  serial: "match" | "miss" | "unread";
}

export interface Summary {
  photos: number;
  passing: number;
  share: number;
  gate: boolean;
}

export function scorePhoto(truth: Truth, reading: Reading): PhotoScore {
  const misses: number[] = [];
  let exact = 0;
  for (let i = 1; i <= CODE_COUNT; i += 1) {
    if (reading.codes[String(i)] === truth.codes[String(i)]) exact += 1;
    else misses.push(i);
  }
  const serial = reading.serial === null ? "unread" : reading.serial === truth.serial ? "match" : "miss";
  return { exact, misses, serial };
}

export function summarize(scores: PhotoScore[]): Summary {
  const passing = scores.filter((score) => score.exact >= MIN_EXACT).length;
  const share = scores.length === 0 ? 0 : passing / scores.length;
  return { photos: scores.length, passing, share, gate: scores.length >= MIN_PHOTOS && share >= MIN_SHARE };
}

export function parseTruthFile(text: string): Record<string, Truth> {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("El archivo de verdad debe ser un objeto con una entrada por foto");
  const result: Record<string, Truth> = {};
  for (const [name, entry] of Object.entries(parsed)) {
    if (typeof entry !== "object" || entry === null) throw new Error(`Entrada inválida para ${name}`);
    const { serial, codes } = entry as Record<string, unknown>;
    if (typeof serial !== "string" || typeof codes !== "object" || codes === null || Array.isArray(codes)) throw new Error(`Entrada inválida para ${name}`);
    const clean: Record<string, string> = {};
    for (let i = 1; i <= CODE_COUNT; i += 1) {
      const code = (codes as Record<string, unknown>)[String(i)];
      if (typeof code !== "string") throw new Error(`Falta el código ${i} de ${name}`);
      clean[String(i)] = code;
    }
    result[name] = { serial, codes: clean };
  }
  return result;
}

export function parseArgs(argv: string[]): { photos: string; truth: string } | null {
  let photos: string | null = null;
  let truth: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--photos") photos = argv[i + 1] ?? null;
    if (argv[i] === "--truth") truth = argv[i + 1] ?? null;
  }
  return photos && truth ? { photos, truth } : null;
}

export function describeScore(name: string, score: PhotoScore): string {
  const misses = score.misses.length > 0 ? ` misses: ${score.misses.join(",")}` : "";
  return `${name}: exact ${score.exact}/${CODE_COUNT}, serial ${score.serial}${misses}`;
}
