import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { latin1, makeZip } from "../../../test/zip";
import { FRESH_MS, RETRY_MS } from "./padronConfig";
import { createPadronService, type PadronService } from "./padronService";

const T0 = 1_700_000_000_000;

const ROWS_V1 = [
  "101010632|BANCO POPULAR DOMINICANO S A BANCO MULTIPLE|BANCO POPULAR DOMINICANO |BANCOS MULTIPLES| | | | |15/08/1984|ACTIVO|NORMAL",
  "40299887769|COMERCIAL LAS PALMAS||SERVICIOS DE EXPENDIO DE COMID| | | | |26/10/2018|ACTIVO|NORMAL",
  "00500377890|JOSE GARCIA DEL ROSARIO||CASAS DE EMPEÑO PRÉSTAMO| | | | ||SUSPENDIDO|NORMAL",
];

const ROWS_V2 = [
  "101010632|BANCO POPULAR DOMINICANO S A BANCO MULTIPLE|BANCO POPULAR DOMINICANO |BANCOS MULTIPLES| | | | |15/08/1984|SUSPENDIDO|NORMAL",
  "130000001|EMPRESA NUEVA SRL||COMERCIO| | | | |01/01/2020|ACTIVO|NORMAL",
  "130000002|OTRA EMPRESA SRL||COMERCIO| | | | |01/01/2020|ACTIVO|NORMAL",
];

let dir = "";
let services: PadronService[] = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "padron-service-"));
});

afterEach(() => {
  for (const service of services) service.close();
  services = [];
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

interface Fetcher {
  fetchImpl: typeof fetch;
  count: () => number;
  headers: () => Record<string, string>[];
}

function fetcher(responder: (call: number) => Response | Promise<Response>): Fetcher {
  let calls = 0;
  const seen: Record<string, string>[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    seen.push({ ...((init?.headers ?? {}) as Record<string, string>) });
    return responder(calls);
  }) as typeof fetch;
  return { fetchImpl, count: () => calls, headers: () => seen };
}

function zipResponse(rows: string[], etag: string): Response {
  const body = makeZip([{ name: "DGII_RNC.TXT", data: latin1(rows.join("\n")) }]);
  return new Response(new Uint8Array(body), { status: 200, headers: { etag } });
}

function service(f: Fetcher): PadronService {
  const created = createPadronService({ fetchImpl: f.fetchImpl, now: () => T0, dataDir: dir, minRows: 3, url: "https://example.test/rnc.zip" });
  services.push(created);
  return created;
}

function files(): string[] {
  const padronDir = path.join(dir, "padron");
  return fs.existsSync(padronDir) ? fs.readdirSync(padronDir).sort() : [];
}

describe("padron service", () => {
  it("is not loaded before the first import and loads in the background", async () => {
    const f = fetcher(() => zipResponse(ROWS_V1, '"v1"'));
    const s = service(f);
    expect(s.lookup("101010632")).toEqual({ state: "unavailable", reason: "not_loaded" });
    expect(s.getStatus().state).toBe("not_loaded");
    const pending = s.ensureFresh(T0);
    expect(s.lookup("101010632")).toEqual({ state: "unavailable", reason: "loading" });
    expect(s.getStatus().state).toBe("loading");
    await pending;
    expect(s.getStatus()).toMatchObject({ state: "ready", rows: 3, importedAt: T0, checkedAt: T0 });
    expect(s.lookup("101010632")).toEqual({
      state: "found",
      record: { id: "101010632", name: "BANCO POPULAR DOMINICANO S A BANCO MULTIPLE", activity: "BANCOS MULTIPLES", estado: "ACTIVO" },
    });
    expect(s.lookup("00500377890")).toMatchObject({ state: "found", record: { activity: "CASAS DE EMPEÑO PRÉSTAMO", estado: "SUSPENDIDO" } });
    expect(s.lookup("999999999")).toEqual({ state: "not_found" });
  });

  it("matches the exact id only", () => {
    const s = service(fetcher(() => zipResponse(ROWS_V1, '"v1"')));
    return s.ensureFresh(T0).then(() => {
      expect(s.lookup("1010106")).toEqual({ state: "not_found" });
      expect(s.lookup("%")).toEqual({ state: "not_found" });
      expect(s.lookup("101010632' OR '1'='1")).toEqual({ state: "not_found" });
    });
  });

  it("runs one import for concurrent triggers", async () => {
    const f = fetcher(() => zipResponse(ROWS_V1, '"v1"'));
    const s = service(f);
    await Promise.all([s.ensureFresh(T0), s.ensureFresh(T0), s.ensureFresh(T0)]);
    expect(f.count()).toBe(1);
  });

  it("does not contact DGII again within 24 hours", async () => {
    const f = fetcher(() => zipResponse(ROWS_V1, '"v1"'));
    const s = service(f);
    await s.ensureFresh(T0);
    await s.ensureFresh(T0 + FRESH_MS - 1);
    expect(f.count()).toBe(1);
  });

  it("revalidates with the saved validators after 24 hours and only touches the checked time on 304", async () => {
    const f = fetcher((call) => (call === 1 ? zipResponse(ROWS_V1, '"v1"') : new Response(null, { status: 304 })));
    const s = service(f);
    await s.ensureFresh(T0);
    const later = T0 + FRESH_MS + 1000;
    await s.ensureFresh(later);
    expect(f.count()).toBe(2);
    expect(f.headers()[1]).toMatchObject({ "If-None-Match": '"v1"' });
    expect(s.getStatus()).toMatchObject({ state: "ready", importedAt: T0, checkedAt: later });
    expect(files().filter((name) => name.endsWith(".db"))).toHaveLength(1);
    expect(s.lookup("101010632")).toMatchObject({ state: "found" });
  });

  it("swaps to the new generation and deletes the previous one", async () => {
    const f = fetcher((call) => zipResponse(call === 1 ? ROWS_V1 : ROWS_V2, call === 1 ? '"v1"' : '"v2"'));
    const s = service(f);
    await s.ensureFresh(T0);
    const first = files().find((name) => name.endsWith(".db"));
    await s.ensureFresh(T0 + FRESH_MS + 5);
    const dbs = files().filter((name) => name.endsWith(".db"));
    expect(dbs).toHaveLength(1);
    expect(dbs[0]).not.toBe(first);
    expect(s.lookup("130000001")).toMatchObject({ state: "found" });
    expect(s.lookup("40299887769")).toEqual({ state: "not_found" });
    expect(s.lookup("101010632")).toMatchObject({ state: "found", record: { estado: "SUSPENDIDO" } });
  });

  it("keeps answering from the old copy while a new one is downloading", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const f = fetcher(async (call) => {
      if (call === 2) await gate;
      return zipResponse(call === 1 ? ROWS_V1 : ROWS_V2, call === 1 ? '"v1"' : '"v2"');
    });
    const s = service(f);
    await s.ensureFresh(T0);
    const refresh = s.ensureFresh(T0 + FRESH_MS + 5);
    expect(s.lookup("40299887769")).toMatchObject({ state: "found" });
    expect(s.getStatus().state).toBe("ready");
    release();
    await refresh;
    expect(s.lookup("40299887769")).toEqual({ state: "not_found" });
  });

  it("keeps the old copy after a failure and waits 15 minutes before trying again", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const f = fetcher((call) => {
      if (call === 1) return zipResponse(ROWS_V1, '"v1"');
      if (call === 2) throw new Error("network down https://secret.example/body");
      return zipResponse(ROWS_V2, '"v2"');
    });
    const s = service(f);
    await s.ensureFresh(T0);
    const stale = T0 + FRESH_MS + 10;
    await s.ensureFresh(stale);
    expect(f.count()).toBe(2);
    expect(s.lookup("40299887769")).toMatchObject({ state: "found" });
    expect(logged).toHaveBeenCalledWith("padron refresh failed", { reason: "Error" });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret.example");
    await s.ensureFresh(stale + RETRY_MS - 1);
    expect(f.count()).toBe(2);
    await s.ensureFresh(stale + RETRY_MS + 1);
    expect(f.count()).toBe(3);
    expect(s.lookup("130000001")).toMatchObject({ state: "found" });
  });

  it("reports the failure reason of a rejected file without leaking its content", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const s = service(fetcher(() => zipResponse(ROWS_V1.slice(0, 1), '"v1"')));
    await s.ensureFresh(T0);
    expect(logged).toHaveBeenCalledWith("padron refresh failed", { reason: "too_few_rows" });
    expect(s.getStatus().state).toBe("not_loaded");
    expect(s.lookup("101010632")).toEqual({ state: "unavailable", reason: "not_loaded" });
  });

  it("survives a restart with the stored copy and removes leftovers", async () => {
    const first = service(fetcher(() => zipResponse(ROWS_V1, '"v1"')));
    await first.ensureFresh(T0);
    first.close();
    const padronDir = path.join(dir, "padron");
    fs.writeFileSync(path.join(padronDir, "padron-5.db"), "orphan");
    fs.writeFileSync(path.join(padronDir, "padron-5.db-journal"), "orphan");
    fs.writeFileSync(path.join(padronDir, "padron-9.zip.tmp"), "partial");
    fs.writeFileSync(path.join(padronDir, "padron-meta.json.tmp"), "{}");
    const f = fetcher(() => zipResponse(ROWS_V2, '"v2"'));
    const second = service(f);
    expect(second.lookup("101010632")).toMatchObject({ state: "found" });
    expect(second.getStatus().state).toBe("ready");
    expect(files().sort()).toEqual(["padron-1700000000000.db", "padron-meta.json"]);
    await second.ensureFresh(T0 + 1000);
    expect(f.count()).toBe(0);
  });

  it("treats a missing generation file as not loaded", async () => {
    const first = service(fetcher(() => zipResponse(ROWS_V1, '"v1"')));
    await first.ensureFresh(T0);
    first.close();
    for (const name of files()) if (name.endsWith(".db")) fs.rmSync(path.join(dir, "padron", name));
    const f = fetcher(() => zipResponse(ROWS_V1, '"v1"'));
    const second = service(f);
    expect(second.lookup("101010632")).toEqual({ state: "unavailable", reason: "not_loaded" });
    await second.ensureFresh(T0 + 1000);
    expect(f.count()).toBe(1);
    expect(second.lookup("101010632")).toMatchObject({ state: "found" });
  });

  it("ignores a corrupt meta file", () => {
    fs.mkdirSync(path.join(dir, "padron"), { recursive: true });
    fs.writeFileSync(path.join(dir, "padron", "padron-meta.json"), "{ not json");
    const s = service(fetcher(() => zipResponse(ROWS_V1, '"v1"')));
    expect(s.lookup("101010632")).toEqual({ state: "unavailable", reason: "not_loaded" });
  });

  it("writes the padron outside the files the backup script copies", async () => {
    const s = service(fetcher(() => zipResponse(ROWS_V1, '"v1"')));
    await s.ensureFresh(T0);
    const backup = fs.readFileSync(path.resolve(__dirname, "..", "..", "..", "scripts", "backup.mjs"), "utf8");
    expect(backup).not.toContain("padron");
    expect(fs.existsSync(path.join(dir, "padron"))).toBe(true);
  });
});
