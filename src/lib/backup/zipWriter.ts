import type { Readable, Writable } from "node:stream";
import { finished, pipeline } from "node:stream/promises";
import yazl from "yazl";
import { sha256Tap } from "./hashStream";

export interface ArchiveFile {
  name: string;
  method: "store" | "deflate";
  open: () => Promise<Readable | null>;
}

export interface WrittenEntry {
  name: string;
  size: number;
  sha256: string;
}

export interface WriteResult {
  entries: WrittenEntry[];
  skipped: string[];
}

async function closeQuietly(output: Writable): Promise<void> {
  output.on("error", (error: Error) => console.error("backup output failed", { reason: error.name }));
  if (output.closed) return;
  const closed = new Promise<void>((resolve) => output.once("close", () => resolve()));
  output.destroy();
  await closed;
}

export async function writeZip(
  output: Writable,
  files: ArchiveFile[],
  makeManifest: (entries: WrittenEntry[], skipped: string[]) => Buffer,
  onEntry?: (entry: WrittenEntry) => void,
): Promise<WriteResult> {
  const zip = new yazl.ZipFile();
  const delivered = pipeline(zip.outputStream, output);
  delivered.catch(() => undefined);
  const outputFailed = delivered.then(() => new Promise<never>(() => undefined));
  outputFailed.catch(() => undefined);
  const entries: WrittenEntry[] = [];
  const skipped: string[] = [];
  try {
    for (const file of files) {
      const source = await file.open();
      if (!source) {
        skipped.push(file.name);
        continue;
      }
      const tap = sha256Tap();
      const piped = pipeline(source, tap.stream);
      zip.addReadStream(tap.stream, file.name, { compress: file.method === "deflate" });
      await Promise.race([Promise.all([piped, finished(tap.stream)]), outputFailed]);
      const written = { name: file.name, size: tap.bytes(), sha256: tap.digest() };
      entries.push(written);
      onEntry?.(written);
    }
    zip.addBuffer(makeManifest(entries, skipped), "manifest.json", { compress: true });
    zip.end();
    await delivered;
    return { entries, skipped };
  } catch (error) {
    (zip.outputStream as Readable).destroy();
    await closeQuietly(output);
    throw error;
  }
}
