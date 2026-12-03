import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CustomAccessCard } from "./CustomAccessCard";
import type { AccessType } from "@/lib/types";

const accessType: AccessType = {
  id: "uaf-1",
  slug: "uaf",
  name: "UAF - Unidad de Analisis Financiero",
  shortName: "UAF",
  url: "https://uaf.gob.do/login",
  host: "uaf.gob.do",
  group: "credenciales",
  fields: [
    { key: "usuario", label: "Usuario", kind: "text", required: true },
    { key: "clave", label: "Clave", kind: "secret", required: true },
    { key: "correo", label: "Correo", kind: "email", required: false },
    { key: "tel", label: "Telefono", kind: "phone", required: false },
    { key: "sitio", label: "Sitio", kind: "url", required: false },
  ],
  sortOrder: 1,
  builtin: false,
  active: true,
};

function render(custom: Record<string, Record<string, string>> | undefined): string {
  return renderToStaticMarkup(createElement(CustomAccessCard, { accessType, custom, onChange: () => undefined }));
}

describe("CustomAccessCard", () => {
  const html = render({ "uaf-1": { usuario: "ana", clave: "s3cret", correo: "a@b.do", tel: "8095550000", sitio: "https://x.do" } });

  it("renders title and a safe portal link", () => {
    expect(html).toContain("UAF - Unidad de Analisis Financiero");
    expect(html).toContain('href="https://uaf.gob.do/login"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("renders five inputs with the right types", () => {
    expect(html.match(/<input/g)).toHaveLength(5);
    expect(html).toContain('type="email"');
    expect(html).toContain('type="tel"');
    expect(html).toContain('type="url"');
    expect(html).toContain('type="password"');
    expect(html).toContain('value="ana"');
  });

  it("masks only the secret field and offers reveal for it", () => {
    expect(html.match(/type="password"/g)).toHaveLength(1);
    expect(html.match(/aria-label="Revelar"/g)).toHaveLength(1);
  });

  it("offers a copy button per field", () => {
    expect(html.match(/aria-label="Copiar /g)).toHaveLength(5);
  });

  it("renders empty values when custom is missing", () => {
    const empty = render(undefined);
    expect(empty.match(/value=""/g)).toHaveLength(5);
  });
});
