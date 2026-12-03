import { randomBytes } from "node:crypto";
import { Readable, Writable, type Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { describe, expect, it } from "vitest";
import { HEADER_BYTES, PassphraseError, createDecryptStream, createEncryptStream, isPassphraseArchive } from "./passphraseStream";

const PASSPHRASE = "una frase larga y segura 2026";

const MIB = 1024 * 1024;

async function run(input: Buffer, transform: Transform, split = 100_000): Promise<Buffer> {
  const parts: Buffer[] = [];
  for (let at = 0; at < input.length; at += split) parts.push(input.subarray(at, at + split));
  const out: Buffer[] = [];
  await pipeline(
    Readable.from(parts),
    transform,
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        out.push(chunk);
        callback();
      },
    }),
  );
  return Buffer.concat(out);
}

const encrypt = (data: Buffer, passphrase = PASSPHRASE) => run(data, createEncryptStream(passphrase));

const decrypt = (data: Buffer, passphrase = PASSPHRASE) => run(data, createDecryptStream(passphrase));

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PassphraseError) return error.code;
    throw error;
  }
  throw new Error("expected a failure");
}

describe("passphrase envelope", () => {
  it("round trips the sizes around the chunk boundary", async () => {
    for (const size of [1, 1000, MIB - 1, MIB, MIB + 1, 2 * MIB, 5 * MIB]) {
      const data = randomBytes(size);
      const sealed = await encrypt(data);
      expect((await decrypt(sealed)).equals(data), `size ${size}`).toBe(true);
    }
  }, 60_000);

  it("refuses an empty archive", async () => {
    expect(await failure(encrypt(Buffer.alloc(0)))).toBe("EMPTY");
  });

  it("writes the 34 byte header the spec describes", async () => {
    const sealed = await encrypt(Buffer.from("hola"));
    expect(HEADER_BYTES).toBe(34);
    expect(sealed.subarray(0, 4).toString("latin1")).toBe("AIBK");
    expect([...sealed.subarray(4, 10)]).toEqual([1, 1, 15, 8, 1, 20]);
    expect(sealed.length).toBe(34 + 4 + 16);
    expect(isPassphraseArchive(sealed)).toBe(true);
    expect(isPassphraseArchive(Buffer.from("PK\u0003\u0004"))).toBe(false);
  });

  it("uses a fresh salt and nonce each time", async () => {
    const a = await encrypt(Buffer.from("igual"));
    const b = await encrypt(Buffer.from("igual"));
    expect(a.subarray(10, 34).equals(b.subarray(10, 34))).toBe(false);
    expect(a.equals(b)).toBe(false);
  });

  it("refuses a wrong passphrase", async () => {
    const sealed = await encrypt(randomBytes(3000));
    expect(await failure(decrypt(sealed, "otra frase completamente distinta"))).toBe("AUTH");
  });

  it("opens with the NFC and the NFD form of the same passphrase", async () => {
    const data = randomBytes(5000);
    const nfc = "contraseña-ñandú-ÁÉÍ-12345".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    expect(nfc).not.toBe(nfd);
    const sealed = await encrypt(data, nfc);
    expect((await decrypt(sealed, nfd)).equals(data)).toBe(true);
    expect((await decrypt(await encrypt(data, nfd), nfc)).equals(data)).toBe(true);
  });

  it("refuses a flipped byte in any header field", async () => {
    const sealed = await encrypt(randomBytes(3000));
    const codes: Record<number, string> = {
      0: "NOT_ARCHIVE",
      1: "NOT_ARCHIVE",
      2: "NOT_ARCHIVE",
      3: "NOT_ARCHIVE",
      4: "UNSUPPORTED",
      5: "UNSUPPORTED",
      6: "UNSUPPORTED",
      7: "UNSUPPORTED",
      8: "UNSUPPORTED",
      9: "UNSUPPORTED",
    };
    for (let index = 0; index < 34; index += 1) {
      const copy = Buffer.from(sealed);
      copy[index] = (copy[index] ?? 0) ^ 0x01;
      const code = await failure(decrypt(copy));
      expect(code, `header byte ${index}`).toBe(codes[index] ?? "AUTH");
    }
  });

  it("refuses a flipped byte in the body and in the tag", async () => {
    const sealed = await encrypt(randomBytes(3000));
    for (const index of [34, 100, sealed.length - 17, sealed.length - 1]) {
      const copy = Buffer.from(sealed);
      copy[index] = (copy[index] ?? 0) ^ 0xff;
      expect(await failure(decrypt(copy)), `byte ${index}`).toBe("AUTH");
    }
  });

  it("refuses a truncation at a chunk boundary", async () => {
    const sealed = await encrypt(randomBytes(3 * MIB));
    const chunk = MIB + 16;
    expect(await failure(decrypt(sealed.subarray(0, HEADER_BYTES + 2 * chunk)))).toBe("AUTH");
    expect(await failure(decrypt(sealed.subarray(0, HEADER_BYTES + chunk)))).toBe("AUTH");
  }, 30_000);

  it("refuses a truncation inside a chunk and a header-only file", async () => {
    const sealed = await encrypt(randomBytes(2 * MIB));
    expect(await failure(decrypt(sealed.subarray(0, sealed.length - 5)))).toBe("AUTH");
    expect(await failure(decrypt(sealed.subarray(0, HEADER_BYTES)))).toBe("TRUNCATED");
    expect(await failure(decrypt(sealed.subarray(0, 10)))).toBe("TRUNCATED");
    expect(await failure(decrypt(Buffer.alloc(0)))).toBe("TRUNCATED");
  }, 30_000);

  it("refuses two swapped chunks", async () => {
    const sealed = await encrypt(randomBytes(3 * MIB));
    const chunk = MIB + 16;
    const first = sealed.subarray(HEADER_BYTES, HEADER_BYTES + chunk);
    const second = sealed.subarray(HEADER_BYTES + chunk, HEADER_BYTES + 2 * chunk);
    const swapped = Buffer.concat([sealed.subarray(0, HEADER_BYTES), second, first, sealed.subarray(HEADER_BYTES + 2 * chunk)]);
    expect(await failure(decrypt(swapped))).toBe("AUTH");
  }, 30_000);

  it("refuses extra bytes appended after the last chunk", async () => {
    const sealed = await encrypt(randomBytes(1000));
    expect(await failure(decrypt(Buffer.concat([sealed, randomBytes(40)])))).toBe("AUTH");
  });

  it("refuses scrypt parameters other than the fixed ones", async () => {
    const sealed = await encrypt(Buffer.from("hola mundo"));
    const withParam = (index: number, value: number) => {
      const copy = Buffer.from(sealed);
      copy[index] = value;
      return copy;
    };
    expect(await failure(decrypt(withParam(6, 14)))).toBe("UNSUPPORTED");
    expect(await failure(decrypt(withParam(6, 25)))).toBe("UNSUPPORTED");
    expect(await failure(decrypt(withParam(7, 16)))).toBe("UNSUPPORTED");
    expect(await failure(decrypt(withParam(8, 4)))).toBe("UNSUPPORTED");
    expect(await failure(decrypt(withParam(9, 30)))).toBe("UNSUPPORTED");
    expect(await failure(decrypt(withParam(5, 2)))).toBe("UNSUPPORTED");
    expect(await failure(decrypt(withParam(4, 2)))).toBe("UNSUPPORTED");
  });

  it("refuses data that is not an envelope", async () => {
    expect(await failure(decrypt(Buffer.from("PK\u0003\u0004 esto es un zip normal con bastante contenido de relleno")))).toBe("NOT_ARCHIVE");
  });

  it("never puts the passphrase in an error message", async () => {
    const sealed = await encrypt(randomBytes(500));
    try {
      await decrypt(sealed, "frase-secreta-que-no-debe-aparecer");
      throw new Error("expected a failure");
    } catch (error) {
      expect(String((error as Error).message)).not.toContain("frase-secreta");
    }
  });
});
