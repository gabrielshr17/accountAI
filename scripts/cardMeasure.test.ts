import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeScore, parseArgs, parseTruthFile, scorePhoto, summarize, type PhotoScore, type Truth } from "./cardMeasure";

function codes(overrides: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 1; i <= 40; i += 1) out[String(i)] = String(10000 + i * 7);
  return { ...out, ...overrides };
}

const TRUTH: Truth = { serial: "0000001191458", codes: codes() };

describe("scorePhoto", () => {
  it("counts exact codes and lists only the indexes that missed", () => {
    const score = scorePhoto(TRUTH, { serial: "0000001191458", codes: codes({ "7": "99999", "40": "3682" }) });
    expect(score).toEqual({ exact: 38, misses: [7, 40], serial: "match" });
  });

  it("treats an absent code as a miss", () => {
    const partial = codes();
    delete partial["12"];
    expect(scorePhoto(TRUTH, { serial: null, codes: partial })).toEqual({ exact: 39, misses: [12], serial: "unread" });
  });

  it("separates a wrong serial from a missing one", () => {
    expect(scorePhoto(TRUTH, { serial: "000001191458", codes: codes() }).serial).toBe("miss");
    expect(scorePhoto(TRUTH, { serial: null, codes: codes() }).serial).toBe("unread");
  });

  it("never puts values in the printed line", () => {
    const line = describeScore("foto1.png", scorePhoto(TRUTH, { serial: "123", codes: codes({ "3": "77777" }) }));
    expect(line).toBe("foto1.png: exact 39/40, serial miss misses: 3");
    expect(line).not.toContain("77777");
    expect(line).not.toContain("0000001191458");
  });
});

describe("summarize", () => {
  const good: PhotoScore = { exact: 40, misses: [], serial: "match" };
  const edge: PhotoScore = { exact: 38, misses: [1, 2], serial: "miss" };
  const bad: PhotoScore = { exact: 37, misses: [1, 2, 3], serial: "match" };

  it("passes with at least 20 photos and 90% reaching 38 exact", () => {
    const scores = [...Array.from({ length: 18 }, () => good), edge, bad];
    expect(summarize(scores)).toEqual({ photos: 20, passing: 19, share: 0.95, gate: true });
  });

  it("passes at exactly 90%", () => {
    const scores = [...Array.from({ length: 18 }, () => edge), bad, bad];
    expect(summarize(scores)).toMatchObject({ passing: 18, share: 0.9, gate: true });
  });

  it("fails below 90%", () => {
    const scores = [...Array.from({ length: 17 }, () => good), bad, bad, bad];
    expect(summarize(scores)).toMatchObject({ passing: 17, gate: false });
  });

  it("fails with fewer than 20 photos however good they are", () => {
    expect(summarize(Array.from({ length: 19 }, () => good))).toMatchObject({ share: 1, gate: false });
  });

  it("fails with no photos", () => {
    expect(summarize([])).toEqual({ photos: 0, passing: 0, share: 0, gate: false });
  });
});

describe("parseTruthFile", () => {
  it("reads one entry per photo", () => {
    const parsed = parseTruthFile(JSON.stringify({ "a.png": TRUTH, "b.jpg": { serial: "1", codes: codes() } }));
    expect(Object.keys(parsed)).toEqual(["a.png", "b.jpg"]);
    expect(parsed["a.png"]?.codes["40"]).toBe("10280");
  });

  it("rejects malformed files", () => {
    expect(() => parseTruthFile("[]")).toThrow();
    expect(() => parseTruthFile("not json")).toThrow();
    expect(() => parseTruthFile(JSON.stringify({ "a.png": { serial: 5, codes: codes() } }))).toThrow();
    const missing = codes();
    delete missing["9"];
    expect(() => parseTruthFile(JSON.stringify({ "a.png": { serial: "1", codes: missing } }))).toThrow(/código 9/);
  });
});

describe("parseArgs", () => {
  it("needs both options", () => {
    expect(parseArgs(["--photos", "fotos", "--truth", "verdad.json"])).toEqual({ photos: "fotos", truth: "verdad.json" });
    expect(parseArgs(["--photos", "fotos"])).toBeNull();
    expect(parseArgs([])).toBeNull();
  });
});

describe("the measuring script", () => {
  it("is not imported by anything under src or the app bundle", () => {
    const root = path.resolve(__dirname, "..", "src");
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name) && /measure-card-extraction|cardMeasure/.test(fs.readFileSync(full, "utf8"))) offenders.push(full);
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
