import { describe, expect, it } from "vitest";
import { nextMipymePrefill } from "./mipymePrefill";

describe("nextMipymePrefill", () => {
  it("prefills an empty user with the cleaned rnc", () => {
    expect(nextMipymePrefill({ rnc: "1-01-01063-2", user: "", handledRnc: null })).toEqual({ user: "101010632", handledRnc: "101010632" });
  });

  it("accepts an eleven digit cedula", () => {
    expect(nextMipymePrefill({ rnc: "00112345678", user: "", handledRnc: null }).user).toBe("00112345678");
  });

  it("never overwrites a typed user", () => {
    expect(nextMipymePrefill({ rnc: "101010632", user: "contabilidad", handledRnc: null })).toEqual({ user: "contabilidad", handledRnc: "101010632" });
  });

  it("does not refill after the user cleared it for the same rnc", () => {
    expect(nextMipymePrefill({ rnc: "101010632", user: "", handledRnc: "101010632" })).toEqual({ user: "", handledRnc: "101010632" });
  });

  it("prefills again once the rnc changes", () => {
    expect(nextMipymePrefill({ rnc: "131098193", user: "", handledRnc: "101010632" })).toEqual({ user: "131098193", handledRnc: "131098193" });
  });

  it("does nothing for an invalid rnc and forgets the handled one", () => {
    expect(nextMipymePrefill({ rnc: "12345", user: "", handledRnc: "101010632" })).toEqual({ user: "", handledRnc: null });
    expect(nextMipymePrefill({ rnc: "", user: "abc", handledRnc: null })).toEqual({ user: "abc", handledRnc: null });
  });
});
