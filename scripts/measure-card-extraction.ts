import fs from "node:fs";
import path from "node:path";
import { chatProvider, ExtractionError, extractionConfig, readCard } from "../src/lib/cardExtraction";
import { describeScore, parseArgs, parseTruthFile, scorePhoto, summarize, type PhotoScore } from "./cardMeasure";

const PAUSE_MS = 1500;

const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    console.error("Uso: npx tsx scripts/measure-card-extraction.ts --photos <carpeta> --truth <verdad.json>");
    return 1;
  }
  const config = extractionConfig({ ...process.env, CARD_EXTRACTION_ENABLED: "true" });
  if (config.apiKey === "") {
    console.error("Falta CARD_EXTRACTION_API_KEY (o GROQ_API_KEY) en el entorno, o la URL base es inválida");
    return 1;
  }
  const truth = parseTruthFile(fs.readFileSync(args.truth, "utf8"));
  const provider = chatProvider({ baseUrl: config.baseUrl, apiKey: config.apiKey });
  const scores: PhotoScore[] = [];
  const names = fs
    .readdirSync(args.photos)
    .filter((name) => MIME[path.extname(name).toLowerCase()] !== undefined && truth[name] !== undefined)
    .sort();
  for (const name of names) {
    const mime = MIME[path.extname(name).toLowerCase()] as string;
    try {
      const draft = await readCard({ provider, model: config.model, image: fs.readFileSync(path.join(args.photos, name)), mime });
      const score = scorePhoto(truth[name]!, draft);
      scores.push(score);
      console.log(describeScore(name, score));
    } catch (error) {
      console.log(`${name}: sin lectura (${error instanceof ExtractionError ? error.reason : "provider_error"})`);
      scores.push({ exact: 0, misses: Array.from({ length: 40 }, (_, i) => i + 1), serial: "unread" });
    }
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  const summary = summarize(scores);
  console.log(`Fotos: ${summary.photos}. Con 38 o más códigos exactos: ${summary.passing} (${Math.round(summary.share * 100)}%).`);
  console.log(summary.gate ? "Compuerta superada: se puede activar CARD_EXTRACTION_ENABLED." : "Compuerta no superada: la lectura automática sigue apagada.");
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error("measure failed", error instanceof Error ? error.message : "unknown");
    process.exit(1);
  },
);
