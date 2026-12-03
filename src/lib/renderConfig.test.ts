import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..", "..");

const render = fs.readFileSync(path.join(root, "render.yaml"), "utf8").replace(/\r\n/g, "\n");

describe("render.yaml", () => {
  it("does not use the free plan, which has no persistent disk", () => {
    expect(render).not.toMatch(/plan:\s*free/);
    expect(render).toMatch(/plan:\s*(starter|standard|pro)\b/);
  });

  it("mounts a persistent disk at the data directory", () => {
    const disk = /\n\s+disk:\n((?:\s{6,}.+\n)+)/.exec(render)?.[1] ?? "";
    expect(disk).toMatch(/name:\s*\S+/);
    expect(disk).toMatch(/mountPath:\s*\/app\/data\s*\n/);
    expect(disk).toMatch(/sizeGB:\s*[1-9]\d*/);
  });

  it("keeps the data directory on the disk mount", () => {
    expect(render).toMatch(/key:\s*ACCOUNTAI_DATA_DIR\s*\n\s+value:\s*\/app\/data\s*\n/);
  });

  it("does not seed demo clients over real data", () => {
    expect(render).toMatch(/key:\s*SEED_DEMO_DATA\s*\n\s+value:\s*"false"/);
  });

  it("requires a persistent disk so a missing one is reported", () => {
    expect(render).toMatch(/key:\s*ACCOUNTAI_REQUIRE_PERSISTENT_DISK\s*\n\s+value:\s*"true"/);
  });

  it("keeps the entrypoint that fixes ownership of the mounted disk", () => {
    const dockerfile = fs.readFileSync(path.join(root, "Dockerfile"), "utf8");
    expect(dockerfile).toContain("docker-entrypoint.sh");
    expect(dockerfile).toContain("su-exec");
    expect(fs.readFileSync(path.join(root, "scripts", "docker-entrypoint.sh"), "utf8")).toContain("chown");
  });


  function setting(key: string): string | undefined {
    const index = render.split(/\r?\n/).findIndex((line) => line.trim() === `- key: ${key}`);
    if (index === -1) return undefined;
    return render.split(/\r?\n/)[index + 1]?.trim();
  }

  it("turns the card reader on in production with the keys kept out of the file", () => {
    expect(setting("CARD_EXTRACTION_ENABLED")).toBe('value: "true"');
    expect(setting("CARD_EXTRACTION_API_KEY")).toBe("sync: false");
    expect(setting("CARD_EXTRACTION_FALLBACK_API_KEY")).toBe("sync: false");
    expect(setting("CARD_EXTRACTION_BASE_URL")).toBe("value: https://openrouter.ai/api/v1");
    expect(setting("CARD_EXTRACTION_MODEL")).toBe("value: google/gemini-2.5-flash");
    expect(setting("CARD_EXTRACTION_FALLBACK_BASE_URL")).toBe("value: https://integrate.api.nvidia.com/v1");
    expect(setting("CARD_EXTRACTION_FALLBACK_MODEL")).toBe("value: meta/llama-3.2-90b-vision-instruct");
  });
});
