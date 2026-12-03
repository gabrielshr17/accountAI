import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PORTALS, activeCustomTypes, catalogToPortals, getPortal, isBuiltinVisible, isHttpsUrl, portalsSummary, type PortalId } from "./portals";
import type { AccessType } from "./types";

const ONE_TIME_PARAMS = ["state", "nonce", "code_challenge", "code", "session_state"];

describe("portals registry", () => {
  it("lists twelve portals with unique ids and urls", () => {
    expect(PORTALS).toHaveLength(12);
    expect(new Set(PORTALS.map((p) => p.id)).size).toBe(12);
    expect(new Set(PORTALS.map((p) => p.url)).size).toBe(12);
  });

  it("derives each host from its url without the www prefix", () => {
    for (const portal of PORTALS) expect(portal.host).toBe(new URL(portal.url).hostname.replace(/^www\./, ""));
  });

  it("finds every portal by id", () => {
    for (const portal of PORTALS) expect(getPortal(portal.id)).toBe(portal);
    expect(() => getPortal("missing" as PortalId)).toThrow();
  });

  it("only allows https urls", () => {
    for (const portal of PORTALS) expect(isHttpsUrl(portal.url)).toBe(true);
    expect(isHttpsUrl("http://example.gob.do")).toBe(false);
    expect(isHttpsUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpsUrl("not a url")).toBe(false);
  });

  it("carries no one-time or session parameters", () => {
    for (const portal of PORTALS) {
      const params = new URL(portal.url).searchParams;
      for (const name of ONE_TIME_PARAMS) expect(params.has(name)).toBe(false);
    }
    expect(getPortal("sisalril").url).toBe("https://virtual.sisalril.gob.do/ofv");
  });

  it("splits portals into credential and consultation groups", () => {
    expect(PORTALS.filter((p) => p.group === "credenciales").map((p) => p.id)).toEqual(["dgii", "tss", "sisalril", "sirla", "idoppril", "mipyme", "facturador"]);
    expect(PORTALS.filter((p) => p.group === "consulta").map((p) => p.id)).not.toContain("mipyme");
    expect(PORTALS.filter((p) => p.group === "consulta")).toHaveLength(5);
  });

  it("builds the dashboard summary from the registry", () => {
    const text = portalsSummary();
    expect(text).toContain("12 portales");
    for (const name of ["DGII", "TSS", "SISALRIL", "SIRLA", "IDOPPRIL", "MIPyME"]) expect(text).toContain(name);
    expect(portalsSummary(PORTALS.slice(0, 3))).toContain("3 portales");
  });
});

describe("portal urls live in one place", () => {
  it("keeps portal hosts out of every other source file", () => {
    const root = path.join(process.cwd(), "src");
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (
          /\.(ts|tsx)$/.test(entry.name) &&
          !entry.name.endsWith(".test.ts") &&
          entry.name !== "portals.ts" &&
          entry.name !== "padronConfig.ts" &&
          entry.name !== "consultaConfig.ts"
        )
          files.push(full);
      }
    };
    walk(root);
    const offenders = files.filter((file) => {
      const text = fs.readFileSync(file, "utf8");
      return PORTALS.some((portal) => text.includes(portal.host));
    });
    expect(offenders).toEqual([]);
  });
});

const USER_FIELD = { key: "user", label: "Usuario", kind: "text", required: false } as const;

function makeType(overrides: Partial<AccessType>): AccessType {
  return {
    id: "custom-1",
    slug: "custom",
    name: "Custom",
    shortName: "Custom",
    url: "https://custom.example.do/login",
    host: "custom.example.do",
    group: "consulta",
    fields: [],
    sortOrder: 0,
    builtin: false,
    active: true,
    ...overrides,
  };
}

describe("catalogToPortals", () => {
  it("falls back to the static portals when the catalog is missing", () => {
    expect(catalogToPortals(null)).toEqual({ portals: PORTALS, fallback: true });
  });

  it("falls back to the static portals when the catalog is empty", () => {
    expect(catalogToPortals([])).toEqual({ portals: PORTALS, fallback: true });
  });

  it("uses catalog metadata ordered by sortOrder and hides inactive types", () => {
    const result = catalogToPortals([
      makeType({ id: "b", name: "Beta", sortOrder: 2 }),
      makeType({ id: "a", name: "Alfa", sortOrder: 1, url: "https://alfa.example.do/x", host: "alfa.example.do", group: "credenciales" }),
      makeType({ id: "c", name: "Off", sortOrder: 0, active: false }),
    ]);
    expect(result.fallback).toBe(false);
    expect(result.portals.map((p) => p.id)).toEqual(["a", "b"]);
    expect(result.portals[0]).toMatchObject({ name: "Alfa", url: "https://alfa.example.do/x", host: "alfa.example.do", group: "credenciales" });
  });
});

describe("activeCustomTypes", () => {
  it("keeps active types that carry fields and drops typed built-ins and inactive ones", () => {
    const uaf = makeType({ id: "builtin-uaf", slug: "uaf", builtin: true, fields: [USER_FIELD] });
    const typed = makeType({ id: "builtin-dgii", slug: "dgii", builtin: true, fields: [] });
    const off = makeType({ id: "x", active: false, fields: [USER_FIELD] });
    expect(activeCustomTypes([typed, uaf, off]).map((t) => t.id)).toEqual(["builtin-uaf"]);
  });
});

describe("isBuiltinVisible", () => {
  const dgii = makeType({ id: "builtin-dgii", slug: "dgii", builtin: true, fields: [], active: true });
  const sisalril = makeType({ id: "builtin-sisalril", slug: "sisalril", builtin: true, fields: [], active: false });

  it("shows everything while the catalog is loading or failed", () => {
    expect(isBuiltinVisible("sisalril", [], false)).toBe(true);
    expect(isBuiltinVisible("sisalril", [sisalril], false)).toBe(true);
  });

  it("follows the active flag once the catalog is loaded", () => {
    expect(isBuiltinVisible("dgii", [dgii, sisalril], true)).toBe(true);
    expect(isBuiltinVisible("sisalril", [dgii, sisalril], true)).toBe(false);
  });

  it("hides an entry missing from a non-admin catalog that has built-in rows", () => {
    expect(isBuiltinVisible("sisalril", [dgii], true)).toBe(false);
  });

  it("hides built-ins when an accountant catalog holds only custom rows", () => {
    const custom = makeType({ id: "custom-1", slug: "custom-1", builtin: false, active: true });
    expect(isBuiltinVisible("dgii", [custom], true)).toBe(false);
    expect(isBuiltinVisible("dgii", [], true)).toBe(false);
  });
});
