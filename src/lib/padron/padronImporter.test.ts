import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { latin1, makeZip } from "../../../test/zip";
import { PadronImportError, refreshPadron, type ImporterDeps, type PadronMeta } from "./padronImporter";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

const LINES = [
  "101010632|BANCO POPULAR DOMINICANO S A BANCO MULTIPLE|BANCO POPULAR DOMINICANO |BANCOS MULTIPLES| | | | |15/08/1984|ACTIVO|NORMAL",
  "40299887769|COMERCIAL LAS PALMAS||SERVICIOS DE EXPENDIO DE COMID| | | | |26/10/2018|ACTIVO|NORMAL",
  "00500377890|JOSE GARCIA DEL ROSARIO||CASAS DE EMPEÑO PRÉSTAMO| | | | ||SUSPENDIDO|NORMAL",
  "101581601|LA MAGNIFICA S A||| | | | |21/07/1992|DADO DE BAJA|NORMAL",
  "101010632|BANCO POPULAR DOMINICANO NOMBRE NUEVO||BANCOS MULTIPLES| | | | |15/08/1984|ACTIVO|NORMAL",
  "",
  "basura sin separadores",
  "12345|DEMASIADO CORTO||X| | | | ||ACTIVO|NORMAL",
];

const FILLER = Array.from({ length: 80 }, (_, i) => `1${String(i + 1).padStart(8, "0")}|EMPRESA ${i + 1} S R L||SERVICIOS| | | | |01/01/2000|ACTIVO|NORMAL`);

const FULL = [...LINES, ...FILLER];

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "padron-importer-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function zipOf(text: string, name = "DGII_RNC.TXT"): Buffer {
  return makeZip([{ name, data: latin1(text) }]);
}

function respond(body: Buffer, headers: Record<string, string> = {}, status = 200): Response {
  return new Response(new Uint8Array(body), { status, headers });
}

function deps(response: () => Response | Promise<Response>, extra: Partial<ImporterDeps> = {}): ImporterDeps & { calls: { url: string; headers: Record<string, string> }[] } {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
    return response();
  }) as typeof fetch;
  return { fetchImpl, now: () => 1_700_000_000_000, dataDir: dir, minRows: 3, url: "https://example.test/rnc.zip", ...extra, calls };
}

function padronDir(): string {
  return path.join(dir, "padron");
}

function listing(): string[] {
  return fs.existsSync(padronDir()) ? fs.readdirSync(padronDir()).sort() : [];
}

describe("refreshPadron", () => {
  it("imports the rows, decodes latin1 and keeps the last of a repeated id", async () => {
    const d = deps(() => respond(zipOf(FULL.join("\r\n")), { etag: '"v1"', "last-modified": "Sat, 10 Oct 2026 07:02:45 GMT" }));
    const outcome = await refreshPadron(d, null);
    expect(outcome.kind).toBe("imported");
    if (outcome.kind !== "imported") return;
    expect(outcome.meta).toMatchObject({
      file: "padron-1700000000000.db",
      etag: '"v1"',
      lastModified: "Sat, 10 Oct 2026 07:02:45 GMT",
      rows: 84,
      skipped: 3,
      importedAt: 1_700_000_000_000,
      checkedAt: 1_700_000_000_000,
    });
    const db = new DatabaseSync(path.join(padronDir(), outcome.meta.file), { readOnly: true });
    const find = (id: string) => db.prepare("SELECT id, name, activity, estado FROM padron WHERE id = ?").get(id);
    expect(find("101010632")).toMatchObject({ name: "BANCO POPULAR DOMINICANO NOMBRE NUEVO" });
    expect(find("00500377890")).toMatchObject({ activity: "CASAS DE EMPEÑO PRÉSTAMO", estado: "SUSPENDIDO" });
    expect(find("101581601")).toMatchObject({ activity: "", estado: "DADO DE BAJA" });
    expect(find("12345")).toBeUndefined();
    db.close();
  });

  it("leaves only the generation file behind", async () => {
    await refreshPadron(
      deps(() => respond(zipOf(FULL.join("\n")))),
      null,
    );
    expect(listing()).toEqual(["padron-1700000000000.db"]);
  });

  it("handles a last line without a newline and accepts a lower case entry name", async () => {
    const d = deps(() => respond(zipOf(LINES.slice(0, 3).join("\n"), "dgii_rnc.txt")));
    const outcome = await refreshPadron(d, null);
    expect(outcome.kind === "imported" && outcome.meta.rows).toBe(3);
  });

  it("joins lines that were split across stream chunks", async () => {
    const text = LINES.slice(0, 4).join("\r\n");
    const bytes = latin1(text);
    const chunks = [bytes.subarray(0, 37), bytes.subarray(37, 150), bytes.subarray(150, 151), bytes.subarray(151)];
    const d = deps(() => respond(zipOf("x")), {
      openZipEntry: async () => ({ stream: Readable.from(chunks), size: bytes.length, close: () => undefined }),
    });
    const outcome = await refreshPadron(d, null);
    expect(outcome.kind === "imported" && outcome.meta.rows).toBe(4);
  });

  it("sends a conditional request and reports not modified on 304", async () => {
    const current: PadronMeta = { file: "padron-1.db", etag: '"v1"', lastModified: "Sat, 10 Oct 2026 07:02:45 GMT", importedAt: 1, checkedAt: 1, rows: 3, skipped: 0 };
    const d = deps(() => new Response(null, { status: 304 }));
    expect(await refreshPadron(d, current)).toEqual({ kind: "not_modified" });
    expect(d.calls[0]?.headers).toMatchObject({ "If-None-Match": '"v1"', "If-Modified-Since": "Sat, 10 Oct 2026 07:02:45 GMT" });
    expect(listing()).toEqual([]);
  });

  it("discards a 200 whose etag did not change without importing", async () => {
    const current: PadronMeta = { file: "padron-1.db", etag: '"v1"', lastModified: null, importedAt: 1, checkedAt: 1, rows: 3, skipped: 0 };
    const d = deps(() => respond(zipOf(FULL.join("\n")), { etag: '"v1"' }));
    expect(await refreshPadron(d, current)).toEqual({ kind: "unchanged" });
    expect(listing()).toEqual([]);
  });

  it("discards a 200 whose last modified did not change when there is no etag", async () => {
    const current: PadronMeta = { file: "padron-1.db", etag: null, lastModified: "Sat, 10 Oct 2026 07:02:45 GMT", importedAt: 1, checkedAt: 1, rows: 3, skipped: 0 };
    const d = deps(() => respond(zipOf(FULL.join("\n")), { "last-modified": "Sat, 10 Oct 2026 07:02:45 GMT" }));
    expect(await refreshPadron(d, current)).toEqual({ kind: "unchanged" });
  });

  it("imports when the etag changed", async () => {
    const current: PadronMeta = { file: "padron-1.db", etag: '"v1"', lastModified: null, importedAt: 1, checkedAt: 1, rows: 3, skipped: 0 };
    const outcome = await refreshPadron(
      deps(() => respond(zipOf(FULL.join("\n")), { etag: '"v2"' })),
      current,
    );
    expect(outcome.kind).toBe("imported");
  });

  async function rejection(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof PadronImportError) return error.reason;
      throw error;
    }
    throw new Error("expected a rejection");
  }

  it("rejects and cleans up when there are too few rows", async () => {
    const reason = await rejection(
      refreshPadron(
        deps(() => respond(zipOf(LINES.slice(0, 2).join("\n")))),
        null,
      ),
    );
    expect(reason).toBe("too_few_rows");
    expect(listing()).toEqual([]);
  });

  it("rejects when more than five percent of the lines are skipped", async () => {
    const lines = [...LINES.slice(0, 4), ...Array.from({ length: 4 }, () => "basura")];
    const reason = await rejection(
      refreshPadron(
        deps(() => respond(zipOf(lines.join("\n")))),
        null,
      ),
    );
    expect(reason).toBe("too_many_skipped");
    expect(listing()).toEqual([]);
  });

  it("rejects a zip without or with several txt entries", async () => {
    const none = makeZip([{ name: "leeme.md", data: latin1("hola") }]);
    expect(
      await rejection(
        refreshPadron(
          deps(() => respond(none)),
          null,
        ),
      ),
    ).toBe("zip_entries");
    const two = makeZip([
      { name: "a.txt", data: latin1(FULL.join("\n")) },
      { name: "b.txt", data: latin1(FULL.join("\n")) },
    ]);
    expect(
      await rejection(
        refreshPadron(
          deps(() => respond(two)),
          null,
        ),
      ),
    ).toBe("zip_entries");
    expect(listing()).toEqual([]);
  });

  it("rejects bytes that are not a zip", async () => {
    expect(
      await rejection(
        refreshPadron(
          deps(() => respond(Buffer.from("esto no es un zip"))),
          null,
        ),
      ),
    ).toBe("zip_unreadable");
    expect(listing()).toEqual([]);
  });

  it("rejects an error status and keeps nothing", async () => {
    expect(
      await rejection(
        refreshPadron(
          deps(() => respond(Buffer.from("x"), {}, 500)),
          null,
        ),
      ),
    ).toBe("status_500");
    expect(listing()).toEqual([]);
  });

  it("rejects a zip that declares more than the limit", async () => {
    const huge = respond(zipOf(FULL.join("\n")), { "content-length": String(101 * 1024 * 1024) });
    expect(
      await rejection(
        refreshPadron(
          deps(() => huge),
          null,
        ),
      ),
    ).toBe("zip_too_large");
    expect(listing()).toEqual([]);
  });

  it("never sends the user cookie or any identifying header", async () => {
    const d = deps(() => respond(zipOf(FULL.join("\n"))));
    await refreshPadron(d, null);
    expect(Object.keys(d.calls[0]?.headers ?? {})).toEqual([]);
    expect(d.calls[0]?.url).toBe("https://example.test/rnc.zip");
  });

  it("aborts and cleans up when the text is larger than the limit while streaming", async () => {
    const d = deps(() => respond(zipOf("x")), {
      openZipEntry: async () => ({
        stream: Readable.from(
          (function* () {
            for (let i = 0; i < 5; i += 1) yield Buffer.alloc(100 * 1024 * 1024, 65);
          })(),
        ),
        size: 1,
        close: () => undefined,
      }),
    });
    expect(await rejection(refreshPadron(d, null))).toBe("txt_too_large");
    expect(listing()).toEqual([]);
  });
});
