import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeZip, type ZipFile } from "../../../test/zip";
import { ServiceError } from "../serviceError";
import { openArchive } from "./archiveReader";
import { MAX_ENTRIES } from "./backupConfig";

const MIB = 1024 * 1024;

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "archive-reader-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function base(): ZipFile[] {
  return [
    { name: "accountai.db", data: Buffer.from("SQLite format 3 ".repeat(100)) },
    { name: "uploads/a.png", data: Buffer.from("png bytes"), method: 0 },
    { name: "manifest.json", data: Buffer.from("{}") },
  ];
}

function write(files: ZipFile[]): string {
  const file = path.join(dir, "a.zip");
  fs.writeFileSync(file, makeZip(files));
  return file;
}

async function refusal(files: ZipFile[]): Promise<string> {
  try {
    const archive = await openArchive(write(files));
    archive.close();
  } catch (error) {
    if (error instanceof ServiceError) {
      expect(error.status).toBe(400);
      return error.message;
    }
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("openArchive structure", () => {
  it("opens a valid archive and describes its entries", async () => {
    const archive = await openArchive(write(base()));
    expect(archive.entries.map((e) => [e.name, e.kind.kind, e.method])).toEqual([
      ["accountai.db", "db", 8],
      ["uploads/a.png", "upload", 0],
      ["manifest.json", "manifest", 8],
    ]);
    archive.close();
  });

  it("refuses names outside the allowed set", async () => {
    const names = [
      "../evil",
      "/abs",
      "uploads/../../x",
      "C:\\x",
      "uploads\\a",
      "uploads/a\u0000b",
      `uploads/${"x".repeat(201)}`,
      "uploads/sub/dir.png",
      ".env",
      "padron/x",
      "accountai.db-wal",
      "tmp/x",
    ];
    for (const name of names) {
      const message = await refusal([...base(), { name, data: Buffer.from("x") }]);
      expect(message, name).toBe("El respaldo contiene entradas no permitidas");
    }
  });

  it("refuses a directory entry", async () => {
    expect(await refusal([...base(), { name: "uploads/", data: Buffer.alloc(0), method: 0 }])).toBe("El respaldo contiene entradas no permitidas");
  });

  it("refuses duplicates, also when they differ only by case", async () => {
    expect(await refusal([...base(), { name: "uploads/a.png", data: Buffer.from("x"), method: 0 }])).toBe("El respaldo contiene entradas no permitidas");
    expect(await refusal([...base(), { name: "uploads/A.png", data: Buffer.from("x"), method: 0 }])).toBe("El respaldo contiene entradas no permitidas");
    expect(await refusal([...base(), { name: "Uploads/a.png", data: Buffer.from("x"), method: 0 }])).toBe("El respaldo contiene entradas no permitidas");
  });

  it("refuses symlink entries", async () => {
    const attrs = (0o120777 << 16) >>> 0;
    expect(await refusal([...base(), { name: "uploads/link", data: Buffer.from("/etc/passwd"), method: 0, externalAttributes: attrs }])).toBe(
      "El respaldo contiene entradas no permitidas",
    );
  });

  it("refuses entries encrypted by the zip format and unsupported compression", async () => {
    expect(await refusal([...base(), { name: "uploads/enc", data: Buffer.from("x"), method: 0, flags: 1 }])).toBe("El respaldo contiene entradas no permitidas");
    expect(await refusal([...base(), { name: "uploads/shrunk", data: Buffer.from("x"), method: 1 }])).toBe("El respaldo contiene entradas no permitidas");
  });

  it("refuses an archive that lacks the database or the manifest", async () => {
    expect(await refusal(base().filter((f) => f.name !== "manifest.json"))).toBe("Falta accountai.db o manifest.json en el respaldo");
    expect(await refusal(base().filter((f) => f.name !== "accountai.db"))).toBe("Falta accountai.db o manifest.json en el respaldo");
  });

  it("refuses too many entries before reading any of them", async () => {
    const many: ZipFile[] = [...base()];
    for (let i = 0; i < MAX_ENTRIES; i += 1) many.push({ name: `uploads/f${i}.bin`, data: Buffer.alloc(0), method: 0 });
    expect(await refusal(many)).toBe("El respaldo tiene demasiadas entradas");
  }, 60_000);

  it("refuses declared sizes above the per-entry caps", async () => {
    expect(await refusal([{ name: "accountai.db", data: Buffer.from("x"), declaredSize: 129 * MIB }, ...base().slice(1)])).toBe("El respaldo contiene archivos demasiado grandes");
    expect(await refusal([...base(), { name: "uploads/big.bin", data: Buffer.from("x"), declaredSize: 27 * MIB }])).toBe("El respaldo contiene archivos demasiado grandes");
    expect(await refusal([...base().slice(0, 2), { name: "manifest.json", data: Buffer.from("{}"), declaredSize: 17 * MIB }])).toBe(
      "El respaldo contiene archivos demasiado grandes",
    );
  });

  it("refuses a declared total above the total cap", async () => {
    const lies: ZipFile[] = [...base()];
    for (let i = 0; i < 55; i += 1) lies.push({ name: `uploads/lie${i}.bin`, data: Buffer.from("x"), declaredSize: 25 * MIB });
    expect(await refusal(lies)).toBe("El respaldo contiene archivos demasiado grandes");
  });

  it("refuses bytes that are not a zip", async () => {
    const file = path.join(dir, "not.zip");
    fs.writeFileSync(file, Buffer.from("esto no es un zip, solo texto de relleno ".repeat(10)));
    await expect(openArchive(file)).rejects.toMatchObject({ status: 400, message: "El archivo no es un respaldo de AccountAI" });
  });
});

describe("archive extraction", () => {
  it("extracts an entry and reports its size and hash", async () => {
    const data = Buffer.from("contenido ".repeat(5000));
    const archive = await openArchive(
      write([
        { name: "accountai.db", data },
        { name: "manifest.json", data: Buffer.from("{}") },
      ]),
    );
    const dest = path.join(dir, "out.db");
    expect(await archive.extractEntry("accountai.db", dest)).toEqual({ sha256: sha(data), bytes: data.length });
    expect(fs.readFileSync(dest).equals(data)).toBe(true);
    archive.close();
  });

  it("never overwrites an existing file", async () => {
    const archive = await openArchive(write(base()));
    const dest = path.join(dir, "exists.bin");
    fs.writeFileSync(dest, "old");
    await expect(archive.extractEntry("uploads/a.png", dest)).rejects.toBeInstanceOf(ServiceError);
    expect(fs.readFileSync(dest, "utf8")).toBe("old");
    archive.close();
  });

  it("aborts and deletes the file when a stream is longer than it declared", async () => {
    const archive = await openArchive(
      write([
        { name: "accountai.db", data: Buffer.alloc(1 * MIB, 7), declaredSize: 100 },
        { name: "manifest.json", data: Buffer.from("{}") },
      ]),
    );
    const dest = path.join(dir, "out.db");
    await expect(archive.extractEntry("accountai.db", dest)).rejects.toMatchObject({ status: 400 });
    expect(fs.existsSync(dest)).toBe(false);
    archive.close();
  });

  it("refuses to extract a name that is not in the archive", async () => {
    const archive = await openArchive(write(base()));
    await expect(archive.extractEntry("uploads/missing.bin", path.join(dir, "x"))).rejects.toMatchObject({ status: 400 });
    archive.close();
  });

  it("reads and parses the manifest", async () => {
    const archive = await openArchive(write([...base().slice(0, 2), { name: "manifest.json", data: Buffer.from('{"formatVersion":1}') }]));
    expect(await archive.readManifest()).toEqual({ formatVersion: 1 });
    archive.close();
  });

  it("refuses a manifest that is not json", async () => {
    const archive = await openArchive(write([...base().slice(0, 2), { name: "manifest.json", data: Buffer.from("{ no es json") }]));
    await expect(archive.readManifest()).rejects.toMatchObject({ status: 400, message: "El manifiesto del respaldo no es válido" });
    archive.close();
  });
});
