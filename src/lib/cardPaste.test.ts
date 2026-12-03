import { describe, expect, it } from "vitest";
import { parseCardPaste } from "./cardPaste";

const COLUMNS: string[][] = [
  ["08940", "07226", "34672", "21238", "07081", "36997", "17072", "08213", "18871", "30541"],
  ["20658", "16372", "19389", "36676", "22214", "18491", "24471", "20890", "12641", "13575"],
  ["11363", "33998", "10428", "26534", "22076", "16285", "20804", "14016", "18396", "22953"],
  ["30318", "17088", "07946", "23138", "33287", "10907", "34209", "13820", "15283", "3682"],
];

const SERIAL = "0000001191458";

const EXPECTED: Record<string, string> = {};
COLUMNS.forEach((column, c) => column.forEach((code, r) => (EXPECTED[String(c * 10 + r + 1)] = code)));

type Format = (index: number, code: string) => string;

function lines(format: Format, joiner: string): string {
  return Array.from({ length: 40 }, (_, i) => format(i + 1, EXPECTED[String(i + 1)]!)).join(joiner);
}

function photoLayout(format: Format): string {
  const rows: string[] = [];
  for (let r = 0; r < 10; r += 1) rows.push([0, 1, 2, 3].map((c) => format(c * 10 + r + 1, COLUMNS[c]![r]!)).join("   "));
  return rows.join("\n");
}

describe("parseCardPaste", () => {
  const dot: Format = (i, c) => `${i}.${c}`;

  it("reads one entry per line", () => {
    const result = parseCardPaste(`Serial No. ${SERIAL}\n${lines(dot, "\n")}`);
    expect(result.serial).toBe(SERIAL);
    expect(result.codes).toEqual(EXPECTED);
    expect(result.recognized).toBe(40);
    expect(result.ignoredIndexes).toEqual([]);
    expect(result.duplicateIndexes).toEqual([]);
    expect(result.sequential).toBe(false);
  });

  it("keeps leading zeros and the four digit code", () => {
    const result = parseCardPaste(lines(dot, "\n"));
    expect(result.codes["1"]).toBe("08940");
    expect(result.codes["10"]).toBe("30541");
    expect(result.codes["40"]).toBe("3682");
  });

  it("reads everything on one line", () => {
    expect(parseCardPaste(lines(dot, " ")).codes).toEqual(EXPECTED);
  });

  it("reads the column order of the photo", () => {
    const result = parseCardPaste(`Serial No. ${SERIAL}\n${photoLayout(dot)}`);
    expect(result.serial).toBe(SERIAL);
    expect(result.codes).toEqual(EXPECTED);
  });

  it("accepts each separator style", () => {
    const styles: Format[] = [(i, c) => `${i}. ${c}`, (i, c) => `${i}:${c}`, (i, c) => `${i}) ${c}`, (i, c) => `${i}-${c}`, (i, c) => `${i}=${c}`];
    for (const style of styles) expect(parseCardPaste(lines(style, "\n")).codes).toEqual(EXPECTED);
  });

  it("accepts commas, semicolons and pipes between entries", () => {
    expect(parseCardPaste(lines(dot, ", ")).codes).toEqual(EXPECTED);
    expect(parseCardPaste(lines(dot, "; ")).codes).toEqual(EXPECTED);
    expect(parseCardPaste(lines(dot, " | ")).codes).toEqual(EXPECTED);
  });

  it("accepts a leading zero on the index", () => {
    expect(parseCardPaste("01.08940 02.07226").codes).toEqual({ "1": "08940", "2": "07226" });
  });

  it("reads the serial only when it is labelled", () => {
    expect(parseCardPaste(`SERIAL NO: ${SERIAL}\n1.08940`).serial).toBe(SERIAL);
    expect(parseCardPaste(`Serial No. ${SERIAL}`).serial).toBe(SERIAL);
    expect(parseCardPaste(`serial #${SERIAL}`).serial).toBe(SERIAL);
    expect(parseCardPaste(`Serial nº ${SERIAL}`).serial).toBe(SERIAL);
    expect(parseCardPaste(`Serie ${SERIAL}\n1.08940`).serial).toBeNull();
    expect(parseCardPaste(`${SERIAL}\n1.08940`).serial).toBeNull();
  });

  it("does not turn serial digits into entries", () => {
    const result = parseCardPaste(`Serial No. ${SERIAL}\n1.08940`);
    expect(result.codes).toEqual({ "1": "08940" });
    expect(result.recognized).toBe(1);
  });

  it("drops indexes outside 1 to 40", () => {
    const result = parseCardPaste("0.11111 41.22222 1.33333 40.44444");
    expect(result.codes).toEqual({ "1": "33333", "40": "44444" });
    expect(result.ignoredIndexes).toEqual([0, 41]);
    expect(result.recognized).toBe(2);
  });

  it("keeps the first of a repeated index", () => {
    const result = parseCardPaste("1.11111 2.22222 1.99999");
    expect(result.codes).toEqual({ "1": "11111", "2": "22222" });
    expect(result.duplicateIndexes).toEqual([1]);
  });

  it("returns an empty result for empty, digitless and oversized text", () => {
    const empty = { serial: null, codes: {}, recognized: 0, ignoredIndexes: [], duplicateIndexes: [], sequential: false };
    expect(parseCardPaste("")).toEqual(empty);
    expect(parseCardPaste("sin números aquí")).toEqual(empty);
    expect(parseCardPaste("1.08940 ".repeat(600))).toEqual(empty);
  });

  it("fills 1 to 40 in order from 40 bare tokens", () => {
    const tokens = Array.from({ length: 40 }, (_, i) => EXPECTED[String(i + 1)]!).join(" ");
    const result = parseCardPaste(tokens);
    expect(result.codes).toEqual(EXPECTED);
    expect(result.sequential).toBe(true);
    expect(result.recognized).toBe(40);
  });

  it("does not use the bare fallback for any other count", () => {
    const tokens = Array.from({ length: 39 }, (_, i) => EXPECTED[String(i + 1)]!).join(" ");
    expect(parseCardPaste(tokens).recognized).toBe(0);
  });

  it("returns only the recognized entries when fewer than 40 are present", () => {
    const result = parseCardPaste("3.34672 7.17072");
    expect(result.recognized).toBe(2);
    expect(Object.keys(result.codes)).toEqual(["3", "7"]);
  });

  it("never converts letters into digits", () => {
    const result = parseCardPaste("1.08O40");
    expect(result.codes).toEqual({ "1": "08" });
    expect(result.codes["1"]).not.toBe("08040");
  });

  it("collapses non-breaking spaces and tabs", () => {
    const result = parseCardPaste("1.08940 2.07226\t3.34672");
    expect(result.recognized).toBe(3);
  });
});
