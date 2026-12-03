import { describe, expect, it } from "vitest";
import { clearAutofilledLocalAdmin, shouldFillLocalAdmin, localAdminPresentation } from "./localAdminFill";

describe("shouldFillLocalAdmin", () => {
  it("fills an empty field", () => {
    expect(shouldFillLocalAdmin("")).toBe(true);
    expect(shouldFillLocalAdmin("   ")).toBe(true);
  });

  it("keeps a different typed value", () => {
    expect(shouldFillLocalAdmin("ADM LOCAL SANTIAGO")).toBe(false);
  });

  it("keeps an equal value", () => {
    expect(shouldFillLocalAdmin("ADM LOCAL GGC")).toBe(false);
  });
});

describe("clearAutofilledLocalAdmin", () => {
  it("clears a value still equal to the autofilled one", () => {
    expect(clearAutofilledLocalAdmin("ADM LOCAL GGC", "ADM LOCAL GGC")).toBe("");
  });

  it("keeps a user edited value", () => {
    expect(clearAutofilledLocalAdmin("ADM LOCAL GGC 2", "ADM LOCAL GGC")).toBe("ADM LOCAL GGC 2");
  });

  it("keeps the value when nothing was autofilled", () => {
    expect(clearAutofilledLocalAdmin("ADM LOCAL GGC", null)).toBe("ADM LOCAL GGC");
  });
});

describe("localAdminPresentation", () => {
  it("shows the note while the autofilled value is untouched", () => {
    expect(localAdminPresentation({ current: "ADM LOCAL GGC", autofilled: "ADM LOCAL GGC", dgii: "ADM LOCAL GGC" })).toEqual({ note: true, offer: false });
  });

  it("offers a different dgii value over a typed one", () => {
    expect(localAdminPresentation({ current: "OTRA", autofilled: null, dgii: "ADM LOCAL GGC" })).toEqual({ note: false, offer: true });
  });

  it("offers nothing for an equal typed value", () => {
    expect(localAdminPresentation({ current: "ADM LOCAL GGC", autofilled: null, dgii: "ADM LOCAL GGC" })).toEqual({ note: false, offer: false });
  });

  it("offers nothing for an empty field or missing dgii value", () => {
    expect(localAdminPresentation({ current: "", autofilled: null, dgii: "ADM LOCAL GGC" })).toEqual({ note: false, offer: false });
    expect(localAdminPresentation({ current: "OTRA", autofilled: null, dgii: null })).toEqual({ note: false, offer: false });
  });
});
