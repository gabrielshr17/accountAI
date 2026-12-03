import { describe, expect, it } from "vitest";
import { CARD_CODE_COUNT, CARD_COLUMNS, CARD_ROWS, emptyCardCodes, validateCard } from "./cardCodes";

function fullCodes(overrides: Record<string, string> = {}): Record<string, string> {
  const codes: Record<string, string> = {};
  for (let i = 1; i <= CARD_CODE_COUNT; i += 1) codes[String(i)] = String(10000 + i * 7);
  return { ...codes, ...overrides };
}

describe("card layout", () => {
  it("prints the 40 codes as 4 columns of 10 rows", () => {
    expect(CARD_COLUMNS).toBe(4);
    expect(CARD_ROWS).toBe(10);
    expect(CARD_COLUMNS * CARD_ROWS).toBe(CARD_CODE_COUNT);
  });
});

describe("validateCard", () => {
  it("accepts a clean card", () => {
    const result = validateCard({ serial: "0000001191458", codes: fullCodes() });
    expect(result).toEqual({ valid: true, flags: {}, serialError: null });
  });

  it("flags a code that is not five digits as length and still valid", () => {
    const result = validateCard({ serial: "0000001191458", codes: fullCodes({ "40": "3682" }) });
    expect(result.flags).toEqual({ "40": "length" });
    expect(result.valid).toBe(true);
  });

  it("flags missing and blank codes as empty and invalid card", () => {
    const codes = fullCodes({ "5": "   " });
    delete codes["6"];
    const result = validateCard({ serial: "0000001191458", codes });
    expect(result.flags).toMatchObject({ "5": "empty", "6": "empty" });
    expect(result.valid).toBe(false);
  });

  it("flags non digits and out of range lengths as invalid", () => {
    const result = validateCard({ serial: "0000001191458", codes: fullCodes({ "1": "08O40", "2": "12", "3": "123456789" }) });
    expect(result.flags).toMatchObject({ "1": "invalid", "2": "invalid", "3": "invalid" });
    expect(result.valid).toBe(false);
  });

  it("accepts three to eight digits as saveable", () => {
    const result = validateCard({ serial: "0000001191458", codes: fullCodes({ "1": "123", "2": "12345678" }) });
    expect(result.flags).toMatchObject({ "1": "length", "2": "length" });
    expect(result.valid).toBe(true);
  });

  it("marks repeated values as duplicate without blocking", () => {
    const result = validateCard({ serial: "0000001191458", codes: fullCodes({ "2": "10007" }) });
    expect(result.flags).toEqual({ "1": "duplicate", "2": "duplicate" });
    expect(result.valid).toBe(true);
  });

  it("rejects a serial that is short, long or has letters", () => {
    for (const serial of ["12345", "123456789012345678901", "00000A1191458", "", " 0000001191458"]) {
      const result = validateCard({ serial, codes: fullCodes() });
      expect(result.serialError).not.toBeNull();
      expect(result.valid).toBe(false);
    }
  });

  it("accepts serials of 6 to 20 digits", () => {
    for (const serial of ["123456", "12345678901234567890"]) expect(validateCard({ serial, codes: fullCodes() }).serialError).toBeNull();
  });

  it("starts with no codes", () => {
    const codes = emptyCardCodes();
    expect(Object.keys(codes)).toHaveLength(0);
    expect(validateCard({ serial: "", codes }).valid).toBe(false);
  });
});
