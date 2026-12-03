import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { pathToFileURL } from "node:url";
import path from "node:path";

interface HeaderEntry {
  key: string;
  value: string;
}

interface HeaderRule {
  source: string;
  headers: HeaderEntry[];
}

type Matcher = (path: string) => false | object;

const requireFromHere = createRequire(import.meta.url);
const pathToRegexp = requireFromHere("next/dist/compiled/path-to-regexp") as {
  match: (source: string) => Matcher;
};

const configUrl = pathToFileURL(path.resolve(__dirname, "../../next.config.mjs")).href;

async function loadRules(): Promise<HeaderRule[]> {
  const mod = (await import(configUrl)) as {
    default: { headers: () => Promise<HeaderRule[]> };
  };
  return mod.default.headers();
}

async function effectiveHeaders(path: string): Promise<Map<string, string[]>> {
  const rules = await loadRules();
  const values = new Map<string, string[]>();
  for (const rule of rules) {
    if (!pathToRegexp.match(rule.source)(path)) continue;
    for (const header of rule.headers) {
      values.set(header.key, [...(values.get(header.key) ?? []), header.value]);
    }
  }
  return values;
}

function resolvedValue(values: Map<string, string[]>, key: string): string | undefined {
  const list = values.get(key);
  return list ? list[list.length - 1] : undefined;
}

describe("next.config headers framing policy", () => {
  it("allows same-origin framing on file responses", async () => {
    const values = await effectiveHeaders("/api/files/x.pdf");
    expect(resolvedValue(values, "X-Frame-Options")).toBe("SAMEORIGIN");
    expect(resolvedValue(values, "Content-Security-Policy")).toContain("frame-ancestors 'self'");
  });

  it("never attaches DENY to file responses", async () => {
    const values = await effectiveHeaders("/api/files/x.pdf");
    expect(values.get("X-Frame-Options")).toEqual(["SAMEORIGIN"]);
    expect(await effectiveHeaders("/api/files")).toSatisfy(
      (v: Map<string, string[]>) => !(v.get("X-Frame-Options") ?? []).includes("DENY"),
    );
  });

  it.each(["/clients", "/login", "/", "/api/clients", "/api/filesystem", "/portals"])(
    "keeps DENY on %s",
    async (path) => {
      const values = await effectiveHeaders(path);
      expect(values.get("X-Frame-Options")).toEqual(["DENY"]);
      expect(values.get("Content-Security-Policy")).toBeUndefined();
    },
  );

  it.each(["/api/files/x.pdf", "/clients"])("keeps the base security headers on %s", async (path) => {
    const values = await effectiveHeaders(path);
    expect(resolvedValue(values, "X-Content-Type-Options")).toBe("nosniff");
    expect(resolvedValue(values, "Referrer-Policy")).toBe("same-origin");
    expect(resolvedValue(values, "Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
  });
});
