import type { ClientInput } from "./types";

export function buildPlainText(c: ClientInput, certificateName: string | null): string {
  const k = c.credentials;
  const lines = [
    `FICHA DE CLIENTE - ACCOUNTAI`,
    `Razón Social: ${c.name}`,
    `RNC: ${c.rnc}`,
    `Estado: ${c.status}`,
    `Actividad: ${c.company.activity}`,
    `Administración Local: ${c.company.localAdmin}`,
    `Dirección: ${c.company.address}`,
    `Sucursales: ${c.company.branches.join(" | ")}`,
    `Teléfonos: ${c.company.phones.join(", ")}`,
    `Correos: ${c.company.emails.join(", ")}`,
    `Web: ${c.company.website}`,
    `Cédula representante: ${c.company.representativeCedula}`,
    ``,
    `SOCIOS`,
    ...c.company.partners.map((p) => `- ${p.name} (${p.role}) Cédula ${p.cedula} Tel ${p.phone}`),
    ``,
    `DGII OFV: clave ${k.dgii.password} | correo ${k.dgii.email}`,
    `TSS: clave ${k.tss.password} | cédula ${k.tss.cedula} | tel ${k.tss.phone}`,
    ...k.tss.qa.map((q, i) => `  P${i + 1}: ${q.question} -> ${q.answer}`),
    `SISALRIL: ${k.sisalril.user} / ${k.sisalril.password}`,
    `SIRLA: clave ${k.sirla.password} | correo ${k.sirla.email}`,
    `IDOPPRIL: ${k.idoppril.user} / ${k.idoppril.password}`,
    `MIPyME: ${k.mipyme.user} / ${k.mipyme.password}`,
    `ERP: ${k.erp.user} / ${k.erp.password}`,
    `Libro de Ventas: ${k.libro.user} / ${k.libro.password}`,
    `Certificado digital: archivo ${certificateName ?? "ninguno"} | clave ${k.certificado.password}`,
    `Facturador electrónico gratuito: clave ${k.facturador.password}`,
    `Tarjeta DGII (${k.card.type}): ${k.card.user} / ${k.card.password}`,
    `  Matriz: ${Object.entries(k.card.matrix)
      .map(([a, b]) => `${a}=${b}`)
      .join(", ")}`,
    ...cardCodeLines(k.card),
  ];
  return lines.join("\n");
}

function cardCodeLines(card: ClientInput["credentials"]["card"]): string[] {
  const codes = Object.entries(card.codes);
  if (codes.length === 0) return [];
  return [`  Serie tarjeta: ${card.serial}`, `  Códigos tarjeta: ${codes.map(([index, code]) => `${index}=${code}`).join(", ")}`];
}
