import { describe, expect, it } from "vitest";
import { sampleClient } from "../../test/fixtures";
import { buildPlainText } from "./exportText";

describe("buildPlainText", () => {
  it("names the certificate file and never mentions a reception note", () => {
    const input = sampleClient();
    input.credentials.certificado = { password: "CertDigital#2026" };
    const text = buildPlainText(input, "CERTIFICADO_DE_PRUEBA.p12");
    expect(text).toContain("Certificado digital: archivo CERTIFICADO_DE_PRUEBA.p12 | clave CertDigital#2026");
    expect(text.toLowerCase()).not.toContain("recepción");
  });

  it("exports the mipyme user and password after idoppril", () => {
    const input = sampleClient();
    input.credentials.idoppril = { user: "idop", password: "idopPass" };
    input.credentials.mipyme = { user: "101010632", password: "MipymePass-1" };
    const text = buildPlainText(input, null);
    expect(text).toContain("MIPyME: 101010632 / MipymePass-1");
    expect(text.indexOf("IDOPPRIL:")).toBeLessThan(text.indexOf("MIPyME:"));
    expect(text.indexOf("MIPyME:")).toBeLessThan(text.indexOf("ERP:"));
  });

  it("says there is no file when none is loaded", () => {
    expect(buildPlainText(sampleClient(), null)).toContain("Certificado digital: archivo ninguno | clave");
  });
});
