import { describe, expect, it } from "vitest";
import { MAX_LABEL_LENGTH, parseAttachmentLabel } from "./attachmentLabel";
import { ServiceError } from "./serviceError";

function rejection(raw: unknown): { message: string; status: number } {
  try {
    parseAttachmentLabel(raw);
  } catch (error) {
    if (error instanceof ServiceError) return { message: error.message, status: error.status };
    throw error;
  }
  throw new Error("expected a rejection");
}

describe("parseAttachmentLabel", () => {
  it("trims and collapses internal whitespace", () => {
    expect(parseAttachmentLabel("  Poder   notarial  ")).toBe("Poder notarial");
    expect(parseAttachmentLabel("Acta  de  asamblea")).toBe("Acta de asamblea");
  });

  it("normalizes to NFC", () => {
    expect(parseAttachmentLabel("Café")).toBe("Café");
  });

  it("accepts exactly 60 code points including accents", () => {
    const sixty = `${"ñé".repeat(29)}ab`;
    expect(Array.from(sixty)).toHaveLength(MAX_LABEL_LENGTH);
    expect(parseAttachmentLabel(sixty)).toBe(sixty);
  });

  it("counts code points, not UTF-16 units", () => {
    const emojis = "😀".repeat(MAX_LABEL_LENGTH);
    expect(parseAttachmentLabel(emojis)).toBe(emojis);
    expect(rejection("😀".repeat(MAX_LABEL_LENGTH + 1))).toEqual({ message: "El nombre del documento no puede superar 60 caracteres", status: 400 });
  });

  it("rejects missing, blank and non-string values", () => {
    expect(rejection(undefined)).toEqual({ message: "El nombre del documento es obligatorio", status: 400 });
    expect(rejection(null)).toEqual({ message: "El nombre del documento es obligatorio", status: 400 });
    expect(rejection("")).toEqual({ message: "El nombre del documento es obligatorio", status: 400 });
    expect(rejection("   ")).toEqual({ message: "El nombre del documento es obligatorio", status: 400 });
    expect(rejection(42).status).toBe(400);
    expect(rejection({}).status).toBe(400);
    expect(rejection(["a"]).status).toBe(400);
  });

  it("rejects control characters and invisible direction marks", () => {
    for (const bad of ["a\u0000b", "a\nb", "a\u0007b", "a​b", "a‏b", "a‮b", "a‪b", "a⁦b", "a⁩b", "a⁠b", "a﻿b", "a؜b"]) {
      expect(rejection(bad)).toEqual({ message: "El nombre del documento contiene caracteres no válidos", status: 400 });
    }
  });

  it("keeps markup as plain text", () => {
    expect(parseAttachmentLabel("<b>x</b>")).toBe("<b>x</b>");
  });
});
