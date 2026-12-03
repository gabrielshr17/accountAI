import { describe, expect, it } from "vitest";
import { CERTIFICATE_MAX_SIZE, certificateDisplayName, contentDispositionFor, validateCertificateUpload } from "./certificate";

const valid = (size = 200): Buffer => {
  const data = Buffer.alloc(size, 1);
  data[0] = 0x30;
  return data;
};

describe("validateCertificateUpload", () => {
  it("accepts p12 and pfx files with the usual browser types", () => {
    expect(() => validateCertificateUpload("cert.p12", "application/x-pkcs12", valid())).not.toThrow();
    expect(() => validateCertificateUpload("cert.p12", "application/pkcs12", valid())).not.toThrow();
    expect(() => validateCertificateUpload("cert.p12", "application/octet-stream", valid())).not.toThrow();
    expect(() => validateCertificateUpload("CERT.PFX", "", valid())).not.toThrow();
  });

  it("rejects other extensions and types", () => {
    for (const [name, mime] of [
      ["cert.pem", "application/x-pkcs12"],
      ["cert.p12.exe", "application/x-pkcs12"],
      ["cert.png", "image/png"],
      ["cert.p12", "image/png"],
      ["cert", "application/octet-stream"],
    ] as const) {
      expect(() => validateCertificateUpload(name, mime, valid()), `${name} ${mime}`).toThrow(/\.p12 o \.pfx/);
    }
  });

  it("enforces the size boundaries", () => {
    expect(() => validateCertificateUpload("cert.p12", "", valid(CERTIFICATE_MAX_SIZE))).not.toThrow();
    expect(() => validateCertificateUpload("cert.p12", "", valid(CERTIFICATE_MAX_SIZE + 1))).toThrow(/1 MB/);
    expect(() => validateCertificateUpload("cert.p12", "", Buffer.alloc(0))).toThrow(/vacío/);
  });

  it("checks the PKCS#12 signature", () => {
    const message = /PKCS#12 válido/;
    expect(() => validateCertificateUpload("cert.p12", "", Buffer.from("%PDF-1.4 text"))).toThrow(message);
    expect(() => validateCertificateUpload("cert.p12", "", Buffer.alloc(50))).toThrow(message);
    expect(() => validateCertificateUpload("cert.p12", "", Buffer.from([0x30, 0x00, 0x00]))).toThrow(message);
    expect(() => validateCertificateUpload("cert.p12", "", Buffer.from([0x30, 0x80, 0x02, 0x01]))).not.toThrow();
  });

  it("reports errors as 400", () => {
    try {
      validateCertificateUpload("cert.txt", "text/plain", valid());
      throw new Error("should have thrown");
    } catch (error) {
      expect((error as { status?: number }).status).toBe(400);
    }
  });
});

describe("certificateDisplayName", () => {
  it("keeps only the file name and truncates long names", () => {
    expect(certificateDisplayName(String.raw`..\..\x.p12`)).toBe("x.p12");
    expect(certificateDisplayName("C:/Users/saint/Downloads/mi cert.p12")).toBe("mi cert.p12");
    expect(certificateDisplayName(`${"a".repeat(200)}.p12`)).toHaveLength(120);
  });

  it("keeps the extension when a long name is shortened", () => {
    expect(certificateDisplayName(`${"b".repeat(300)}.pfx`).endsWith(".pfx")).toBe(true);
    expect(certificateDisplayName(`${"c".repeat(300)}.P12`).endsWith(".P12")).toBe(true);
  });

  it("never produces a lone surrogate, so the download header can always be built", () => {
    const name = `${"d".repeat(118)}\u{1F600}\u{1F600}.p12`;
    expect(certificateDisplayName(name).isWellFormed()).toBe(true);
    expect(() => contentDispositionFor(name)).not.toThrow();
    expect(() => contentDispositionFor("\ud83d.p12")).not.toThrow();
  });
});

describe("contentDispositionFor", () => {
  it("builds an attachment header with an ascii fallback and an encoded name", () => {
    const header = contentDispositionFor("Certificación ñ.p12");
    expect(header.startsWith("attachment;")).toBe(true);
    expect(header).toContain("filename*=UTF-8''Certificaci%C3%B3n%20%C3%B1.p12");
    expect(header).toContain('filename="Certificaci_n _.p12"');
  });

  it("never lets quotes or line breaks into the header", () => {
    const header = contentDispositionFor('evil".p12\r\nSet-Cookie: x=1');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.match(/"/g)).toHaveLength(2);
  });
});
