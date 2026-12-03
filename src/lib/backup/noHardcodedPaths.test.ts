import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = __dirname;

const FORBIDDEN = [/\/app\/data/, /[A-Za-z]:\\\\/, /["'`]\/(tmp|var|home|etc)\//, /["'`]\.\/data/, /process\.cwd\(\)/];

describe("backup code resolves every location through the data directory", () => {
  it("has no absolute or relative data path literal in a source file", () => {
    const sources = fs.readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
    expect(sources.length).toBeGreaterThan(5);
    const offenders = sources.filter((name) => FORBIDDEN.some((pattern) => pattern.test(fs.readFileSync(path.join(dir, name), "utf8"))));
    expect(offenders).toEqual([]);
  });

  it("builds its folders from getDataDir", () => {
    for (const name of ["exportService.ts", "importService.ts", "restoreService.ts", "safetyService.ts", "recovery.ts"]) {
      const text = fs.readFileSync(path.join(dir, name), "utf8");
      expect(/getDataDir|dataDir/.test(text), name).toBe(true);
    }
  });
});
