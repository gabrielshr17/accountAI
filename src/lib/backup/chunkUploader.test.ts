import { describe, expect, it, vi } from "vitest";
import { ApiError, ChunkConflictError } from "../apiClient";
import { uploadInChunks, type ChunkSender } from "./chunkUploader";

const MIB = 1024 * 1024;

function blobOf(size: number): Blob {
  return new Blob([new Uint8Array(size)]);
}

function recorder(): { calls: { offset: number; size: number }[]; send: ChunkSender } {
  const calls: { offset: number; size: number }[] = [];
  let received = 0;
  return {
    calls,
    send: async (offset, chunk) => {
      calls.push({ offset, size: chunk.size });
      received = offset + chunk.size;
      return { received };
    },
  };
}

const noWait = async (): Promise<void> => undefined;

describe("uploadInChunks", () => {
  it("sends the file in order with a smaller last chunk and reports progress", async () => {
    const { calls, send } = recorder();
    const progress: number[] = [];
    await uploadInChunks({ file: blobOf(10 * MIB), chunkBytes: 4 * MIB, send, onProgress: (done, total) => progress.push(done / total), wait: noWait });
    expect(calls).toEqual([
      { offset: 0, size: 4 * MIB },
      { offset: 4 * MIB, size: 4 * MIB },
      { offset: 8 * MIB, size: 2 * MIB },
    ]);
    expect(progress).toEqual([0.4, 0.8, 1]);
  });

  it("retries a network failure and then continues", async () => {
    let failures = 1;
    const calls: number[] = [];
    await uploadInChunks({
      file: blobOf(8),
      chunkBytes: 4,
      wait: noWait,
      send: async (offset, chunk) => {
        calls.push(offset);
        if (offset === 4 && failures-- > 0) throw new TypeError("fetch failed");
        return { received: offset + chunk.size };
      },
    });
    expect(calls).toEqual([0, 4, 4]);
  });

  it("retries a server error up to three times and then gives up", async () => {
    const send = vi.fn<ChunkSender>(async () => {
      throw new ApiError("Servicio no disponible", 503);
    });
    await expect(uploadInChunks({ file: blobOf(8), chunkBytes: 4, send, wait: noWait })).rejects.toMatchObject({ status: 503 });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("does not retry a refusal such as a wrong permission or a too large chunk", async () => {
    for (const status of [400, 403, 404, 413]) {
      const send = vi.fn<ChunkSender>(async () => {
        throw new ApiError("no", status);
      });
      await expect(uploadInChunks({ file: blobOf(8), chunkBytes: 4, send, wait: noWait })).rejects.toMatchObject({ status });
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it("continues from what the server has when it already holds more", async () => {
    const calls: number[] = [];
    let served = 0;
    await uploadInChunks({
      file: blobOf(12),
      chunkBytes: 4,
      wait: noWait,
      send: async (offset, chunk) => {
        calls.push(offset);
        if (served++ === 0) throw new ChunkConflictError("ya recibido", 8);
        return { received: offset + chunk.size };
      },
    });
    expect(calls).toEqual([0, 8]);
  });

  it("goes back to what the server has when it holds less", async () => {
    const calls: number[] = [];
    let served = 0;
    await uploadInChunks({
      file: blobOf(12),
      chunkBytes: 4,
      wait: noWait,
      send: async (offset, chunk) => {
        calls.push(offset);
        served += 1;
        if (served === 2) throw new ChunkConflictError("fuera de orden", 0);
        return { received: offset + chunk.size };
      },
    });
    expect(calls).toEqual([0, 4, 0, 4, 8]);
  });

  it("stops looping when the server keeps disagreeing", async () => {
    const send = vi.fn<ChunkSender>(async (offset) => {
      throw new ChunkConflictError("no coincide", offset + 1);
    });
    await expect(uploadInChunks({ file: blobOf(8), chunkBytes: 4, send, wait: noWait })).rejects.toBeInstanceOf(ChunkConflictError);
    expect(send.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it("stops at once when cancelled and never retries an abort", async () => {
    const controller = new AbortController();
    const calls: number[] = [];
    const run = uploadInChunks({
      file: blobOf(12),
      chunkBytes: 4,
      signal: controller.signal,
      wait: noWait,
      send: async (offset, chunk) => {
        calls.push(offset);
        if (offset === 4) {
          controller.abort();
          throw new DOMException("aborted", "AbortError");
        }
        return { received: offset + chunk.size };
      },
    });
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toEqual([0, 4]);
  });

  it("does not start when it is already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const send = vi.fn<ChunkSender>();
    await expect(uploadInChunks({ file: blobOf(4), chunkBytes: 4, send, signal: controller.signal, wait: noWait })).rejects.toMatchObject({ name: "AbortError" });
    expect(send).not.toHaveBeenCalled();
  });
});
