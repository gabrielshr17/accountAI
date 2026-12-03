import { describe, expect, it } from "vitest";
import { fieldInputProps, getCustomValue, setCustomValue } from "./customAccess";

describe("getCustomValue", () => {
  it("returns empty string when custom is undefined", () => {
    expect(getCustomValue(undefined, "t1", "k")).toBe("");
  });
  it("returns empty string for unknown type or key", () => {
    expect(getCustomValue({ t1: { k: "v" } }, "t2", "k")).toBe("");
    expect(getCustomValue({ t1: { k: "v" } }, "t1", "x")).toBe("");
  });
  it("returns the stored value", () => {
    expect(getCustomValue({ t1: { k: "v" } }, "t1", "k")).toBe("v");
  });
});

describe("setCustomValue", () => {
  it("creates the type bucket without mutating the input", () => {
    const original: Record<string, Record<string, string>> = { t1: { a: "1" } };
    const next = setCustomValue(original, "t2", "b", "2");
    expect(next).toEqual({ t1: { a: "1" }, t2: { b: "2" } });
    expect(original).toEqual({ t1: { a: "1" } });
  });
  it("updates one key and keeps siblings", () => {
    const next = setCustomValue({ t1: { a: "1", b: "2" } }, "t1", "a", "9");
    expect(next).toEqual({ t1: { a: "9", b: "2" } });
  });
  it("works from undefined", () => {
    expect(setCustomValue(undefined, "t1", "a", "x")).toEqual({ t1: { a: "x" } });
  });
  it("keeps an explicit empty string", () => {
    expect(setCustomValue({ t1: { a: "1" } }, "t1", "a", "")).toEqual({ t1: { a: "" } });
  });
});

describe("fieldInputProps", () => {
  it("maps each kind", () => {
    expect(fieldInputProps("text")).toEqual({ secret: false, type: "text", inputMode: "text" });
    expect(fieldInputProps("secret")).toEqual({ secret: true, type: "text", inputMode: "text" });
    expect(fieldInputProps("email")).toEqual({ secret: false, type: "email", inputMode: "email" });
    expect(fieldInputProps("phone")).toEqual({ secret: false, type: "tel", inputMode: "tel" });
    expect(fieldInputProps("url")).toEqual({ secret: false, type: "url", inputMode: "url" });
  });
});
