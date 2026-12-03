import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..", "..");

const SELF = path.basename(__filename);

const KEY_LITERAL = /(gsk_|nvapi-|sk-or-v1-)[A-Za-z0-9_-]{10,}/;

const KEY_ASSIGNMENT = /(GROQ_API_KEY|CARD_EXTRACTION_API_KEY|CARD_EXTRACTION_FALLBACK_API_KEY)[ \t]*=[ \t]*\S/;

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(full, found);
    } else if (/\.(ts|tsx|mjs|js|json|md|yml|yaml|sh)$/.test(entry.name) && entry.name !== SELF) found.push(full);
  }
  return found;
}

function scanned(): string[] {
  return [
    ...walk(path.join(root, "src")),
    ...walk(path.join(root, "scripts")),
    ...walk(path.join(root, "e2e")),
    path.join(root, ".env.example"),
    path.join(root, "render.yaml"),
    path.join(root, "README.md"),
  ].filter((file) => fs.existsSync(file));
}

describe("secrets", () => {
  it("never contains a Groq, NVIDIA or OpenRouter key literal", () => {
    const offenders = scanned().filter((file) => KEY_LITERAL.test(fs.readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("never assigns a value to a card reader key in the repository", () => {
    const offenders = scanned().filter((file) => KEY_ASSIGNMENT.test(fs.readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("ships an empty key and a disabled reader in the example environment", () => {
    const example = fs.readFileSync(path.join(root, ".env.example"), "utf8").replace(/\r\n/g, "\n");
    expect(example).toMatch(/^CARD_EXTRACTION_API_KEY=$/m);
    expect(example).toMatch(/^CARD_EXTRACTION_BASE_URL=$/m);
    expect(example).toMatch(/^CARD_EXTRACTION_FALLBACK_API_KEY=$/m);
    expect(example).toMatch(/^CARD_EXTRACTION_ENABLED=false$/m);
  });

  it("keeps the real environment file out of git", () => {
    const ignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
    expect(ignore).toMatch(/^\.env$/m);
  });
});
