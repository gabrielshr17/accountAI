import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { decryptBuffer, encryptBuffer } from "./crypto";
import { getDb, getUploadDir } from "./db";

export async function saveEncrypted(data: Buffer, originalName: string): Promise<string> {
  getDb();
  const ext = path
    .extname(originalName)
    .toLowerCase()
    .replace(/[^.a-z0-9]/g, "");
  const storedName = `${randomUUID()}${ext}`;
  await fs.writeFile(path.join(getUploadDir(), storedName), encryptBuffer(data));
  return storedName;
}

export async function readDecrypted(storedName: string): Promise<Buffer> {
  const safe = path.basename(storedName);
  const raw = await fs.readFile(path.join(getUploadDir(), safe));
  return decryptBuffer(raw);
}

export async function removeStored(storedName: string): Promise<void> {
  if (!storedName) return;
  try {
    await fs.unlink(path.join(getUploadDir(), path.basename(storedName)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
