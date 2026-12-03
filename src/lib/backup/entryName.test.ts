import { describe, expect, it } from "vitest";
import { classifyEntry, foldEntryName, isValidStoredName } from "./entryName";

describe("isValidStoredName", () => {
  it("accepts uuid names with an extension", () => {
    expect(isValidStoredName("3f2b8c1e-0a52-4b2e-9d7a-1c5e8f6a7b90.png")).toBe(true);
    expect(isValidStoredName("a")).toBe(true);
    expect(isValidStoredName("A.b_c-d.pdf")).toBe(true);
  });

  it("rejects separators, traversal, hidden files and odd characters", () => {
    for (const bad of ["", ".hidden", "-x", "a/b", "a\\b", "..", "a b", "a\u0000b", "é.png", "a:b", "x".repeat(129)]) expect(isValidStoredName(bad)).toBe(false);
  });

  it("accepts exactly 128 characters", () => {
    expect(isValidStoredName("a".repeat(128))).toBe(true);
  });
});

describe("classifyEntry", () => {
  it("recognizes the three kinds of entries", () => {
    expect(classifyEntry("accountai.db")).toEqual({ kind: "db" });
    expect(classifyEntry("manifest.json")).toEqual({ kind: "manifest" });
    expect(classifyEntry("uploads/abc.png")).toEqual({ kind: "upload", storedName: "abc.png" });
  });

  it("refuses every other name", () => {
    const bad = [
      "../evil",
      "/abs",
      "uploads/../../x",
      "C:\\x",
      "uploads\\a",
      "uploads/a\u0000",
      `uploads/${"x".repeat(201)}`,
      "uploads/",
      "uploads/sub/a.png",
      "Uploads/a",
      "accountai.db-wal",
      "accountai.db-shm",
      ".env",
      "padron/x",
      "padron/padron-meta.json",
      "manifest.json/",
      "ACCOUNTAI.DB",
      "tmp/a",
      "safety/a",
      "",
      "uploads/.hidden",
    ];
    for (const name of bad) expect(classifyEntry(name), name).toBeNull();
  });
});

describe("foldEntryName", () => {
  it("folds case so duplicates that differ only by case are found", () => {
    expect(foldEntryName("uploads/A")).toBe(foldEntryName("uploads/a"));
    expect(foldEntryName("Uploads/a")).toBe(foldEntryName("uploads/a"));
  });
});
