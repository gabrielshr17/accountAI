import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";

export interface ParsedPage {
  width: number;
  height: number;
  text: string;
  items: { text: string; y: number }[];
}

const WIN_ANSI = new TextDecoder("windows-1252");

function decodeHex(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return WIN_ANSI.decode(bytes);
}

export async function parsePdf(bytes: Uint8Array): Promise<ParsedPage[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    const lines: string[] = [];
    const items: { text: string; y: number }[] = [];
    for (const ref of refs) {
      const stream = doc.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) continue;
      const source = Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
      for (const match of source.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) lines.push(decodeHex(match[1]));
      for (const match of source.matchAll(/1 0 0 1 [\d.-]+ ([\d.-]+) Tm\s*<([0-9A-Fa-f]*)>\s*Tj/g)) items.push({ text: decodeHex(match[2]), y: Number(match[1]) });
    }
    const { width, height } = page.getSize();
    return { width, height, text: lines.join("\n"), items };
  });
}

export async function pdfText(bytes: Uint8Array): Promise<string> {
  return (await parsePdf(bytes)).map((p) => p.text).join("\n");
}
