import fs from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { encryptBuffer } from "./crypto";

export interface SeedFile {
  storedName: string;
  size: number;
  mime: string;
}

export type SeedFiles = Record<"contrato" | "fachada" | "propuesta" | "tarjeta" | "certificado", SeedFile>;

type Rgb = [number, number, number];

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(width: number, height: number, pixel: (x: number, y: number) => Rgb): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      row[1 + x * 3] = r;
      row[2 + x * 3] = g;
      row[3 + x * 3] = b;
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

function storefrontPixel(x: number, y: number): Rgb {
  if (y < 90) return [22, 27, 34];
  if (y > 300) return [48, 54, 61];
  const door = x > 260 && x < 380 && y > 170;
  if (door) return [255, 106, 0];
  const window = (x > 60 && x < 220 && y > 130 && y < 240) || (x > 420 && x < 580 && y > 130 && y < 240);
  if (window) return [139, 148, 158];
  return [33, 38, 45];
}

function cardPixel(x: number, y: number): Rgb {
  const cell = 64;
  const inGrid = x >= 40 && x < 40 + cell * 5 && y >= 40 && y < 40 + cell * 5;
  if (!inGrid) return [22, 27, 34];
  const border = (x - 40) % cell < 2 || (y - 40) % cell < 2;
  return border ? [255, 106, 0] : [33, 38, 45];
}

function buildPdf(title: string): Buffer {
  const stream = `BT /F1 20 Tf 60 720 Td (${title}) Tj 0 -30 Td /F1 12 Tf (Documento de muestra para pruebas del sistema AccountAI.) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefAt = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((o) => {
    body += `${String(o).padStart(10, "0")} 00000 n \n`;
  });
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
  return Buffer.from(body, "latin1");
}

function store(uploadDir: string, data: Buffer, mime: string, ext: string): SeedFile {
  const storedName = `${randomUUID()}${ext}`;
  fs.writeFileSync(path.join(uploadDir, storedName), encryptBuffer(data));
  return { storedName, size: data.length, mime };
}

function buildPlaceholderCertificate(): Buffer {
  const text = Buffer.from("ACCOUNTAI PLACEHOLDER NOT A REAL CERTIFICATE", "ascii");
  return Buffer.concat([Buffer.from([0x30, text.length]), text]);
}

export function buildSeedFiles(uploadDir: string): SeedFiles {
  fs.mkdirSync(uploadDir, { recursive: true });
  return {
    contrato: store(uploadDir, buildPdf("Contrato de Servicios - COMERCIAL LAS PALMAS, S.R.L."), "application/pdf", ".pdf"),
    fachada: store(uploadDir, encodePng(640, 360, storefrontPixel), "image/png", ".png"),
    propuesta: store(uploadDir, buildPdf("Propuesta Comercial Aprobada 2026"), "application/pdf", ".pdf"),
    tarjeta: store(uploadDir, encodePng(400, 400, cardPixel), "image/png", ".png"),
    certificado: store(uploadDir, buildPlaceholderCertificate(), "application/x-pkcs12", ".p12"),
  };
}
