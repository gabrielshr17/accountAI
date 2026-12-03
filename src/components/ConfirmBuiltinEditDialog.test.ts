import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConfirmBuiltinEditDialog } from "./ConfirmBuiltinEditDialog";

function render(props: Partial<Parameters<typeof ConfirmBuiltinEditDialog>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(ConfirmBuiltinEditDialog, {
      typeName: "DGII",
      changes: [
        { field: "url", from: "https://old.do", to: "https://new.do" },
        { field: "fields.clave", from: "", to: "••••", masked: true, changed: true },
      ],
      busy: false,
      error: "",
      notice: "",
      onConfirm: () => undefined,
      onCancel: () => undefined,
      ...props,
    }),
  );
}

describe("ConfirmBuiltinEditDialog", () => {
  it("is a modal dialog listing each change as old and new", () => {
    const html = render();
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("URL");
    expect(html).toContain("https://old.do");
    expect(html).toContain("https://new.do");
    expect(html).toContain("Campo clave");
    expect(html).toContain("••••");
  });

  it("has Confirmar and Cancelar buttons with 44px targets", () => {
    const html = render();
    expect(html).toContain("Confirmar");
    expect(html).toContain("Cancelar");
    expect(html).toContain("min-h-11");
  });

  it("disables actions while busy and shows errors and notices", () => {
    const html = render({ busy: true, error: "Falló", notice: "La confirmación venció" });
    expect(html).toContain("disabled");
    expect(html).toContain("Falló");
    expect(html).toContain("La confirmación venció");
  });

  it("states when nothing changed", () => {
    expect(render({ changes: [] })).toContain("No hay cambios");
  });
});
