import type { AccessType } from "./types";

export type PortalId = "dgii" | "tss" | "sisalril" | "sirla" | "idoppril" | "facturador" | "onapi" | "mipyme" | "mt" | "registroMercantil" | "dgcp" | "planPiloto";

export type PortalGroup = "credenciales" | "consulta";

export interface Portal {
  id: PortalId;
  name: string;
  shortName: string;
  url: string;
  host: string;
  group: PortalGroup;
}

interface PortalDefinition {
  id: PortalId;
  name: string;
  shortName: string;
  url: string;
  group: PortalGroup;
}

const DEFINITIONS: readonly PortalDefinition[] = [
  { id: "dgii", name: "DGII - Oficina Virtual (OFV)", shortName: "DGII", url: "https://www.dgii.gov.do/OFV/login.aspx", group: "credenciales" },
  { id: "tss", name: "TSS - Tesorería de la Seguridad Social", shortName: "TSS", url: "https://suir.gob.do/Login.aspx?log=r", group: "credenciales" },
  { id: "sisalril", name: "SISALRIL", shortName: "SISALRIL", url: "https://virtual.sisalril.gob.do/ofv", group: "credenciales" },
  { id: "sirla", name: "SIRLA - Ministerio de Trabajo", shortName: "SIRLA", url: "https://sirla.mt.gob.do", group: "credenciales" },
  { id: "idoppril", name: "IDOPPRIL", shortName: "IDOPPRIL", url: "https://apps.idoppril.gob.do/notificaciones/", group: "credenciales" },
  { id: "mipyme", name: "MIPyME", shortName: "MIPyME", url: "https://ventanillavirtual.micm.gob.do/Login/Acceso", group: "credenciales" },
  {
    id: "facturador",
    name: "Facturador Electrónico Gratuito",
    shortName: "Facturador",
    url: "https://fg.dgii.gov.do/ecf/PortalFG/login?redirectUrl=%2Fecf%2Fportalfg",
    group: "credenciales",
  },
  { id: "onapi", name: "ONAPI", shortName: "ONAPI", url: "https://www.onapi.gob.do/siteServices/Login.aspx?ReturnUrl=%2fsiteServices", group: "consulta" },
  { id: "mt", name: "Ministerio de Trabajo - Oficina Virtual", shortName: "Ministerio de Trabajo", url: "https://ovi.mt.gob.do/account/login", group: "consulta" },
  { id: "registroMercantil", name: "Cámara de Comercio", shortName: "Cámara de Comercio", url: "https://app.registromercantil.do/login", group: "consulta" },
  { id: "dgcp", name: "Proveedores del Estado", shortName: "Proveedores del Estado", url: "https://www.dgcp.gob.do/constancia/", group: "consulta" },
  { id: "planPiloto", name: "Plan piloto", shortName: "Plan piloto", url: "https://servicios.pn.gob.do/", group: "consulta" },
];

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function toPortal(definition: PortalDefinition): Portal {
  if (!isHttpsUrl(definition.url)) throw new Error(`Portal ${definition.id} must use https`);
  return { ...definition, host: new URL(definition.url).hostname.replace(/^www\./, "") };
}

export const PORTALS: readonly Portal[] = DEFINITIONS.map(toPortal);

export function getPortal(id: PortalId): Portal {
  const portal = PORTALS.find((p) => p.id === id);
  if (!portal) throw new Error(`Unknown portal ${id}`);
  return portal;
}

export function portalsSummary(portals: readonly Portal[] = PORTALS): string {
  const names = portals.filter((p) => p.group === "credenciales").map((p) => p.shortName);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}` : names.join("");
  return `Acceso directo con un clic a ${portals.length} portales: ${list}.`;
}

export interface CatalogPortal {
  id: string;
  name: string;
  shortName: string;
  url: string;
  host: string;
  group: PortalGroup;
}

export interface PortalCatalogView {
  portals: readonly CatalogPortal[];
  fallback: boolean;
}

export function catalogToPortals(catalog: readonly AccessType[] | null): PortalCatalogView {
  if (!catalog || catalog.length === 0) return { portals: PORTALS, fallback: true };
  const portals = catalog
    .filter((t) => t.active)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((t): CatalogPortal => ({ id: t.id, name: t.name, shortName: t.shortName, url: t.url, host: t.host, group: t.group }));
  return { portals, fallback: false };
}

export function activeCustomTypes(catalog: readonly AccessType[]): AccessType[] {
  return catalog.filter((t) => t.active && t.fields.length > 0).sort((a, b) => a.sortOrder - b.sortOrder);
}

export function resolveBuiltinPortal(id: PortalId, catalog: readonly AccessType[]): Pick<Portal, "url" | "host" | "shortName"> {
  const entry = catalog.find((t) => t.id === `builtin-${id.toLowerCase()}` && t.active);
  return entry ?? getPortal(id);
}

export function isBuiltinVisible(id: PortalId, catalog: readonly AccessType[], catalogLoaded: boolean): boolean {
  if (!catalogLoaded) return true;
  const entry = catalog.find((t) => t.id === `builtin-${id.toLowerCase()}`);
  return entry ? entry.active : false;
}
