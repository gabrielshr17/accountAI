import { describe, expect, it, vi } from "vitest";
import { uploadInChunks, type ChunkSender } from "./chunkUploader";

const noWait = async (): Promise<void> => undefined;

describe("uploadInChunks no-progress guard", () => {
  it("gives up instead of resending the same chunk forever when the server reports no progress", async () => {
    let calls = 0;
    const send: ChunkSender = async (offset, chunk) => {
      calls += 1;
      if (calls <= 5) return { received: offset };
      return { received: offset + chunk.size };
    };
    await expect(uploadInChunks({ file: new Blob([new Uint8Array(8)]), chunkBytes: 4, send, wait: noWait })).rejects.toThrow();
    expect(calls).toBeLessThanOrEqual(5);
  });

  it("gives up when the server reports a position beyond the end of the file", async () => {
    const send = vi.fn<ChunkSender>(async (offset, chunk) => ({ received: offset + chunk.size + 1 }));
    await expect(uploadInChunks({ file: new Blob([new Uint8Array(8)]), chunkBytes: 4, send, wait: noWait })).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(5);
  });
});
