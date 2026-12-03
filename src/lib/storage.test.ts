import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getStorageStatus, isSeparateMount } from "./storage";

const original = process.env.ACCOUNTAI_REQUIRE_PERSISTENT_DISK;

afterEach(() => {
  if (original === undefined) delete process.env.ACCOUNTAI_REQUIRE_PERSISTENT_DISK;
  else process.env.ACCOUNTAI_REQUIRE_PERSISTENT_DISK = original;
});

describe("isSeparateMount", () => {
  const dir = path.resolve("/app", "data");

  it("is true when the directory sits on another device than its parent", () => {
    const devices: Record<string, number> = { [dir]: 2, [path.dirname(dir)]: 1 };
    expect(isSeparateMount(dir, (p) => devices[p])).toBe(true);
  });

  it("is false when the directory shares the parent device", () => {
    expect(isSeparateMount(dir, () => 1)).toBe(false);
  });

  it("is false when the device cannot be read", () => {
    expect(
      isSeparateMount(dir, () => {
        throw new Error("ENOENT");
      }),
    ).toBe(false);
  });
});

describe("getStorageStatus", () => {
  it("is not required unless the variable is exactly true", () => {
    delete process.env.ACCOUNTAI_REQUIRE_PERSISTENT_DISK;
    expect(getStorageStatus().required).toBe(false);
    process.env.ACCOUNTAI_REQUIRE_PERSISTENT_DISK = "TRUE";
    expect(getStorageStatus().required).toBe(false);
    process.env.ACCOUNTAI_REQUIRE_PERSISTENT_DISK = "true";
    expect(getStorageStatus().required).toBe(true);
  });

  it("reports a temporary test directory as not persistent", () => {
    expect(getStorageStatus().persistent).toBe(false);
  });
});
