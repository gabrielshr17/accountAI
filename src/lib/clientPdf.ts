import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from "pdf-lib";
import { COMPLIANCE_TIME_ZONE } from "./complianceConfig";
import type { ClientRecord, ClientStatus } from "./types";

export interface PdfAccessSection {
  title: string;
  rows: { label: string; value: string }[];
}

export type PdfAccess = PdfAccessSection[];

export interface ClientPdfInput {
  client: Pick<ClientRecord, "name" | "rnc" | "status" | "company">;
  access: PdfAccess | null;
  now: Date;
}

interface MeasuringFont {
  widthOfTextAtSize(text: string, size: number): number;
}

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  mono: PDFFont;
}

interface Field {
  label: string;
  values: string[];
  mono?: boolean;
}

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 48;
const MARGIN_TOP = 56;
const CONTENT_BOTTOM = 78;
const HEADER_RESERVED_BELOW_NAME = 6 + 36 + 18 + 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const COLUMN_GAP = 16;
const COLUMN_WIDTH = (CONTENT_WIDTH - COLUMN_GAP) / 2;
const EMPTY_VALUE = "—";
const NO_RECORDS = "Sin registros";
const CONFIDENTIAL_TEXT = "CONFIDENCIAL: contiene claves. No lo reenvíe ni lo deje en descargas compartidas.";
const TITLE = "Ficha de cliente";
const BRAND_NAME = "AccountAI";
const MAX_SLUG_LENGTH = 40;

const COLORS = {
  ink: "#0F172A",
  inkSoft: "#334155",
  muted: "#64748B",
  brand: "#00B39E",
  brandDeep: "#008B7A",
  line: "#E2E8F0",
  surface: "#F1F5F9",
  warn: "#D97706",
  white: "#FFFFFF",
} as const;

const STATUS_LABELS: Record<ClientStatus, string> = { ACTIVO: "Activo", PENDIENTE_DGII: "Pendiente DGII", INACTIVO: "Inactivo" };

const CP1252_EXTRAS: ReadonlySet<number> = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122,
  0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

function color(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
}

export function toWinAnsi(text: string): string {
  let result = "";
  for (const char of text.normalize("NFC")) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "\n") result += " ";
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) continue;
    else if (code === 0xa0) result += " ";
    else if (code <= 0x7e || (code >= 0xa1 && code <= 0xff) || CP1252_EXTRAS.has(code)) result += char;
    else result += "?";
  }
  return result;
}

export function wrapText(text: string, font: MeasuringFont, size: number, maxWidth: number): string[] {
  const words = toWinAnsi(text)
    .split(/\s+/)
    .filter((word) => word !== "");
  const lines: string[] = [];
  let current = "";
  const fits = (value: string): boolean => font.widthOfTextAtSize(value, size) <= maxWidth;
  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (fits(candidate)) {
      current = candidate;
      continue;
    }
    if (current !== "") lines.push(current);
    current = "";
    let rest = Array.from(word);
    while (rest.length > 0 && !fits(rest.join(""))) {
      let take = 1;
      while (take < rest.length - 1 && fits(rest.slice(0, take + 1).join(""))) take += 1;
      lines.push(rest.slice(0, take).join(""));
      rest = rest.slice(take);
    }
    current = rest.join("");
  }
  if (current !== "") lines.push(current);
  return lines;
}

function truncate(text: string, font: MeasuringFont, size: number, maxWidth: number): string {
  const clean = toWinAnsi(text);
  if (font.widthOfTextAtSize(clean, size) <= maxWidth) return clean;
  const chars = Array.from(clean);
  while (chars.length > 0 && font.widthOfTextAtSize(`${chars.join("")}…`, size) > maxWidth) chars.pop();
  return `${chars.join("")}…`;
}

const clockFormat = new Intl.DateTimeFormat("es-DO", {
  timeZone: COMPLIANCE_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function formatSantoDomingo(date: Date): { date: string; time: string; stamp: string } {
  const parts = Object.fromEntries(clockFormat.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    date: `${parts.day}/${parts.month}/${parts.year}`,
    time: `${parts.hour}:${parts.minute}`,
    stamp: `${parts.year}${parts.month}${parts.day}`,
  };
}

function slugify(text: string): string {
  const slug = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");
  return slug === "" ? "cliente" : slug;
}

export function pdfFileName(name: string, rnc: string, date: Date, withAccess: boolean): string {
  const slug = slugify(`${rnc} ${name}`);
  return `ficha-${slug}-${formatSantoDomingo(date).stamp}${withAccess ? "-con-accesos" : ""}.pdf`;
}

export function pdfContentDisposition(fileName: string): string {
  const clean = fileName.replace(/[\r\n]/g, "");
  const ascii = clean.replace(/[^A-Za-z0-9._ -]/g, "_");
  const encoded = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

class Layout {
  readonly pages: PDFPage[] = [];
  readonly accessPages = new Set<number>();
  private page!: PDFPage;
  private y = 0;

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts,
    private readonly input: ClientPdfInput,
  ) {}

  start(): void {
    this.newPage();
  }

  private newPage(): void {
    this.page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.pages.push(this.page);
    this.y = PAGE_HEIGHT - MARGIN_TOP;
    if (this.pages.length === 1) this.drawFirstHeader();
    else this.drawCompactHeader();
  }

  private ensure(height: number): void {
    if (this.y - height < CONTENT_BOTTOM) this.newPage();
  }

  private markAccess(): void {
    this.accessPages.add(this.pages.length - 1);
  }

  private text(value: string, x: number, baseline: number, size: number, font: PDFFont, colorHex: string): void {
    this.page.drawText(toWinAnsi(value), { x, y: baseline, size, font, color: color(colorHex) });
  }

  private rect(x: number, y: number, width: number, height: number, colorHex: string): void {
    this.page.drawRectangle({ x, y, width, height, color: color(colorHex) });
  }

  private rule(y: number): void {
    this.page.drawLine({ start: { x: MARGIN_X, y }, end: { x: PAGE_WIDTH - MARGIN_X, y }, thickness: 0.75, color: color(COLORS.line) });
  }

  private drawFirstHeader(): void {
    const { regular, bold, mono } = this.fonts;
    const top = this.y;
    const tileY = top - 28;
    this.rect(MARGIN_X, tileY, 28, 28, COLORS.ink);
    const letterWidth = bold.widthOfTextAtSize("A", 16);
    this.text("A", MARGIN_X + (28 - letterWidth) / 2, tileY + 8, 16, bold, COLORS.brand);
    this.text(BRAND_NAME, MARGIN_X + 38, tileY + 15, 14, bold, COLORS.ink);
    this.text(TITLE, MARGIN_X + 38, tileY + 3, 9, regular, COLORS.muted);
    const clock = formatSantoDomingo(this.input.now);
    const stamp = `Generado: ${clock.date} ${clock.time} (hora de Santo Domingo)`;
    this.text(stamp, PAGE_WIDTH - MARGIN_X - regular.widthOfTextAtSize(toWinAnsi(stamp), 9), tileY + 10, 9, regular, COLORS.muted);
    this.rule(tileY - 12);
    this.y = tileY - 30;
    const wrappedName = wrapText(this.input.client.name || EMPTY_VALUE, bold, 22, CONTENT_WIDTH);
    const maxNameLines = Math.max(1, Math.floor((this.y - CONTENT_BOTTOM - HEADER_RESERVED_BELOW_NAME) / 28));
    const nameLines =
      wrappedName.length <= maxNameLines
        ? wrappedName
        : [...wrappedName.slice(0, maxNameLines - 1), truncate(`${wrappedName[maxNameLines - 1]}…`, bold, 22, CONTENT_WIDTH)];
    for (const line of nameLines) {
      this.text(line, MARGIN_X, this.y - 20, 22, bold, COLORS.ink);
      this.y -= 28;
    }
    this.y -= 6;
    this.rect(MARGIN_X, this.y - 36, 240, 36, COLORS.surface);
    this.rect(MARGIN_X, this.y - 36, 3, 36, COLORS.brand);
    this.text("RNC", MARGIN_X + 14, this.y - 13, 8, bold, COLORS.muted);
    this.text(this.input.client.rnc || EMPTY_VALUE, MARGIN_X + 14, this.y - 29, 13, mono, COLORS.ink);
    this.y -= 36 + 18;
  }

  private drawCompactHeader(): void {
    const { bold, mono } = this.fonts;
    const rnc = toWinAnsi(this.input.client.rnc || EMPTY_VALUE);
    const rncWidth = mono.widthOfTextAtSize(rnc, 10);
    const name = truncate(this.input.client.name || EMPTY_VALUE, bold, 10, CONTENT_WIDTH - rncWidth - 16);
    this.text(name, MARGIN_X, this.y - 10, 10, bold, COLORS.ink);
    this.text(rnc, PAGE_WIDTH - MARGIN_X - rncWidth, this.y - 10, 10, mono, COLORS.muted);
    this.rule(this.y - 20);
    this.y -= 38;
  }

  section(title: string, followingHeight = 40): void {
    this.ensure(30 + followingHeight);
    this.y -= 10;
    this.rect(MARGIN_X, this.y - 17, 4, 16, COLORS.brand);
    this.text(title, MARGIN_X + 12, this.y - 14, 14, this.fonts.bold, COLORS.ink);
    this.y -= 30;
  }

  private fieldLines(field: Field, width: number): string[] {
    const font = field.mono ? this.fonts.mono : this.fonts.regular;
    const values = field.values.length === 0 ? [EMPTY_VALUE] : field.values;
    return values.flatMap((value) => {
      const lines = wrapText(value, font, 11, width);
      return lines.length === 0 ? [EMPTY_VALUE] : lines;
    });
  }

  fieldRow(fields: Field[]): void {
    const width = fields.length === 1 ? CONTENT_WIDTH : COLUMN_WIDTH;
    const prepared = fields.map((field) => ({ field, lines: this.fieldLines(field, width) }));
    const tallest = Math.max(...prepared.map((p) => p.lines.length));
    const usable = PAGE_HEIGHT - MARGIN_TOP - CONTENT_BOTTOM;
    const full = 14 + tallest * 15 + 8;
    if (fields.length > 1 && full > usable) {
      for (const field of fields) this.fieldRow([field]);
      return;
    }
    if (full <= usable) this.ensure(full);
    else this.ensure(14 + 15 + 8);
    let endY = this.y;
    prepared.forEach(({ field, lines }, column) => {
      const x = MARGIN_X + column * (COLUMN_WIDTH + COLUMN_GAP);
      const font = field.mono ? this.fonts.mono : this.fonts.regular;
      let y = this.y;
      this.text(field.label, x, y - 9, 10, this.fonts.bold, COLORS.muted);
      y -= 14;
      for (const line of lines) {
        if (fields.length === 1 && y - 15 < CONTENT_BOTTOM) {
          this.newPage();
          y = this.y;
        }
        this.text(line, x, y - 11, 11, font, COLORS.inkSoft);
        y -= 15;
      }
      if (fields.length === 1) endY = y;
    });
    this.y = (fields.length === 1 ? endY : this.y - 14 - tallest * 15) - 8;
  }

  partners(partners: ClientPdfInput["client"]["company"]["partners"]): void {
    if (partners.length === 0) {
      this.fieldRow([{ label: "Socios", values: [NO_RECORDS] }]);
      return;
    }
    for (const partner of partners) {
      const nameLines = wrapText(partner.name.trim() === "" ? EMPTY_VALUE : partner.name, this.fonts.bold, 11, CONTENT_WIDTH);
      const columns: Field[] = [
        { label: "Cargo", values: [partner.role.trim() === "" ? EMPTY_VALUE : partner.role] },
        { label: "Cédula", values: [partner.cedula.trim() === "" ? EMPTY_VALUE : partner.cedula], mono: true },
        { label: "Teléfono", values: [partner.phone.trim() === "" ? EMPTY_VALUE : partner.phone], mono: true },
      ];
      const columnWidth = (CONTENT_WIDTH - COLUMN_GAP * 2) / 3;
      const prepared = columns.map((column) => ({ column, lines: this.fieldLines(column, columnWidth) }));
      const tallest = Math.max(...prepared.map((p) => p.lines.length));
      const height = nameLines.length * 15 + 6 + 14 + tallest * 15 + 12;
      if (height > PAGE_HEIGHT - MARGIN_TOP - CONTENT_BOTTOM) {
        this.tallPartner(nameLines, columns);
        continue;
      }
      this.ensure(height);
      let y = this.y;
      for (const line of nameLines) {
        this.text(line, MARGIN_X, y - 11, 11, this.fonts.bold, COLORS.ink);
        y -= 15;
      }
      y -= 6;
      prepared.forEach(({ column, lines }, index) => {
        const x = MARGIN_X + index * (columnWidth + COLUMN_GAP);
        const font = column.mono ? this.fonts.mono : this.fonts.regular;
        this.text(column.label, x, y - 9, 10, this.fonts.bold, COLORS.muted);
        lines.forEach((line, row) => this.text(line, x, y - 14 - 11 - row * 15, 11, font, COLORS.inkSoft));
      });
      y -= 14 + tallest * 15 + 4;
      this.rule(y);
      this.y = y - 8;
    }
  }

  private tallPartner(nameLines: string[], columns: Field[]): void {
    for (const line of nameLines) {
      this.ensure(15);
      this.text(line, MARGIN_X, this.y - 11, 11, this.fonts.bold, COLORS.ink);
      this.y -= 15;
    }
    this.y -= 6;
    for (const column of columns) this.fieldRow([column]);
    this.rule(this.y + 4);
    this.y -= 4;
  }

  accessBlock(access: PdfAccess): void {
    this.ensure(this.bandHeight() + 12 + 30 + 60);
    this.drawBand();
    this.markAccess();
    this.section("Accesos", 60);
    this.markAccess();
    const rows = access.flatMap((section) => section.rows);
    if (rows.length === 0) {
      this.fieldRow([{ label: "Accesos", values: ["Sin accesos registrados"] }]);
      return;
    }
    for (const section of access) {
      if (section.rows.length === 0) continue;
      this.ensure(22 + 30);
      this.text(section.title, MARGIN_X, this.y - 12, 12, this.fonts.bold, COLORS.brandDeep);
      this.markAccess();
      this.y -= 22;
      for (const row of section.rows) this.accessRow(row);
      this.y -= 6;
    }
  }

  private accessRow(row: { label: string; value: string }): void {
    const labelWidth = 150;
    const valueX = MARGIN_X + labelWidth + 10;
    const valueWidth = CONTENT_WIDTH - labelWidth - 10;
    const labelLines = wrapText(row.label, this.fonts.bold, 10, labelWidth);
    const valueLines = wrapText(row.value, this.fonts.mono, 10, valueWidth);
    const lines = Math.max(labelLines.length, valueLines.length, 1);
    if (lines * 14 + 6 > PAGE_HEIGHT - MARGIN_TOP - CONTENT_BOTTOM) {
      for (let index = 0; index < lines; index += 1) {
        this.ensure(14);
        this.markAccess();
        const label = labelLines[index];
        const value = valueLines[index];
        if (label !== undefined) this.text(label, MARGIN_X, this.y - 10, 10, this.fonts.bold, COLORS.muted);
        if (value !== undefined) this.text(value, valueX, this.y - 10, 10, this.fonts.mono, COLORS.ink);
        this.y -= 14;
      }
      this.y -= 6;
      this.rule(this.y + 3);
      return;
    }
    this.ensure(lines * 14 + 6);
    this.markAccess();
    labelLines.forEach((line, index) => this.text(line, MARGIN_X, this.y - 10 - index * 14, 10, this.fonts.bold, COLORS.muted));
    valueLines.forEach((line, index) => this.text(line, valueX, this.y - 10 - index * 14, 10, this.fonts.mono, COLORS.ink));
    this.y -= lines * 14 + 6;
    this.rule(this.y + 3);
  }

  private bandLines(): string[] {
    return wrapText(CONFIDENTIAL_TEXT, this.fonts.bold, 9, CONTENT_WIDTH - 16);
  }

  private bandHeight(): number {
    return this.bandLines().length * 12 + 10;
  }

  private drawBand(): void {
    const lines = this.bandLines();
    const height = this.bandHeight();
    this.ensure(height + 12);
    this.rect(MARGIN_X, this.y - height, CONTENT_WIDTH, height, COLORS.warn);
    lines.forEach((line, index) => this.text(line, MARGIN_X + 8, this.y - 13 - index * 12, 9, this.fonts.bold, COLORS.white));
    this.y -= height + 6;
  }

  finish(): void {
    const total = this.pages.length;
    const left = `${BRAND_NAME} · Ficha de ${this.input.client.name || EMPTY_VALUE}`;
    this.pages.forEach((page, index) => {
      const draw = (value: string, x: number, y: number, size: number, font: PDFFont, colorHex: string): void => {
        page.drawText(toWinAnsi(value), { x, y, size, font, color: color(colorHex) });
      };
      page.drawLine({ start: { x: MARGIN_X, y: 44 }, end: { x: PAGE_WIDTH - MARGIN_X, y: 44 }, thickness: 0.75, color: color(COLORS.line) });
      const counter = `Página ${index + 1} de ${total}`;
      const counterWidth = this.fonts.regular.widthOfTextAtSize(toWinAnsi(counter), 9);
      draw(counter, PAGE_WIDTH - MARGIN_X - counterWidth, 30, 9, this.fonts.regular, COLORS.muted);
      draw(truncate(left, this.fonts.regular, 9, CONTENT_WIDTH - counterWidth - 16), MARGIN_X, 30, 9, this.fonts.regular, COLORS.muted);
      if (this.accessPages.has(index)) {
        page.drawRectangle({ x: MARGIN_X, y: 50, width: CONTENT_WIDTH, height: 16, color: color(COLORS.warn) });
        draw(CONFIDENTIAL_TEXT, MARGIN_X + 6, 55, 8, this.fonts.bold, COLORS.white);
      }
    });
  }
}

function listValue(items: string[]): string[] {
  const clean = items.map((item) => item.trim()).filter((item) => item !== "");
  return clean;
}

export async function buildClientPdf(input: ClientPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle(TITLE);
  doc.setProducer(BRAND_NAME);
  doc.setCreator(BRAND_NAME);
  doc.setCreationDate(input.now);
  doc.setModificationDate(input.now);
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    mono: await doc.embedFont(StandardFonts.Courier),
  };
  const layout = new Layout(doc, fonts, input);
  layout.start();
  const { client } = input;
  const company = client.company;
  const single = (label: string, value: string, mono = false): Field => ({ label, values: value.trim() === "" ? [] : [value], mono });

  layout.section("Identificación fiscal");
  layout.fieldRow([single("RNC", client.rnc, true), { label: "Estado", values: [STATUS_LABELS[client.status] ?? EMPTY_VALUE] }]);
  layout.fieldRow([single("Administración local DGII", company.localAdmin), single("Cédula del representante", company.representativeCedula, true)]);
  layout.fieldRow([single("Actividad económica", company.activity)]);

  layout.section("Ubicación y contacto");
  layout.fieldRow([single("Dirección", company.address)]);
  const branches = listValue(company.branches);
  layout.fieldRow([{ label: "Sucursales", values: branches.length === 0 ? [NO_RECORDS] : branches.map((branch) => `• ${branch}`) }]);
  layout.fieldRow([
    { label: "Teléfonos", values: [listValue(company.phones).join(", ")].filter((v) => v !== "") },
    { label: "Correos", values: [listValue(company.emails).join(", ")].filter((v) => v !== "") },
  ]);
  layout.fieldRow([single("Página web", company.website)]);

  layout.section("Socios y representación legal", 70);
  layout.partners(company.partners);

  if (input.access) layout.accessBlock(input.access);

  layout.finish();
  return doc.save();
}
