import { describe, expect, it } from "vitest";
import { cleanRnc, validateRnc } from "./rnc";

describe("cleanRnc", () => {
  it("removes dashes, spaces, dots and letters", () => {
    expect(cleanRnc("402-9988776-9")).toBe("40299887769");
    expect(cleanRnc(" 1 01 01063.2 ")).toBe("101010632");
    expect(cleanRnc("abc")).toBe("");
    expect(cleanRnc("40a9988776")).toBe("409988776");
  });
  it("removes non-ascii digits and control characters", () => {
    expect(cleanRnc("１０１０１０６３２")).toBe("");
    expect(cleanRnc("101\u0000010\n632")).toBe("101010632");
  });
});

describe("validateRnc", () => {
  it("accepts exactly nine or eleven digits", () => {
    expect(validateRnc("101010632")).toBe(true);
    expect(validateRnc("40299887769")).toBe(true);
  });
  it("accepts a pasted value that cleans to nine or eleven digits", () => {
    expect(validateRnc("402-9988776-9")).toBe(true);
    expect(validateRnc("1-01-01063-2")).toBe(true);
  });
  it("applies no check digit rule", () => {
    expect(validateRnc("101010633")).toBe(true);
    expect(validateRnc("401007374")).toBe(true);
  });
  it("rejects other lengths", () => {
    for (const bad of ["", "1234", "12345678", "1234567890", "123456789012", "abc"]) expect(validateRnc(bad)).toBe(false);
  });
  it("rejects non-strings", () => {
    for (const bad of [undefined, null, 101010632, {}, []]) expect(validateRnc(bad)).toBe(false);
  });
  it("rejects a raw value longer than 64 characters even when it cleans to a valid length", () => {
    expect(validateRnc(`${"-".repeat(70)}101010632`)).toBe(false);
  });
});
