import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getUploadDir } from "./db";
import { readDecrypted, removeStored, saveEncrypted } from "./fileStore";

const DATA = Buffer.from("contenido secreto de prueba", "utf8");

describe("saveEncrypted and readDecrypted", () => {
  it("round-trips the original bytes", async () => {
    const stored = await saveEncrypted(DATA, "documento.pdf");
    expect((await readDecrypted(stored)).equals(DATA)).toBe(true);
  });

  it("stores ciphertext that differs from the plaintext", async () => {
    const stored = await saveEncrypted(DATA, "documento.pdf");
    expect(fs.readFileSync(path.join(getUploadDir(), stored)).equals(DATA)).toBe(false);
  });

  it("lowercases and sanitizes the extension, keeping only the last one", async () => {
    const upper = await saveEncrypted(DATA, "Informe.PDF");
    expect(upper.endsWith(".pdf")).toBe(true);
    const dotted = await saveEncrypted(DATA, "archive.tar.gz");
    expect(dotted.endsWith(".gz")).toBe(true);
    const weird = await saveEncrypted(DATA, 'evil.PDF<script>');
    expect(weird).toMatch(/^[0-9a-f-]+\.pdfscript$/);
    const noExt = await saveEncrypted(DATA, "sin-extension");
    expect(noExt).toMatch(/^[0-9a-f-]+$/);
  });

  it("generates a unique stored name for identical inputs", async () => {
    const first = await saveEncrypted(DATA, "same.pdf");
    const second = await saveEncrypted(DATA, "same.pdf");
    expect(first).not.toBe(second);
    expect((await readDecrypted(first)).equals(DATA)).toBe(true);
    expect((await readDecrypted(second)).equals(DATA)).toBe(true);
  });

  it("round-trips empty and binary payloads", async () => {
    expect((await readDecrypted(await saveEncrypted(Buffer.alloc(0), "empty.bin"))).length).toBe(0);
    const binary = Buffer.from([0, 1, 2, 127, 128, 255, 0]);
    expect((await readDecrypted(await saveEncrypted(binary, "binary.bin"))).equals(binary)).toBe(true);
  });

  it("rejects when reading a name that was never stored", async () => {
    await expect(readDecrypted("00000000-0000-0000-0000-000000000000.pdf")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("cannot escape the upload directory through a traversal name", async () => {
    const stored = await saveEncrypted(DATA, "traversal.pdf");
    expect((await readDecrypted(`../${stored}`)).equals(DATA)).toBe(true);
    await expect(readDecrypted("../../accountai.db")).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("removeStored", () => {
  it("deletes the stored file", async () => {
    const stored = await saveEncrypted(DATA, "to-remove.pdf");
    await removeStored(stored);
    expect(fs.existsSync(path.join(getUploadDir(), stored))).toBe(false);
  });

  it("ignores empty names and already-missing files", async () => {
    await expect(removeStored("")).resolves.toBeUndefined();
    await expect(removeStored("00000000-0000-0000-0000-000000000000.pdf")).resolves.toBeUndefined();
  });

  it("stays inside the upload directory for traversal names", async () => {
    const stored = await saveEncrypted(DATA, "keep.pdf");
    await removeStored(`../${stored}`);
    expect(fs.existsSync(path.join(getUploadDir(), stored))).toBe(false);
  });
});
