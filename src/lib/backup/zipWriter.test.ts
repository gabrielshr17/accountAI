import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readZipEntries } from "../../../test/zipRead";
import { writeZip, type ArchiveFile, type WrittenEntry } from "./zipWriter";

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "zip-writer-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function fromBuffer(name: string, data: Buffer, method: "store" | "deflate"): ArchiveFile {
  return { name, method, open: async () => Readable.from([data]) };
}

function fromFile(name: string, file: string, method: "store" | "deflate"): ArchiveFile {
  return {
    name,
    method,
    open: async () => {
      try {
        const handle = await fs.promises.open(file, "r");
        return handle.createReadStream();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
  };
}

async function write(files: ArchiveFile[], manifest: (entries: WrittenEntry[]) => Buffer = (entries) => Buffer.from(JSON.stringify(entries))) {
  const out = path.join(dir, "out.zip");
  const result = await writeZip(fs.createWriteStream(out), files, manifest);
  return { out, result };
}

describe("writeZip", () => {
  it("round trips every entry with the right method and the manifest last", async () => {
    const db = Buffer.from("SQLite format 3 ".repeat(5000));
    const one = randomBytes(5000);
    const two = randomBytes(1);
    const { out, result } = await write([fromBuffer("accountai.db", db, "deflate"), fromBuffer("uploads/one.png", one, "store"), fromBuffer("uploads/two.pdf", two, "store")]);
    const entries = await readZipEntries(out);
    expect(entries.map((e) => e.name)).toEqual(["accountai.db", "uploads/one.png", "uploads/two.pdf", "manifest.json"]);
    expect(entries.map((e) => e.method)).toEqual([8, 0, 0, 8]);
    expect(entries[0]?.data.equals(db)).toBe(true);
    expect(entries[1]?.data.equals(one)).toBe(true);
    expect(entries[2]?.data.equals(two)).toBe(true);
    expect(result.entries).toEqual([
      { name: "accountai.db", size: db.length, sha256: sha(db) },
      { name: "uploads/one.png", size: one.length, sha256: sha(one) },
      { name: "uploads/two.pdf", size: two.length, sha256: sha(two) },
    ]);
    expect(result.skipped).toEqual([]);
    expect(JSON.parse(entries[3]?.data.toString("utf8") ?? "[]")).toEqual(result.entries);
  });

  it("hands the manifest builder the hashes of what was really written", async () => {
    const data = randomBytes(2048);
    let seen: WrittenEntry[] = [];
    await write([fromBuffer("uploads/a.bin", data, "store")], (entries) => {
      seen = entries;
      return Buffer.from("{}");
    });
    expect(seen).toEqual([{ name: "uploads/a.bin", size: 2048, sha256: sha(data) }]);
  });

  it("skips a file that disappeared before it was opened", async () => {
    fs.writeFileSync(path.join(dir, "kept.bin"), "kept");
    const { out, result } = await write([fromFile("uploads/gone.bin", path.join(dir, "gone.bin"), "store"), fromFile("uploads/kept.bin", path.join(dir, "kept.bin"), "store")]);
    expect(result.skipped).toEqual(["uploads/gone.bin"]);
    expect((await readZipEntries(out)).map((e) => e.name)).toEqual(["uploads/kept.bin", "manifest.json"]);
  });

  it("reports skipped names to the manifest builder and each finished entry to the callback", async () => {
    const seen: string[] = [];
    let skippedSeen: string[] = [];
    const out = path.join(dir, "out.zip");
    await writeZip(
      fs.createWriteStream(out),
      [fromFile("uploads/gone.bin", path.join(dir, "gone.bin"), "store"), fromBuffer("uploads/a.bin", Buffer.from("a"), "store")],
      (_entries, skipped) => {
        skippedSeen = skipped;
        return Buffer.from("{}");
      },
      (entry) => seen.push(entry.name),
    );
    expect(skippedSeen).toEqual(["uploads/gone.bin"]);
    expect(seen).toEqual(["uploads/a.bin"]);
  });

  it("writes a valid archive with only a manifest", async () => {
    const { out } = await write([]);
    expect((await readZipEntries(out)).map((e) => e.name)).toEqual(["manifest.json"]);
  });

  it("stores incompressible bytes without growing them and deflates repetitive text", async () => {
    const noise = randomBytes(200_000);
    const text = Buffer.from("a".repeat(200_000));
    const { out } = await write([fromBuffer("uploads/noise.bin", noise, "store"), fromBuffer("accountai.db", text, "deflate")]);
    const raw = fs.statSync(out).size;
    expect(raw).toBeLessThan(noise.length + 20_000);
    expect(raw).toBeGreaterThan(noise.length);
  });

  it("fails and closes the output when a source stream errors", async () => {
    const broken: ArchiveFile = {
      name: "uploads/broken.bin",
      method: "store",
      open: async () =>
        new Readable({
          read() {
            this.destroy(new Error("disk read failed"));
          },
        }),
    };
    const out = path.join(dir, "out.zip");
    const sink = fs.createWriteStream(out);
    await expect(writeZip(sink, [broken], () => Buffer.from("{}"))).rejects.toThrow("disk read failed");
    expect(sink.destroyed || sink.writableEnded).toBe(true);
  });

  it("rejects when opening a source throws something other than a missing file", async () => {
    const denied: ArchiveFile = {
      name: "uploads/denied.bin",
      method: "store",
      open: async () => {
        throw Object.assign(new Error("permission denied"), { code: "EACCES" });
      },
    };
    await expect(writeZip(fs.createWriteStream(path.join(dir, "o.zip")), [denied], () => Buffer.from("{}"))).rejects.toThrow("permission denied");
  });

  it("keeps memory bounded while writing a large dataset", async () => {
    const files: ArchiveFile[] = [];
    for (let i = 0; i < 6; i += 1) {
      const file = path.join(dir, `big-${i}.bin`);
      fs.writeFileSync(file, randomBytes(20 * 1024 * 1024));
      files.push(fromFile(`uploads/big-${i}.bin`, file, "store"));
    }
    if (global.gc) global.gc();
    const base = process.memoryUsage().rss;
    let peak = base;
    const timer = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss);
    }, 10);
    const { out, result } = await write(files);
    clearInterval(timer);
    expect(result.entries).toHaveLength(6);
    expect(fs.statSync(out).size).toBeGreaterThan(120 * 1024 * 1024);
    expect(peak - base).toBeLessThan(100 * 1024 * 1024);
  }, 120_000);
});
