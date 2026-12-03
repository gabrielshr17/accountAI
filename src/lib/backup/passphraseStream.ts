import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { Transform } from "node:stream";
import { promisify } from "node:util";
import { PASSPHRASE_MAX, PASSPHRASE_MIN } from "./backupConfig";

export const HEADER_BYTES = 34;

const MAGIC = Buffer.from("AIBK", "latin1");

const VERSION = 1;

const KDF_SCRYPT = 1;

const LOG_N = 15;

const R = 8;

const P = 1;

const CHUNK_LOG2 = 20;

const CHUNK = 2 ** CHUNK_LOG2;

const TAG_BYTES = 16;

const SEALED_CHUNK = CHUNK + TAG_BYTES;

const SALT_BYTES = 16;

const PREFIX_BYTES = 8;

const MAX_MEMORY = 64 * 1024 * 1024;

const scryptAsync = promisify(scrypt) as (password: Buffer, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;

export type PassphraseErrorCode = "EMPTY" | "AUTH" | "UNSUPPORTED" | "NOT_ARCHIVE" | "TRUNCATED" | "PASSPHRASE";

const MESSAGES: Record<PassphraseErrorCode, string> = {
  EMPTY: "El respaldo está vacío",
  AUTH: "Frase de contraseña incorrecta o archivo dañado",
  UNSUPPORTED: "El formato de protección del archivo no es compatible",
  NOT_ARCHIVE: "El archivo no es un respaldo de AccountAI",
  TRUNCATED: "El archivo está incompleto",
  PASSPHRASE: `La frase de contraseña debe tener entre ${PASSPHRASE_MIN} y ${PASSPHRASE_MAX} caracteres`,
};

export class PassphraseError extends Error {
  constructor(public code: PassphraseErrorCode) {
    super(MESSAGES[code]);
  }
}

export function isPassphraseArchive(head: Buffer): boolean {
  return head.length >= MAGIC.length && head.subarray(0, MAGIC.length).equals(MAGIC);
}

export function assertPassphrase(passphrase: unknown): string {
  if (typeof passphrase !== "string") throw new PassphraseError("PASSPHRASE");
  const length = Array.from(passphrase).length;
  if (length < PASSPHRASE_MIN || length > PASSPHRASE_MAX) throw new PassphraseError("PASSPHRASE");
  return passphrase;
}

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return scryptAsync(Buffer.from(passphrase.normalize("NFKC"), "utf8"), salt, 32, { N: 2 ** LOG_N, r: R, p: P, maxmem: MAX_MEMORY });
}

function buildHeader(salt: Buffer, noncePrefix: Buffer): Buffer {
  return Buffer.concat([MAGIC, Buffer.from([VERSION, KDF_SCRYPT, LOG_N, R, P, CHUNK_LOG2]), salt, noncePrefix]);
}

function counter(index: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(index, 0);
  return out;
}

function chunkAad(header: Buffer, index: number, final: boolean): Buffer {
  return Buffer.concat([header, counter(index), Buffer.from([final ? 1 : 0])]);
}

export function createEncryptStream(passphrase: string): Transform {
  assertPassphrase(passphrase);
  const salt = randomBytes(SALT_BYTES);
  const noncePrefix = randomBytes(PREFIX_BYTES);
  const header = buildHeader(salt, noncePrefix);
  const keyReady = deriveKey(passphrase, salt);
  keyReady.catch(() => undefined);
  let pending: Buffer = Buffer.alloc(0);
  let index = 0;
  let total = 0;
  let wroteHeader = false;

  const seal = (key: Buffer, plain: Buffer, final: boolean): Buffer => {
    const cipher = createCipheriv("aes-256-gcm", key, Buffer.concat([noncePrefix, counter(index)]));
    cipher.setAAD(chunkAad(header, index, final));
    index += 1;
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([body, cipher.getAuthTag()]);
  };

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      keyReady.then(
        (key) => {
          total += chunk.length;
          pending = Buffer.concat([pending, chunk]);
          const out: Buffer[] = [];
          if (!wroteHeader) {
            out.push(header);
            wroteHeader = true;
          }
          while (pending.length > CHUNK) {
            out.push(seal(key, pending.subarray(0, CHUNK), false));
            pending = pending.subarray(CHUNK);
          }
          callback(null, Buffer.concat(out));
        },
        (error: unknown) => callback(error instanceof Error ? error : new Error("key derivation failed")),
      );
    },
    flush(callback) {
      if (total === 0) {
        callback(new PassphraseError("EMPTY"));
        return;
      }
      keyReady.then(
        (key) => callback(null, seal(key, pending, true)),
        (error: unknown) => callback(error instanceof Error ? error : new Error("key derivation failed")),
      );
    },
  });
}

function readHeader(header: Buffer): { salt: Buffer; noncePrefix: Buffer } {
  if (!isPassphraseArchive(header)) throw new PassphraseError("NOT_ARCHIVE");
  const expected = [VERSION, KDF_SCRYPT, LOG_N, R, P, CHUNK_LOG2];
  for (let i = 0; i < expected.length; i += 1) if (header[4 + i] !== expected[i]) throw new PassphraseError("UNSUPPORTED");
  return { salt: header.subarray(10, 10 + SALT_BYTES), noncePrefix: header.subarray(10 + SALT_BYTES, HEADER_BYTES) };
}

export function createDecryptStream(passphrase: string): Transform {
  if (typeof passphrase !== "string" || passphrase === "") throw new PassphraseError("PASSPHRASE");
  let buffer: Buffer = Buffer.alloc(0);
  let header: Buffer | null = null;
  let key: Buffer | null = null;
  let noncePrefix: Buffer = Buffer.alloc(0);
  let index = 0;

  const open = (sealed: Buffer, final: boolean): Buffer => {
    if (!header || !key) throw new PassphraseError("TRUNCATED");
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.concat([noncePrefix, counter(index)]));
      decipher.setAAD(chunkAad(header, index, final));
      decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
      const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()]);
      index += 1;
      return plain;
    } catch {
      throw new PassphraseError("AUTH");
    }
  };

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      const run = async (): Promise<Buffer> => {
        buffer = Buffer.concat([buffer, chunk]);
        if (!header) {
          if (buffer.length >= MAGIC.length && !isPassphraseArchive(buffer)) throw new PassphraseError("NOT_ARCHIVE");
          if (buffer.length < HEADER_BYTES) return Buffer.alloc(0);
          header = Buffer.from(buffer.subarray(0, HEADER_BYTES));
          const parsed = readHeader(header);
          noncePrefix = Buffer.from(parsed.noncePrefix);
          key = await deriveKey(passphrase, Buffer.from(parsed.salt));
          buffer = buffer.subarray(HEADER_BYTES);
        }
        const out: Buffer[] = [];
        while (buffer.length > SEALED_CHUNK) {
          out.push(open(buffer.subarray(0, SEALED_CHUNK), false));
          buffer = buffer.subarray(SEALED_CHUNK);
        }
        return Buffer.concat(out);
      };
      run().then(
        (plain) => callback(null, plain),
        (error: unknown) => callback(error instanceof Error ? error : new PassphraseError("AUTH")),
      );
    },
    flush(callback) {
      if (!header || !key || buffer.length <= TAG_BYTES) {
        callback(new PassphraseError("TRUNCATED"));
        return;
      }
      try {
        callback(null, open(buffer, true));
      } catch (error) {
        callback(error instanceof Error ? error : new PassphraseError("AUTH"));
      }
    },
  });
}
