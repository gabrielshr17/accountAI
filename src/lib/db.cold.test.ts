import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls = { count: 0 };

vi.mock("./backup/recovery", async (importOriginal) => {
  const original = await importOriginal<typeof import("./backup/recovery")>();
  return {
    ...original,
    recoverInterruptedRestore: (dir: string) => {
      calls.count += 1;
      if (calls.count === 1) throw new Error("EBUSY while restoring");
      return original.recoverInterruptedRestore(dir);
    },
  };
});

const homeDir = process.env.ACCOUNTAI_DATA_DIR ?? "";

const temps: string[] = [];

afterEach(async () => {
  const { closeDb, forgetColdStart } = await import("./db");
  closeDb();
  process.env.ACCOUNTAI_DATA_DIR = homeDir;
  forgetColdStart();
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("cold start recovery that fails", () => {
  it("does not open or seed a database and tries the recovery again on the next call", async () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "cold-retry-"));
    temps.push(data);
    const { closeDb, forgetColdStart, getDb } = await import("./db");
    closeDb();
    process.env.ACCOUNTAI_DATA_DIR = data;
    forgetColdStart();
    calls.count = 0;
    expect(() => getDb()).toThrow("EBUSY while restoring");
    expect(fs.existsSync(path.join(data, "accountai.db"))).toBe(false);
    expect(() => getDb()).not.toThrow();
    expect(calls.count).toBe(2);
  });
});
