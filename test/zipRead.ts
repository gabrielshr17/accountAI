import yauzl from "yauzl";

export interface ReadEntry {
  name: string;
  method: number;
  size: number;
  data: Buffer;
}

export function readZipEntries(file: string): Promise<ReadEntry[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: true, validateEntrySizes: true }, (openError, zip) => {
      if (openError || !zip) {
        reject(openError ?? new Error("zip not opened"));
        return;
      }
      const entries: ReadEntry[] = [];
      zip.on("error", reject);
      zip.on("end", () => resolve(entries));
      zip.on("entry", (entry: yauzl.Entry) => {
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            reject(streamError ?? new Error("entry not opened"));
            return;
          }
          const parts: Buffer[] = [];
          stream.on("data", (part: Buffer) => parts.push(part));
          stream.on("error", reject);
          stream.on("end", () => {
            const data = Buffer.concat(parts);
            entries.push({ name: entry.fileName, method: entry.compressionMethod, size: data.length, data });
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}
