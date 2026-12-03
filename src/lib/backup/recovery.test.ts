import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARKER_FILE, clearMarker, readMarker, recoverInterruptedRestore, restoreFromSafety, sweepTmp, writeMarker, type RestoreMarker } from "./recovery";

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "recovery-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const SAFETY = "pre-import-20261016-120000";

function put(relative: string, content: string): void {
  const file = path.join(dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function read(relative: string): string | null {
  const file = path.join(dir, relative);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
}

function marker(phase: RestoreMarker["phase"]): RestoreMarker {
  return { operationId: "a".repeat(32), startedAt: "2026-10-16T12:00:00.000Z", phase, safetyName: SAFETY };
}

function crashed(phase: RestoreMarker["phase"], moved: { db: boolean; uploads: boolean; placed: boolean }): void {
  put(`safety/${SAFETY}/safety.json`, "{}");
  if (moved.db) put(`safety/${SAFETY}/accountai.db`, "OLD DB");
  if (moved.db) put(`safety/${SAFETY}/accountai.db-wal`, "OLD WAL");
  if (moved.uploads) put(`safety/${SAFETY}/uploads/old.bin`, "old upload");
  if (moved.placed) {
    put("accountai.db", "NEW DB");
    put("accountai.db-wal", "NEW WAL");
    put("accountai.db-shm", "NEW SHM");
    put("uploads/new.bin", "new upload");
  } else if (!moved.db) {
    put("accountai.db", "OLD DB");
    put("uploads/old.bin", "old upload");
  }
  writeMarker(dir, marker(phase));
}

describe("marker", () => {
  it("is written atomically and read back", () => {
    writeMarker(dir, marker("moving"));
    expect(readMarker(dir)).toEqual(marker("moving"));
    expect(fs.readdirSync(dir)).toEqual([MARKER_FILE]);
  });

  it("is absent, corrupt or cleared", () => {
    expect(readMarker(dir)).toBeNull();
    put(MARKER_FILE, "{ roto");
    expect(readMarker(dir)).toBe("corrupt");
    put(MARKER_FILE, JSON.stringify({ ...marker("moving"), safetyName: "../../etc" }));
    expect(readMarker(dir)).toBe("corrupt");
    put(MARKER_FILE, JSON.stringify({ ...marker("moving"), phase: "sideways" }));
    expect(readMarker(dir)).toBe("corrupt");
    clearMarker(dir);
    expect(readMarker(dir)).toBeNull();
  });
});

describe("restoreFromSafety", () => {
  it("puts every saved item back, replaces what is live and removes stale wal files", () => {
    crashed("placing", { db: true, uploads: true, placed: true });
    restoreFromSafety(dir, path.join(dir, "safety", SAFETY));
    expect(read("accountai.db")).toBe("OLD DB");
    expect(read("accountai.db-wal")).toBe("OLD WAL");
    expect(read("accountai.db-shm")).toBeNull();
    expect(read("uploads/old.bin")).toBe("old upload");
    expect(read("uploads/new.bin")).toBeNull();
    expect(fs.existsSync(path.join(dir, "safety", SAFETY))).toBe(false);
  });

  it("leaves untouched items alone when nothing had moved yet", () => {
    crashed("moving", { db: false, uploads: false, placed: false });
    restoreFromSafety(dir, path.join(dir, "safety", SAFETY));
    expect(read("accountai.db")).toBe("OLD DB");
    expect(read("uploads/old.bin")).toBe("old upload");
    expect(fs.existsSync(path.join(dir, "safety", SAFETY))).toBe(false);
  });

  it("is safe to run twice", () => {
    crashed("placing", { db: true, uploads: true, placed: true });
    restoreFromSafety(dir, path.join(dir, "safety", SAFETY));
    expect(() => restoreFromSafety(dir, path.join(dir, "safety", SAFETY))).not.toThrow();
    expect(read("accountai.db")).toBe("OLD DB");
  });
});

describe("recoverInterruptedRestore", () => {
  it("does nothing without a marker", () => {
    put("accountai.db", "LIVE");
    expect(recoverInterruptedRestore(dir)).toBeNull();
    expect(read("accountai.db")).toBe("LIVE");
  });

  it("rolls back a restore that stopped while moving or placing and logs it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const phase of ["moving", "placing"] as const) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      crashed(phase, { db: true, uploads: true, placed: phase === "placing" });
      expect(recoverInterruptedRestore(dir)).toEqual({ phase, rolledBack: true });
      expect(read("accountai.db")).toBe("OLD DB");
      expect(read("uploads/old.bin")).toBe("old upload");
      expect(readMarker(dir)).toBeNull();
      expect(logged).toHaveBeenCalledWith("backup restore recovered", { phase });
    }
  });

  it("only deletes the marker of a restore that had committed", () => {
    put("accountai.db", "NEW DB");
    put(`safety/${SAFETY}/accountai.db`, "OLD DB");
    writeMarker(dir, marker("committed"));
    expect(recoverInterruptedRestore(dir)).toEqual({ phase: "committed", rolledBack: false });
    expect(read("accountai.db")).toBe("NEW DB");
    expect(read(`safety/${SAFETY}/accountai.db`)).toBe("OLD DB");
    expect(readMarker(dir)).toBeNull();
  });

  it("never overwrites live data because of an unreadable marker, it only fills what is missing and quarantines the marker", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    put(`safety/pre-import-20260101-000000/accountai.db`, "OLDER");
    crashed("moving", { db: true, uploads: true, placed: true });
    put(MARKER_FILE, "{ roto");
    expect(recoverInterruptedRestore(dir)).toEqual({ phase: "moving", rolledBack: false });
    expect(read("accountai.db")).toBe("NEW DB");
    expect(read("uploads/new.bin")).toBe("new upload");
    expect(read(`safety/${SAFETY}/accountai.db`)).toBe("OLD DB");
    expect(readMarker(dir)).toBeNull();
    expect(fs.readdirSync(dir).some((name) => name.startsWith(`${MARKER_FILE}.corrupt-`))).toBe(true);
  });

  it("puts back what is missing when a mid-swap crash also left an unreadable marker", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    put(`safety/${SAFETY}/accountai.db`, "OLD DB");
    put(`safety/${SAFETY}/uploads/old.bin`, "old upload");
    put(MARKER_FILE, "{ roto");
    expect(recoverInterruptedRestore(dir)).toEqual({ phase: "moving", rolledBack: true });
    expect(read("accountai.db")).toBe("OLD DB");
    expect(read("uploads/old.bin")).toBe("old upload");
    expect(readMarker(dir)).toBeNull();
  });

  it("does nothing a second time", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    crashed("placing", { db: true, uploads: true, placed: true });
    recoverInterruptedRestore(dir);
    expect(recoverInterruptedRestore(dir)).toBeNull();
  });
});

describe("sweepTmp", () => {
  it("deletes everything under tmp and nothing else", () => {
    put("tmp/export-1.zip", "x");
    put("tmp/import-2/upload.bin", "x");
    put("uploads/keep.bin", "keep");
    put("padron/padron-1.db", "cache");
    sweepTmp(dir);
    expect(fs.existsSync(path.join(dir, "tmp"))).toBe(false);
    expect(read("uploads/keep.bin")).toBe("keep");
    expect(read("padron/padron-1.db")).toBe("cache");
  });

  it("is fine when there is no tmp folder", () => {
    expect(() => sweepTmp(dir)).not.toThrow();
  });
});
