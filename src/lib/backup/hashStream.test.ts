import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { hashFile, sha256Tap } from "./hashStream";

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

let dir = "";

afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = "";
});

describe("sha256Tap", () => {
  it("passes bytes through unchanged while hashing and counting them", async () => {
    const data = Buffer.from("contenido de prueba ".repeat(5000));
    const tap = sha256Tap();
    const out: Buffer[] = [];
    await pipeline(
      Readable.from([data.subarray(0, 777), data.subarray(777)]),
      tap.stream,
      new Writable({
        write(chunk: Buffer, _encoding, callback) {
          out.push(chunk);
          callback();
        },
      }),
    );
    expect(Buffer.concat(out).equals(data)).toBe(true);
    expect(tap.digest()).toBe(sha(data));
    expect(tap.bytes()).toBe(data.length);
  });

  it("hashes an empty stream", async () => {
    const tap = sha256Tap();
    await pipeline(Readable.from([]), tap.stream, new Writable({ write: (_c, _e, cb) => cb() }));
    expect(tap.digest()).toBe(sha(Buffer.alloc(0)));
    expect(tap.bytes()).toBe(0);
  });

  it("stops the stream when the byte cap is exceeded", async () => {
    const tap = sha256Tap(10);
    await expect(pipeline(Readable.from([Buffer.alloc(6), Buffer.alloc(6)]), tap.stream, new Writable({ write: (_c, _e, cb) => cb() }))).rejects.toMatchObject({ code: "LIMIT" });
  });
});

describe("hashFile", () => {
  it("hashes a file on disk and reports its size", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hash-file-"));
    const data = Buffer.from("x".repeat(300_000));
    fs.writeFileSync(path.join(dir, "f.bin"), data);
    expect(await hashFile(path.join(dir, "f.bin"))).toEqual({ sha256: sha(data), bytes: data.length });
  });
});
