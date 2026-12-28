import { ApiError, ChunkConflictError } from "../apiClient";

export type ChunkSender = (offset: number, chunk: Blob, signal?: AbortSignal) => Promise<{ received: number }>;

export interface UploadOptions {
  file: Blob;
  chunkBytes: number;
  send: ChunkSender;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  wait?: (ms: number) => Promise<void>;
}

const MAX_RETRIES = 3;

const MAX_RESYNCS = 5;

const RETRY_DELAY_MS = 800;

const REFUSED = new Set([400, 401, 403, 404, 413]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function abortError(): DOMException {
  return new DOMException("Upload cancelled", "AbortError");
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function isRetryable(error: unknown): boolean {
  if (error instanceof ApiError) return !REFUSED.has(error.status);
  return error instanceof TypeError;
}

export async function uploadInChunks(options: UploadOptions): Promise<void> {
  const { file, chunkBytes, send, signal, onProgress } = options;
  const wait = options.wait ?? sleep;
  let offset = 0;
  let attempts = 0;
  let resyncs = 0;
  while (offset < file.size) {
    if (signal?.aborted) throw abortError();
    const chunk = file.slice(offset, Math.min(offset + chunkBytes, file.size));
    try {
      const result = await send(offset, chunk, signal);
      if (!Number.isSafeInteger(result.received) || result.received <= offset || result.received > file.size) {
        if (attempts >= MAX_RETRIES) throw new Error("El servidor no avanzó la recepción del archivo");
        attempts += 1;
        await wait(RETRY_DELAY_MS * attempts);
        continue;
      }
      offset = result.received;
      attempts = 0;
      onProgress?.(offset, file.size);
    } catch (error) {
      if (isAbort(error) || signal?.aborted) throw isAbort(error) ? error : abortError();
      if (error instanceof ChunkConflictError) {
        resyncs += 1;
        if (resyncs > MAX_RESYNCS) throw error;
        offset = Math.min(error.received, file.size);
        continue;
      }
      if (!isRetryable(error) || attempts >= MAX_RETRIES) throw error;
      attempts += 1;
      await wait(RETRY_DELAY_MS * attempts);
    }
  }
}
