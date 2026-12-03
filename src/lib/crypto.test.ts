import { describe, expect, it } from "vitest";
import { decryptBuffer, decryptText, encryptBuffer, encryptText, hashPassword, isEncrypted, verifyPassword } from "./crypto";

describe("crypto", () => {
  it("round-trips text and hides the plaintext", () => {
    const encrypted = encryptText("Clave-Secreta-123");
    expect(isEncrypted(encrypted)).toBe(true);
    expect(encrypted).not.toContain("Clave-Secreta-123");
    expect(decryptText(encrypted)).toBe("Clave-Secreta-123");
  });

  it("produces different ciphertexts for the same input", () => {
    expect(encryptText("same")).not.toBe(encryptText("same"));
  });

  it("rejects tampered ciphertext", () => {
    const payload = encryptBuffer(Buffer.from("payload"));
    payload[payload.length - 1] ^= 0xff;
    expect(() => decryptBuffer(payload)).toThrow();
  });

  it("refuses to work without a strong key", () => {
    const original = process.env.DATA_ENCRYPTION_KEY;
    process.env.DATA_ENCRYPTION_KEY = "short";
    expect(() => encryptText("x")).toThrow(/DATA_ENCRYPTION_KEY/);
    process.env.DATA_ENCRYPTION_KEY = original;
  });

  it("hashes and verifies passwords", () => {
    const hash = hashPassword("Correct-Horse-1");
    expect(verifyPassword("Correct-Horse-1", hash)).toBe(true);
    expect(verifyPassword("wrong", hash)).toBe(false);
    expect(verifyPassword("anything", "not-a-hash")).toBe(false);
  });
});
