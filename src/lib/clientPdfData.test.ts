import { describe, expect, it } from "vitest";
import { buildAccessSections } from "./clientPdfData";
import { emptyClientInput, type AccessType } from "./types";

function customType(overrides: Partial<AccessType> = {}): AccessType {
  return {
    id: "custom-1",
    slug: "banco",
    name: "Banco Popular",
    shortName: "Banco",
    url: "https://example.do",
    host: "example.do",
    group: "credenciales",
    fields: [
      { key: "user", label: "Usuario", kind: "text", required: false },
      { key: "pass", label: "Clave", kind: "secret", required: false },
    ],
    sortOrder: 1,
    builtin: false,
    active: true,
    ...overrides,
  };
}

function flatten(sections: ReturnType<typeof buildAccessSections>): string {
  return sections.flatMap((s) => [s.title, ...s.rows.flatMap((r) => [r.label, r.value])]).join("\n");
}

describe("buildAccessSections", () => {
  it("returns no sections when every credential is empty", () => {
    expect(buildAccessSections(emptyClientInput().credentials, [])).toEqual([]);
  });

  it("includes text accesses and the certificate password", () => {
    const credentials = emptyClientInput().credentials;
    credentials.dgii.password = "SuperSecretDgii1";
    credentials.dgii.email = "dgii@acme.do";
    credentials.tss.password = "TssPass1";
    credentials.tss.qa[0] = { question: "Mascota", answer: "Firulais" };
    credentials.sisalril = { user: "sis", password: "SisPass" };
    credentials.sirla = { password: "SirlaPass", email: "sirla@acme.do" };
    credentials.idoppril = { user: "ido", password: "IdoPass" };
    credentials.mipyme = { user: "mip", password: "MipPass" };
    credentials.erp = { user: "erp", password: "ErpPass" };
    credentials.libro = { user: "lib", password: "LibPass" };
    credentials.certificado.password = "CertDigital#2026";
    credentials.facturador.password = "FactPass";
    credentials.card.user = "cardUser";
    credentials.card.password = "CardPass";
    const text = flatten(buildAccessSections(credentials, []));
    for (const value of [
      "SuperSecretDgii1",
      "dgii@acme.do",
      "TssPass1",
      "Mascota",
      "Firulais",
      "SisPass",
      "SirlaPass",
      "IdoPass",
      "MipPass",
      "ErpPass",
      "LibPass",
      "CertDigital#2026",
      "FactPass",
      "cardUser",
      "CardPass",
    ]) {
      expect(text).toContain(value);
    }
  });

  it("never exposes the card matrix, codes, serial or certificate file", () => {
    const credentials = emptyClientInput().credentials;
    credentials.certificado.password = "CertDigital#2026";
    credentials.card = {
      ...credentials.card,
      user: "cardUser",
      matrix: { A1: "45", B2: "77" },
      codes: { "1": "11111", "2": "22222" },
      serial: "0000001191458",
      sourceAttachmentId: "att-1",
    };
    const text = flatten(buildAccessSections(credentials, []));
    for (const forbidden of ["11111", "22222", "0000001191458", "CERT_PRUEBA", "A1", "B2", "att-1", "Matriz"]) {
      expect(text).not.toContain(forbidden);
    }
    expect(text).toContain("CertDigital#2026");
  });

  it("omits empty rows and sections", () => {
    const credentials = emptyClientInput().credentials;
    credentials.dgii.password = "x";
    const sections = buildAccessSections(credentials, []);
    expect(sections).toHaveLength(1);
    expect(sections[0].rows).toEqual([{ label: "Clave de acceso", value: "x" }]);
  });

  it("adds active custom access types with their values", () => {
    const credentials = emptyClientInput().credentials;
    credentials.custom = { "custom-1": { user: "juan", pass: "BancoPass" }, "custom-2": { user: "otro" } };
    const sections = buildAccessSections(credentials, [customType(), customType({ id: "custom-2", name: "Inactivo", active: false })]);
    expect(sections).toEqual([
      {
        title: "Banco Popular",
        rows: [
          { label: "Usuario", value: "juan" },
          { label: "Clave", value: "BancoPass" },
        ],
      },
    ]);
  });
});
