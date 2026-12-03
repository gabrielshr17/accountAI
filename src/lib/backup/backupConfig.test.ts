import { describe, expect, it } from "vitest";
import * as config from "./backupConfig";

describe("backupConfig", () => {
  it("keeps the limits the spec fixes", () => {
    const MIB = 1024 * 1024;
    expect(config.CHUNK_BYTES).toBe(4 * MIB);
    expect(config.MAX_ARCHIVE_BYTES).toBe(1024 * MIB);
    expect(config.MAX_DB_BYTES).toBe(128 * MIB);
    expect(config.MAX_UPLOAD_ENTRY_BYTES).toBe(26 * MIB);
    expect(config.MAX_MANIFEST_BYTES).toBe(16 * MIB);
    expect(config.MAX_ENTRIES).toBe(50_002);
    expect(config.MAX_TOTAL_UNCOMPRESSED_BYTES).toBe(Math.floor(1.25 * 1024 * MIB));
    expect(config.SAFETY_KEEP).toBe(2);
    expect(config.OPERATION_IDLE_MS).toBe(60 * 60 * 1000);
    expect(config.EXPORT_READY_MS).toBe(10 * 60 * 1000);
    expect(config.PASSPHRASE_MIN).toBe(12);
    expect(config.PASSPHRASE_MAX).toBe(256);
  });

  it("keeps a chunk below the 10 MB buffer Next uses for a request body behind a proxy", () => {
    expect(config.CHUNK_BYTES).toBeLessThan(10 * 1000 * 1000);
  });

  it("allows an archive of the largest upload size times many files", () => {
    expect(config.MAX_UPLOAD_ENTRY_BYTES).toBeGreaterThan(25 * 1024 * 1024);
    expect(config.MAX_ARCHIVE_BYTES).toBeLessThanOrEqual(config.MAX_TOTAL_UNCOMPRESSED_BYTES);
  });
});
