import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConfirmBuiltinEditDialog } from "./ConfirmBuiltinEditDialog";
import { CustomAccessCard } from "./CustomAccessCard";
import type { AccessType } from "@/lib/types";

const baseType: AccessType = {
  id: "custom-1",
  slug: "custom-1",
  name: "Portal sin enlace",
  shortName: "SIN",
  url: "",
  host: "",
  group: "consulta",
  fields: [{ key: "usuario", label: "Usuario", kind: "text", required: false }],
  sortOrder: 1,
  builtin: false,
  active: true,
};

describe("CustomAccessCard accessibility", () => {
  it("omits the portal chip when the type has no URL", () => {
    const html = renderToStaticMarkup(createElement(CustomAccessCard, { accessType: baseType, custom: undefined, onChange: () => undefined }));
    expect(html).not.toContain('href=""');
    expect(html).not.toContain("Abrir");
  });

  it("renders the portal chip when the type has a URL", () => {
    const html = renderToStaticMarkup(
      createElement(CustomAccessCard, {
        accessType: { ...baseType, url: "https://portal.example.do", host: "portal.example.do", shortName: "Portal" },
        custom: undefined,
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('href="https://portal.example.do"');
    expect(html).toContain('aria-label="Abrir Portal (portal.example.do)"');
  });
});

describe("ConfirmBuiltinEditDialog accessibility", () => {
  it("uses the DESIGN dialog width from 768px up", () => {
    const html = renderToStaticMarkup(
      createElement(ConfirmBuiltinEditDialog, {
        typeName: "DGII",
        changes: [{ field: "url", from: "https://old.do", to: "https://new.do" }],
        busy: false,
        error: "",
        notice: "",
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain("max-w-sm");
    expect(html).not.toContain("max-w-xl");
  });
});
