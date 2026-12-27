import type { PdfAccess, PdfAccessSection } from "./clientPdf";
import { activeCustomTypes } from "./portals";
import type { AccessType, Credentials } from "./types";

type Row = { label: string; value: string };

function section(title: string, rows: Row[]): PdfAccessSection {
  return { title, rows: rows.filter((row) => row.value.trim() !== "") };
}

export function buildAccessSections(credentials: Credentials, accessTypes: AccessType[]): PdfAccess {
  const c = credentials;
  const card = c.card;
  const builtin: PdfAccessSection[] = [
    section("DGII - Oficina Virtual (OFV)", [
      { label: "Clave de acceso", value: c.dgii.password },
      { label: "Correo registrado", value: c.dgii.email },
    ]),
    section("TSS - Tesorería de la Seguridad Social", [
      { label: "Clave de acceso", value: c.tss.password },
      { label: "Cédula del representante", value: c.tss.cedula },
      { label: "Teléfono registrado", value: c.tss.phone },
      ...c.tss.qa.flatMap((qa, index) => [
        { label: `Pregunta ${index + 1}`, value: qa.question },
        { label: `Respuesta ${index + 1}`, value: qa.answer },
      ]),
    ]),
    section("SISALRIL", [
      { label: "Usuario", value: c.sisalril.user },
      { label: "Contraseña", value: c.sisalril.password },
    ]),
    section("SIRLA (Min. Trabajo)", [
      { label: "Clave de acceso", value: c.sirla.password },
      { label: "Correo", value: c.sirla.email },
    ]),
    section("IDOPPRIL", [
      { label: "Usuario", value: c.idoppril.user },
      { label: "Contraseña", value: c.idoppril.password },
    ]),
    section("MIPyME - Ventanilla Virtual", [
      { label: "Usuario", value: c.mipyme.user },
      { label: "Contraseña", value: c.mipyme.password },
    ]),
    section("ERP Facturación", [
      { label: "Usuario", value: c.erp.user },
      { label: "Contraseña", value: c.erp.password },
    ]),
    section("Libro de Ventas", [
      { label: "Usuario", value: c.libro.user },
      { label: "Contraseña", value: c.libro.password },
    ]),
    section("Certificado digital", [{ label: "Clave del certificado", value: c.certificado.password }]),
    section("Facturador Electrónico Gratuito", [{ label: "Clave de acceso", value: c.facturador.password }]),
    section("Tarjeta DGII", [
      { label: "Usuario", value: card.user },
      { label: "Contraseña", value: card.password },
    ]),
  ];
  const custom = activeCustomTypes(accessTypes).map((type) =>
    section(
      type.name,
      type.fields.map((field) => ({ label: field.label, value: c.custom?.[type.id]?.[field.key] ?? "" })),
    ),
  );
  return [...builtin, ...custom].filter((entry) => entry.rows.length > 0);
}
