import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAFETY_KEEP } from "./backupConfig";
import { listSafetyCopies, pruneSafetyCopies } from "./safetyService";

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "safety-service-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function makeCopy(name: string, files: Record<string, string> = {}, metadata?: string): void {
  const base = path.join(dir, "safety", name);
  fs.mkdirSync(base, { recursive: true });
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(base, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  if (metadata !== undefined) fs.writeFileSync(path.join(base, "safety.json"), metadata);
}

const OLD = "pre-import-20260101-000000";
const MID = "pre-import-20260102-000000";
const NEW = "pre-import-20260103-000000";

describe("listSafetyCopies", () => {
  it("returns an empty list when there is no safety root", () => {
    expect(listSafetyCopies(dir)).toEqual([]);
  });

  it("lists copies newest first with recursive byte totals", () => {
    makeCopy(OLD, { "accountai.db": "12345", "uploads/a.bin": "abc", "uploads/nested/b.bin": "12" });
    makeCopy(NEW, { "accountai.db": "x" });
    makeCopy(MID, {});
    expect(
      listSafetyCopies(dir).map((copy) => ({ name: copy.name, bytes: copy.bytes })),
    ).toEqual([
      { name: NEW, bytes: 1 },
      { name: MID, bytes: 0 },
      { name: OLD, bytes: 10 },
    ]);
  });

  it("ignores files and directories whose names do not match the safety pattern", () => {
    makeCopy(OLD, {});
    fs.mkdirSync(path.join(dir, "safety", "random-folder"), { recursive: true });
    fs.writeFileSync(path.join(dir, "safety", `pre-import-20260104-000000`), "not a directory");
    expect(listSafetyCopies(dir).map((copy) => copy.name)).toEqual([OLD]);
  });

  it("accepts the numeric suffix variant of safety names", () => {
    makeCopy(`${OLD}-2`, {});
    makeCopy(`${OLD}-1`, {});
    expect(listSafetyCopies(dir).map((copy) => copy.name)).toEqual([`${OLD}-2`, `${OLD}-1`]);
  });

  it("uses safety.json createdAt when it is a string", () => {
    makeCopy(OLD, {}, JSON.stringify({ createdAt: "2026-01-01T00:00:00.000Z" }));
    expect(listSafetyCopies(dir)[0]?.createdAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("falls back to the directory mtime when safety.json is missing or unusable", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    makeCopy(OLD, {});
    makeCopy(MID, {}, "{ roto");
    makeCopy(NEW, {}, JSON.stringify({ createdAt: 42 }));
    const listed = listSafetyCopies(dir);
    expect(listed).toHaveLength(3);
    for (const copy of listed) expect(Number.isNaN(Date.parse(copy.createdAt))).toBe(false);
    expect(listed[1]?.createdAt).not.toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("pruneSafetyCopies", () => {
  it("keeps the protected copy and the newest ones up to SAFETY_KEEP", () => {
    expect(SAFETY_KEEP).toBe(2);
    makeCopy(OLD, { "accountai.db": "old" });
    makeCopy(MID, { "accountai.db": "mid" });
    makeCopy(NEW, { "accountai.db": "new" });
    pruneSafetyCopies(dir, OLD);
    expect(listSafetyCopies(dir).map((copy) => copy.name)).toEqual([NEW, OLD]);
  });

  it("keeps the newest copies when the protected one is not among them", () => {
    makeCopy(OLD, {});
    makeCopy(MID, {});
    makeCopy(NEW, {});
    pruneSafetyCopies(dir, "pre-import-20251231-235959");
    expect(listSafetyCopies(dir).map((copy) => copy.name)).toEqual([NEW]);
  });

  it("respects an explicit keep count", () => {
    makeCopy(OLD, {});
    makeCopy(MID, {});
    makeCopy(NEW, {});
    pruneSafetyCopies(dir, MID, 3);
    expect(listSafetyCopies(dir)).toHaveLength(3);
    pruneSafetyCopies(dir, MID, 1);
    expect(listSafetyCopies(dir).map((copy) => copy.name)).toEqual([MID]);
  });

  it("removes nothing when fewer copies exist than keep", () => {
    makeCopy(OLD, {});
    pruneSafetyCopies(dir, OLD, 5);
    expect(listSafetyCopies(dir).map((copy) => copy.name)).toEqual([OLD]);
  });

  it("is a no-op when there is no safety root", () => {
    expect(() => pruneSafetyCopies(dir, OLD)).not.toThrow();
  });
});
