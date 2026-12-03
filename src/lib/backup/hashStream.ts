import { createHash } from "node:crypto";
import fs from "node:fs";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface Sha256Tap {
  stream: Transform;
  digest: () => string;
  bytes: () => number;
}

export function sha256Tap(maxBytes = Number.POSITIVE_INFINITY): Sha256Tap {
  const hash = createHash("sha256");
  let seen = 0;
  let hex: string | null = null;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen > maxBytes) {
        callback(Object.assign(new Error("size limit exceeded"), { code: "LIMIT" }));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  return {
    stream,
    digest: () => (hex ??= hash.digest("hex")),
    bytes: () => seen,
  };
}

export async function hashFile(file: string): Promise<{ sha256: string; bytes: number }> {
  const tap = sha256Tap();
  await pipeline(fs.createReadStream(file), tap.stream, new Writable({ write: (_chunk, _encoding, callback) => callback() }));
  return { sha256: tap.digest(), bytes: tap.bytes() };
}
