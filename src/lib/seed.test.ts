import { describe, expect, it } from "vitest";

describe("demo seed", () => {
  it("creates the sample client with real encrypted documents", async () => {
    process.env.SEED_DEMO_DATA = "true";
    const { getClient } = await import("./clientService");
    const { readDecrypted } = await import("./fileStore");
    const client = getClient("c-palmas");
    expect(client.credentials.sisalril.user).toBe("PALMAS_SISALRIL");
    expect(client.credentials.mipyme).toEqual({ user: "PALMAS_MIPYME", password: "Mipyme2026*" });
    expect(getClient("c-caribe").credentials.mipyme).toEqual({ user: "", password: "" });
    expect(client.attachments).toHaveLength(4);
    expect(client.certificateFile?.name).toBe("CERTIFICADO_DE_PRUEBA.p12");
    const certificate = await readDecrypted(client.certificateFile!.storedName);
    expect(certificate[0]).toBe(0x30);
    expect(certificate.toString("latin1")).toContain("ACCOUNTAI PLACEHOLDER NOT A REAL CERTIFICATE");
    expect(getClient("c-caribe").certificateFile).toBeNull();
    const { buildPlainText } = await import("./exportText");
    const { credentials, company, rnc, name, status } = client;
    const sheet = buildPlainText({ rnc, name, status, company, credentials }, client.certificateFile!.name);
    expect(sheet).toContain("Certificado digital: archivo CERTIFICADO_DE_PRUEBA.p12 | clave CertDigital#2026");
    expect(sheet.toLowerCase()).not.toContain("recepción");
    const pdf = await readDecrypted(client.attachments[0]!.storedName);
    expect(pdf.subarray(0, 4).toString("latin1")).toBe("%PDF");
    const png = await readDecrypted(client.attachments[1]!.storedName);
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
  });
});
