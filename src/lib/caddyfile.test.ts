import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const caddyfile = fs.readFileSync(path.resolve(__dirname, "../../Caddyfile"), "utf8");

describe("Caddyfile framing policy", () => {
  it("declares a matcher for file routes", () => {
    expect(caddyfile).toMatch(/@files\s+path\s+\/api\/files\/\*/);
  });

  it("allows same-origin framing on file routes", () => {
    expect(caddyfile).toMatch(/header\s+@files\s*\{[^}]*X-Frame-Options\s+"SAMEORIGIN"/);
    expect(caddyfile).toMatch(/header\s+@files\s*\{[^}]*Content-Security-Policy\s+"frame-ancestors 'self'"/);
  });

  it("applies DENY only outside file routes", () => {
    expect(caddyfile).toMatch(/@notfiles\s+not\s+path\s+\/api\/files\/\*/);
    expect(caddyfile).toMatch(/header\s+@notfiles\s*\{[^}]*X-Frame-Options\s+"DENY"/);
    const denyCount = (caddyfile.match(/X-Frame-Options\s+"DENY"/g) ?? []).length;
    expect(denyCount).toBe(1);
  });

  it("keeps the global security headers", () => {
    expect(caddyfile).toContain("Strict-Transport-Security");
    expect(caddyfile).toContain('X-Content-Type-Options "nosniff"');
    expect(caddyfile).toContain('Referrer-Policy "same-origin"');
  });
});
