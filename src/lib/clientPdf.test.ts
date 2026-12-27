import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { parsePdf, pdfText } from "../../test/pdfText";
import { buildClientPdf, formatSantoDomingo, pdfContentDisposition, pdfFileName, toWinAnsi, wrapText, type ClientPdfInput } from "./clientPdf";
import { emptyClientInput } from "./types";

const NOW = new Date("2026-12-28T02:30:00Z");

function baseInput(overrides: Partial<ClientPdfInput["client"]> = {}, access: ClientPdfInput["access"] = null): ClientPdfInput {
  const empty = emptyClientInput();
  return { client: { name: "ACME TEST, S.R.L.", rnc: "40299887769", status: "ACTIVO", company: empty.company, ...overrides }, access, now: NOW };
}

describe("toWinAnsi", () => {
  it("keeps accents, enye, dieresis and punctuation", () => {
    const text = "áéíóúñÁÉÍÓÚÑü¿¡€&";
    expect(toWinAnsi(text)).toBe(text);
  });

  it("replaces emoji and CJK with a question mark per character", () => {
    expect(toWinAnsi("hola 😀 漢字")).toBe("hola ? ??");
  });

  it("drops control characters and turns line breaks into spaces", () => {
    expect(toWinAnsi("a\u0000b\tc\nd\r\ne\u007Ff")).toBe("abc d ef");
  });

  it("composes decomposed accents", () => {
    expect(toWinAnsi("n\u0303")).toBe("ñ");
  });

  it("only keeps characters that the standard fonts can encode", async () => {
    const doc = await PDFDocument.create();
    const fonts = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), await doc.embedFont(StandardFonts.Courier)];
    for (let code = 0x20; code <= 0x2200; code += 1) {
      const char = String.fromCodePoint(code);
      if (toWinAnsi(char) !== char) continue;
      for (const font of fonts) expect(() => font.encodeText(char), `U+${code.toString(16)}`).not.toThrow();
    }
  });
});

describe("wrapText", () => {
  const font = { widthOfTextAtSize: (text: string, size: number): number => text.length * size * 0.5 };

  it("wraps on words within the width", () => {
    const lines = wrapText("uno dos tres cuatro cinco seis", font, 10, 60);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(font.widthOfTextAtSize(line, 10)).toBeLessThanOrEqual(60);
    expect(lines.join(" ")).toBe("uno dos tres cuatro cinco seis");
  });

  it("splits words longer than the width by character", () => {
    const word = "x".repeat(120);
    const lines = wrapText(word, font, 10, 100);
    for (const line of lines) expect(font.widthOfTextAtSize(line, 10)).toBeLessThanOrEqual(100);
    expect(lines.join("")).toBe(word);
  });

  it("returns an empty list for empty text", () => {
    expect(wrapText("   ", font, 10, 100)).toEqual([]);
  });
});

describe("formatSantoDomingo", () => {
  it("uses the Santo Domingo day across the UTC day change", () => {
    expect(formatSantoDomingo(NOW)).toEqual({ date: "27/12/2026", time: "22:30", stamp: "20261227" });
  });

  it("formats midnight as 00", () => {
    expect(formatSantoDomingo(new Date("2026-01-01T04:05:00Z"))).toEqual({ date: "01/01/2026", time: "00:05", stamp: "20260101" });
  });
});

describe("pdfFileName", () => {
  it("builds a safe ascii name with the Santo Domingo date", () => {
    expect(pdfFileName("Peña Muñoz & Hijos, S.R.L.", "130432163", NOW, false)).toBe("ficha-130432163-pena-munoz-hijos-s-r-l-20261227.pdf");
  });

  it("marks exports with access", () => {
    expect(pdfFileName("ACME", "40299887769", NOW, true)).toBe("ficha-40299887769-acme-20261227-con-accesos.pdf");
  });

  it("neutralizes path pieces, line breaks and empty names", () => {
    const name = pdfFileName("../..\r\nEvil/Name", "", NOW, false);
    expect(name).toMatch(/^ficha-[a-z0-9-]+-20261227\.pdf$/);
    expect(name).not.toMatch(/[\r\n/\\.]{2}/);
    expect(pdfFileName("???", "", NOW, false)).toBe("ficha-cliente-20261227.pdf");
  });

  it("limits the slug to 40 characters", () => {
    const name = pdfFileName("a".repeat(200), "40299887769", NOW, false);
    expect(name.length).toBeLessThanOrEqual("ficha-".length + 40 + "-20261227.pdf".length);
  });
});

describe("pdfContentDisposition", () => {
  it("emits attachment with ascii and utf-8 names and no line breaks", () => {
    const header = pdfContentDisposition("ficha-123-20261227.pdf");
    expect(header).toBe(`attachment; filename="ficha-123-20261227.pdf"; filename*=UTF-8''ficha-123-20261227.pdf`);
    const hostile = pdfContentDisposition('a"b\r\nc ñ.pdf');
    expect(hostile).not.toMatch(/[\r\n]/);
    expect(hostile.startsWith("attachment;")).toBe(true);
    expect(hostile).toContain("filename*=UTF-8''");
  });
});

describe("buildClientPdf", () => {
  it("produces a valid A4 pdf with the brand header and the Santo Domingo date", async () => {
    const bytes = await buildClientPdf(baseInput());
    const head = Buffer.from(bytes.slice(0, 5)).toString("latin1");
    const tail = Buffer.from(bytes.slice(-8)).toString("latin1");
    expect(head).toBe("%PDF-");
    expect(tail).toContain("%%EOF");
    const pages = await parsePdf(bytes);
    expect(pages[0].width).toBeCloseTo(595.28, 1);
    expect(pages[0].height).toBeCloseTo(841.89, 1);
    expect(pages[0].text).toContain("AccountAI");
    expect(pages[0].text).toContain("27/12/2026");
    expect(pages[0].text).toContain("ACME TEST, S.R.L.");
    expect(pages[0].text).toContain("40299887769");
  });

  it("numbers every page as Página i de N", async () => {
    const partners = Array.from({ length: 60 }, (_, i) => ({ name: `SOCIO-${String(i).padStart(3, "0")} PRUEBA`, role: "Gerente", cedula: "00112345678", phone: "809-555-0101" }));
    const company = { ...emptyClientInput().company, partners };
    const pages = await parsePdf(await buildClientPdf(baseInput({ company })));
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page, index) => expect(page.text).toContain(`Página ${index + 1} de ${pages.length}`));
  });

  it("renders accents and replaces unsupported characters", async () => {
    const company = { ...emptyClientInput().company, activity: "Venta 😀 de 漢字 café" };
    const text = await pdfText(await buildClientPdf(baseInput({ name: "Peña Muñoz & Hijos, S.R.L. ¿Ñandú?", company })));
    expect(text).toContain("Peña Muñoz & Hijos, S.R.L. ¿Ñandú?");
    expect(text).toContain("Venta ? de ?? café");
  });

  it("paginates 60 partners, a 600 character address and a 120 character unbroken name without losing rows", async () => {
    const partners = Array.from({ length: 60 }, (_, i) => ({
      name: i === 7 ? "N".repeat(120) : `SOCIO-${String(i).padStart(3, "0")} PRUEBA`,
      role: "Gerente",
      cedula: "00112345678",
      phone: "809-555-0101",
    }));
    const company = { ...emptyClientInput().company, partners, address: "Calle Larga ".repeat(50).slice(0, 600) };
    const pages = await parsePdf(await buildClientPdf(baseInput({ company })));
    expect(pages.length).toBeGreaterThan(1);
    const text = pages.map((p) => p.text).join("\n");
    for (let i = 0; i < 60; i += 1) {
      if (i === 7) continue;
      const label = `SOCIO-${String(i).padStart(3, "0")} PRUEBA`;
      expect(text.split(label).length - 1, label).toBe(1);
    }
    const unbroken = text.split("\n").filter((line) => /^N+$/.test(line));
    expect(unbroken.length).toBeGreaterThan(1);
    expect(unbroken.join("")).toHaveLength(120);
  });

  it("moves a two column row taller than a page onto new pages without losing text", async () => {
    const phones = Array.from({ length: 400 }, (_, i) => `809-${String(i).padStart(3, "0")}-0101`);
    const company = { ...emptyClientInput().company, phones };
    const pages = await parsePdf(await buildClientPdf(baseInput({ company })));
    expect(pages.length).toBeGreaterThan(2);
    const text = pages.map((p) => p.text).join(" ");
    for (const phone of phones) expect(text.split(phone).length - 1, phone).toBe(1);
  });

  it("keeps the confidential band on the same page as the Accesos title", async () => {
    const access = [{ title: "DGII", rows: [{ label: "Clave", value: "SuperSecretDgii1" }] }];
    for (let count = 0; count <= 40; count += 1) {
      const partners = Array.from({ length: count }, (_, i) => ({ name: `SOCIO-${i}`, role: "Gerente", cedula: "00112345678", phone: "809-555-0101" }));
      const company = { ...emptyClientInput().company, partners };
      const pages = await parsePdf(await buildClientPdf(baseInput({ company }, access)));
      const band = pages.findIndex((p) => p.text.includes("CONFIDENCIAL"));
      const title = pages.findIndex((p) => p.text.includes("Accesos"));
      expect(band, `${count} partners`).toBe(title);
    }
  });

  it("keeps a partner row, an access row and a company name taller than a page inside the margins", async () => {
    const footerLimit = 78;
    const partners = [{ name: "SOCIO ".repeat(30), role: "Gerente ".repeat(250), cedula: "00112345678", phone: "809-555-0101" }];
    const access = [{ title: "DGII", rows: [{ label: "Clave", value: "K".repeat(4000) }] }];
    const company = { ...emptyClientInput().company, partners };
    const pages = await parsePdf(await buildClientPdf(baseInput({ company, name: "RAZON ".repeat(250) }, access)));
    for (const [index, page] of pages.entries()) {
      for (const item of page.items) {
        if (item.y >= footerLimit) continue;
        expect([30, 55], `page ${index + 1}: ${item.text.slice(0, 30)}`).toContain(item.y);
      }
    }
    const text = pages.map((p) => p.text).join("\n");
    expect(text.split("\n").join("").split("K").length - 1).toBe(4000);
    expect(text.split("Gerente").length - 1).toBe(250);
    expect(pages[0]?.text).toContain("RNC");
  });

  it("shows dashes for empty fields and Sin registros for empty lists", async () => {
    const text = await pdfText(await buildClientPdf(baseInput()));
    expect(text).toContain("—");
    expect(text.match(/Sin registros/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("shows the status in words", async () => {
    expect(await pdfText(await buildClientPdf(baseInput({ status: "INACTIVO" })))).toContain("Inactivo");
    expect(await pdfText(await buildClientPdf(baseInput({ status: "PENDIENTE_DGII" })))).toContain("Pendiente DGII");
    expect(await pdfText(await buildClientPdf(baseInput({ status: "ACTIVO" })))).toContain("Activo");
  });

  it("omits the access section when no access is given", async () => {
    const text = await pdfText(await buildClientPdf(baseInput()));
    expect(text).not.toContain("CONFIDENCIAL");
    expect(text).not.toContain("Accesos");
  });

  it("adds the confidential band and the access rows when access is given", async () => {
    const access = [{ title: "DGII", rows: [{ label: "Clave", value: "SuperSecretDgii1" }] }];
    const text = await pdfText(await buildClientPdf(baseInput({}, access)));
    expect(text).toContain("CONFIDENCIAL: contiene claves.");
    expect(text).toContain("SuperSecretDgii1");
  });

  it("states when there are no access rows", async () => {
    const text = await pdfText(await buildClientPdf(baseInput({}, [])));
    expect(text).toContain("Sin accesos registrados");
  });

  it("writes brand metadata without any user data", async () => {
    const doc = await PDFDocument.load(await buildClientPdf(baseInput()), { updateMetadata: false });
    expect(doc.getTitle()).toBe("Ficha de cliente");
    expect(doc.getProducer()).toBe("AccountAI");
    expect(doc.getCreator()).toBe("AccountAI");
    expect(doc.getAuthor()).toBeUndefined();
    expect(doc.getCreationDate()?.toISOString()).toBe(NOW.toISOString());
  });
});
