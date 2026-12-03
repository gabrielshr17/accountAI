import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const PREFIX = "enc:v1:";
const KEY_SALT = "accountai-data-key-v1";

let cachedKey: Buffer | null = null;
let cachedSecret = "";

function getKey(): Buffer {
  const secret = process.env.DATA_ENCRYPTION_KEY ?? "";
  if (secret.length < 32) {
    throw new Error("DATA_ENCRYPTION_KEY must be set and at least 32 characters long");
  }
  if (!cachedKey || cachedSecret !== secret) {
    cachedKey = scryptSync(secret, KEY_SALT, 32);
    cachedSecret = secret;
  }
  return cachedKey;
}

export function encryptBuffer(plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decryptBuffer(payload: Buffer): Buffer {
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const body = payload.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

export function encryptText(plain: string): string {
  return PREFIX + encryptBuffer(Buffer.from(plain, "utf8")).toString("base64");
}

export function decryptText(value: string): string {
  if (!value.startsWith(PREFIX)) throw new Error("Value is not encrypted with the expected format");
  return decryptBuffer(Buffer.from(value.slice(PREFIX.length), "base64")).toString("utf8");
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}
