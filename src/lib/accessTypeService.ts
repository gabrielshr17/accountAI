import { createHash, randomBytes, randomUUID } from "node:crypto";
import { recordAudit } from "./audit";
import { decryptText } from "./crypto";
import { getDb } from "./db";
import { ServiceError } from "./serviceError";
import type { AccessField, AccessFieldKind, AccessType, SessionUser } from "./types";

type AccessGroup = AccessType["group"];

export interface AccessTypeInput {
  slug?: unknown;
  name?: unknown;
  shortName?: unknown;
  url?: unknown;
  group?: unknown;
  fields?: unknown;
  sortOrder?: unknown;
  active?: unknown;
  confirm?: unknown;
  confirmToken?: unknown;
  dryRun?: unknown;
}

export interface DiffEntry {
  field: string;
  from: string;
  to: string;
  masked?: boolean;
  changed?: boolean;
}

export interface ConfirmationPreview {
  changes: DiffEntry[];
  confirmToken: string | null;
  expiresAt: string | null;
}

export type UpdateResult = { applied: true; accessType: AccessType } | ({ applied: false } & ConfirmationPreview);

export type ConfirmationCode = "CONFIRMATION_REQUIRED" | "CONFIRMATION_EXPIRED" | "CONFIRMATION_MISMATCH";

export class ConfirmationError extends ServiceError {
  constructor(
    message: string,
    status: number,
    public code: ConfirmationCode,
    public changes: DiffEntry[] = [],
    public confirmToken: string | null = null,
    public expiresAt: string | null = null,
  ) {
    super(message, status);
  }
}

interface AccessTypeRow {
  id: string;
  slug: string;
  name: string;
  short_name: string;
  url: string;
  group_name: AccessGroup;
  fields: string;
  sort_order: number;
  builtin: number;
  active: number;
}

interface RawChange {
  field: string;
  from: string;
  to: string;
  secret: boolean;
}

interface Normalized {
  slug?: string;
  name?: string;
  shortName?: string;
  url?: string;
  group?: AccessGroup;
  fields?: AccessField[];
  sortOrder?: number;
  active?: boolean;
}

interface TokenEntry {
  userId: string;
  typeId: string;
  diffHash: string;
  expiresAt: number;
  used: boolean;
}

const COLUMNS = "id, slug, name, short_name, url, group_name, fields, sort_order, builtin, active";
const GROUPS: readonly AccessGroup[] = ["credenciales", "consulta"];
const KINDS: readonly AccessFieldKind[] = ["text", "secret", "email", "phone", "url"];
const SLUG_PATTERN = /^[a-z0-9-]{2,40}$/;
const KEY_PATTERN = /^[a-z0-9_]{1,32}$/;
const MAX_URL_LENGTH = 500;
const MAX_FIELDS = 20;
const MAX_SORT_ORDER = 9999;
const TOKEN_TTL_MS = 5 * 60 * 1000;
const TOMBSTONE_MS = 60 * 60 * 1000;
const MASK = "••••";
const CONFIRMED_BUILTIN_FIELDS = ["name", "shortName", "url", "group", "sortOrder", "fields"] as const;

const tokens = new Map<string, TokenEntry>();

function bad(message: string): ServiceError {
  return new ServiceError(message, 400);
}

function assertAdmin(actor: SessionUser | null): SessionUser {
  if (!actor) throw new ServiceError("No autorizado", 401);
  if (actor.role !== "admin") throw new ServiceError("Permisos insuficientes", 403);
  return actor;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch (error) {
    console.error("access type url could not be parsed", error);
    return "";
  }
}

function parseFields(raw: string): AccessField[] {
  try {
    return JSON.parse(raw) as AccessField[];
  } catch (error) {
    console.error("access type fields could not be parsed", error);
    return [];
  }
}

function toAccessType(row: AccessTypeRow): AccessType {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    shortName: row.short_name,
    url: row.url,
    host: hostOf(row.url),
    group: row.group_name,
    fields: parseFields(row.fields),
    sortOrder: row.sort_order,
    builtin: row.builtin === 1,
    active: row.active === 1,
  };
}

function findRow(id: string): AccessTypeRow {
  const row = getDb().prepare(`SELECT ${COLUMNS} FROM access_types WHERE id = ?`).get(id) as AccessTypeRow | undefined;
  if (!row) throw new ServiceError("Tipo de acceso no encontrado", 404);
  return row;
}

function boundedText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string") throw bad(`${label} es obligatorio`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max) throw bad(`${label} debe tener entre 1 y ${max} caracteres`);
  return trimmed;
}

function validUrl(value: unknown): string {
  if (typeof value !== "string") throw bad("El enlace es obligatorio");
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_URL_LENGTH) throw bad(`El enlace debe tener entre 1 y ${MAX_URL_LENGTH} caracteres`);
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw bad("El enlace no es válido");
  }
  if (parsed.protocol !== "https:") throw bad("El enlace debe usar https");
  if (parsed.username || parsed.password) throw bad("El enlace no puede incluir credenciales");
  return trimmed;
}

function validGroup(value: unknown): AccessGroup {
  if (typeof value !== "string" || !GROUPS.includes(value as AccessGroup)) throw bad("Grupo inválido");
  return value as AccessGroup;
}

function validSortOrder(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_SORT_ORDER) throw bad("Orden inválido");
  return value;
}

function validSlug(value: unknown): string {
  if (typeof value !== "string") throw bad("El identificador es obligatorio");
  const slug = value.trim().toLowerCase();
  if (!SLUG_PATTERN.test(slug)) throw bad("El identificador debe tener entre 2 y 40 caracteres: letras minúsculas, números y guiones");
  return slug;
}

function validFields(value: unknown): AccessField[] {
  if (!Array.isArray(value)) throw bad("Los campos deben ser una lista");
  if (value.length > MAX_FIELDS) throw bad(`Máximo ${MAX_FIELDS} campos`);
  const seen = new Set<string>();
  return value.map((entry: unknown): AccessField => {
    if (typeof entry !== "object" || entry === null) throw bad("Campo inválido");
    const candidate = entry as Record<string, unknown>;
    const key = candidate.key;
    if (typeof key !== "string" || !KEY_PATTERN.test(key)) throw bad("La clave del campo debe usar minúsculas, números y guion bajo (máximo 32)");
    if (seen.has(key)) throw bad("Las claves de los campos deben ser únicas");
    seen.add(key);
    const label = boundedText(candidate.label, "La etiqueta del campo", 60);
    const kind = candidate.kind;
    if (typeof kind !== "string" || !KINDS.includes(kind as AccessFieldKind)) throw bad("Tipo de campo inválido");
    if (typeof candidate.required !== "boolean") throw bad("El indicador de obligatorio debe ser booleano");
    return { key, label, kind: kind as AccessFieldKind, required: candidate.required };
  });
}

function requireFields(fields: AccessField[]): AccessField[] {
  if (fields.length === 0) throw bad("Agregue al menos un campo para que el acceso aparezca en las fichas");
  return fields;
}

function normalize(input: AccessTypeInput): Normalized {
  const out: Normalized = {};
  if (input.slug !== undefined) out.slug = validSlug(input.slug);
  if (input.name !== undefined) out.name = boundedText(input.name, "El nombre", 80);
  if (input.shortName !== undefined) out.shortName = boundedText(input.shortName, "El nombre corto", 40);
  if (input.url !== undefined) out.url = validUrl(input.url);
  if (input.group !== undefined) out.group = validGroup(input.group);
  if (input.fields !== undefined) out.fields = validFields(input.fields);
  if (input.sortOrder !== undefined) out.sortOrder = validSortOrder(input.sortOrder);
  if (input.active !== undefined) {
    if (typeof input.active !== "boolean") throw bad("Estado inválido");
    out.active = input.active;
  }
  return out;
}

function describeField(field: AccessField | undefined): string {
  if (!field) return "";
  return `${field.label} (${field.kind}, ${field.required ? "obligatorio" : "opcional"})`;
}

function diffFields(from: AccessField[], to: AccessField[]): RawChange[] {
  const changes: RawChange[] = [];
  const keys = Array.from(new Set([...from.map((f) => f.key), ...to.map((f) => f.key)]));
  for (const key of keys) {
    const before = from.find((f) => f.key === key);
    const after = to.find((f) => f.key === key);
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    changes.push({ field: `fields.${key}`, from: describeField(before), to: describeField(after), secret: before?.kind === "secret" || after?.kind === "secret" });
  }
  if (changes.length === 0 && JSON.stringify(from.map((f) => f.key)) !== JSON.stringify(to.map((f) => f.key))) {
    changes.push({ field: "fields.order", from: from.map((f) => f.key).join(", "), to: to.map((f) => f.key).join(", "), secret: false });
  }
  return changes;
}

function computeChanges(row: AccessTypeRow, patch: Normalized): RawChange[] {
  const changes: RawChange[] = [];
  const push = (field: string, from: string, to: string): void => {
    if (from !== to) changes.push({ field, from, to, secret: false });
  };
  if (patch.name !== undefined) push("name", row.name, patch.name);
  if (patch.shortName !== undefined) push("shortName", row.short_name, patch.shortName);
  if (patch.url !== undefined) push("url", row.url, patch.url);
  if (patch.group !== undefined) push("group", row.group_name, patch.group);
  if (patch.sortOrder !== undefined) push("sortOrder", String(row.sort_order), String(patch.sortOrder));
  if (patch.fields !== undefined) changes.push(...diffFields(parseFields(row.fields), patch.fields));
  if (patch.active !== undefined) push("active", String(row.active === 1), String(patch.active));
  return changes;
}

function publicChanges(changes: RawChange[]): DiffEntry[] {
  return changes.map((c) => (c.secret ? { field: c.field, from: MASK, to: MASK, masked: true, changed: true } : { field: c.field, from: c.from, to: c.to }));
}

function changedFieldNames(changes: RawChange[]): string[] {
  return Array.from(new Set(changes.map((c) => c.field.split(".")[0] ?? c.field)));
}

function hashOf(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function diffHashOf(changes: RawChange[]): string {
  return hashOf(JSON.stringify(changes.map((c) => [c.field, c.from, c.to])));
}

function pruneTokens(now: number): void {
  for (const [key, entry] of tokens) {
    if (entry.expiresAt + TOMBSTONE_MS < now) tokens.delete(key);
  }
}

function issueToken(actor: SessionUser, typeId: string, changes: RawChange[]): { token: string; expiresAt: string } {
  const now = Date.now();
  pruneTokens(now);
  const token = randomBytes(32).toString("hex");
  const expiresAt = now + TOKEN_TTL_MS;
  tokens.set(hashOf(token), { userId: actor.id, typeId, diffHash: diffHashOf(changes), expiresAt, used: false });
  return { token, expiresAt: new Date(expiresAt).toISOString() };
}

function mismatch(): ConfirmationError {
  return new ConfirmationError("La confirmación no corresponde a este cambio", 403, "CONFIRMATION_MISMATCH");
}

function verifyToken(actor: SessionUser, typeId: string, changes: RawChange[], token: string): TokenEntry {
  const entry = tokens.get(hashOf(token));
  if (!entry) throw mismatch();
  if (entry.userId !== actor.id || entry.typeId !== typeId) throw mismatch();
  if (entry.used || Date.now() > entry.expiresAt) throw new ConfirmationError("La confirmación expiró o ya fue utilizada", 409, "CONFIRMATION_EXPIRED");
  if (entry.diffHash !== diffHashOf(changes)) throw mismatch();
  return entry;
}

function storedValueKeys(typeId: string): Map<string, true> {
  const keys = new Map<string, true>();
  const rows = getDb().prepare("SELECT id, credentials FROM clients WHERE credentials IS NOT NULL").all() as { id: string; credentials: string }[];
  for (const row of rows) {
    let values: Record<string, unknown> | undefined;
    try {
      const parsed = JSON.parse(decryptText(row.credentials)) as { custom?: Record<string, Record<string, unknown>> };
      values = parsed.custom?.[typeId];
    } catch (error) {
      console.error(`access type stored values could not be read for client ${row.id}`, error);
      continue;
    }
    if (!values) continue;
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === "string" && value.length > 0) keys.set(key, true);
    }
  }
  return keys;
}

function assertFieldsCompatible(typeId: string, current: AccessField[], next: AccessField[]): void {
  const stored = storedValueKeys(typeId);
  for (const key of stored.keys()) {
    const before = current.find((f) => f.key === key);
    if (!before) continue;
    const after = next.find((f) => f.key === key);
    if (!after) throw new ServiceError("No se puede quitar un campo que ya tiene valores guardados", 409);
    if (after.kind !== before.kind) throw new ServiceError("No se puede cambiar el tipo de un campo que ya tiene valores guardados", 409);
  }
}

function inTransaction<T>(work: () => T): T {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function listAccessTypes(actor: SessionUser | null): AccessType[] {
  if (!actor) throw new ServiceError("No autorizado", 401);
  const where = actor.role === "admin" ? "" : "WHERE active = 1";
  const rows = getDb().prepare(`SELECT ${COLUMNS} FROM access_types ${where} ORDER BY sort_order, name`).all() as unknown as AccessTypeRow[];
  return rows.map(toAccessType);
}

export function createAccessType(actor: SessionUser | null, input: AccessTypeInput): AccessType {
  const admin = assertAdmin(actor);
  const slug = validSlug(input.slug);
  const name = boundedText(input.name, "El nombre", 80);
  const shortName = boundedText(input.shortName, "El nombre corto", 40);
  const url = validUrl(input.url);
  const group = validGroup(input.group);
  const fields = requireFields(validFields(input.fields ?? []));
  const requestedOrder = input.sortOrder === undefined ? undefined : validSortOrder(input.sortOrder);
  const db = getDb();
  return inTransaction(() => {
    if (db.prepare("SELECT id FROM access_types WHERE slug = ?").get(slug)) throw new ServiceError("Ya existe un tipo de acceso con ese identificador", 409);
    const nextOrder = (db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM access_types").get() as { n: number }).n;
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO access_types (id, slug, name, short_name, url, group_name, fields, sort_order, builtin, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)",
    ).run(id, slug, name, shortName, url, group, JSON.stringify(fields), requestedOrder ?? nextOrder, now, now);
    recordAudit(admin, "access_type.create", "access_type", id, `slug=${slug}`);
    return toAccessType(findRow(id));
  });
}

function applyPatch(row: AccessTypeRow, patch: Normalized): void {
  getDb()
    .prepare("UPDATE access_types SET name = ?, short_name = ?, url = ?, group_name = ?, fields = ?, sort_order = ?, active = ?, updated_at = ? WHERE id = ?")
    .run(
      patch.name ?? row.name,
      patch.shortName ?? row.short_name,
      patch.url ?? row.url,
      patch.group ?? row.group_name,
      JSON.stringify(patch.fields ?? parseFields(row.fields)),
      patch.sortOrder ?? row.sort_order,
      patch.active === undefined ? row.active : patch.active ? 1 : 0,
      new Date().toISOString(),
      row.id,
    );
}

export function updateAccessType(actor: SessionUser | null, id: string, input: AccessTypeInput): UpdateResult {
  const admin = assertAdmin(actor);
  const patch = normalize(input);
  return inTransaction((): UpdateResult => {
    const row = findRow(id);
    const builtin = row.builtin === 1;
    if (patch.slug !== undefined && patch.slug !== row.slug.toLowerCase()) throw bad("El identificador no se puede cambiar");
    const typed = builtin && row.slug.toLowerCase() !== "uaf";
    const currentFields = parseFields(row.fields);
    if (typed && patch.fields !== undefined && JSON.stringify(patch.fields) !== JSON.stringify(currentFields)) {
      throw bad("Los campos de un tipo predefinido con almacenamiento propio no se pueden editar");
    }
    if (!typed && patch.fields !== undefined) requireFields(patch.fields);
    const effective: Normalized = { ...patch };
    if (typed) delete effective.fields;
    const changes = computeChanges(row, effective);
    const dryRun = input.dryRun === true;
    if (patch.fields !== undefined && !typed && changes.some((c) => c.field.startsWith("fields."))) assertFieldsCompatible(id, currentFields, patch.fields);
    if (builtin && input.confirm === true && typeof input.confirmToken === "string") {
      const spent = tokens.get(hashOf(input.confirmToken));
      if (spent && spent.used && spent.userId === admin.id && spent.typeId === id) {
        throw new ConfirmationError("La confirmación expiró o ya fue utilizada", 409, "CONFIRMATION_EXPIRED");
      }
    }
    const needsConfirmation = builtin && changes.some((c) => (CONFIRMED_BUILTIN_FIELDS as readonly string[]).includes(c.field.split(".")[0] ?? ""));
    if (dryRun) {
      if (!needsConfirmation) return { applied: false, changes: publicChanges(changes), confirmToken: null, expiresAt: null };
      const issued = issueToken(admin, id, changes);
      return { applied: false, changes: publicChanges(changes), confirmToken: issued.token, expiresAt: issued.expiresAt };
    }
    if (needsConfirmation) {
      if (input.confirm !== true || typeof input.confirmToken !== "string") {
        const issued = issueToken(admin, id, changes);
        throw new ConfirmationError("Editar un tipo predefinido requiere confirmación", 409, "CONFIRMATION_REQUIRED", publicChanges(changes), issued.token, issued.expiresAt);
      }
      const entry = verifyToken(admin, id, changes, input.confirmToken);
      entry.used = true;
    }
    if (changes.length > 0) {
      applyPatch(row, effective);
      const edits = changes.filter((c) => c.field !== "active");
      if (edits.length > 0) {
        recordAudit(admin, "access_type.update", "access_type", id, `slug=${row.slug} changed=${changedFieldNames(edits).join(",")}`);
      }
      if (edits.length < changes.length) {
        recordAudit(admin, effective.active ? "access_type.activate" : "access_type.deactivate", "access_type", id, `slug=${row.slug}`);
      }
    }
    return { applied: true, accessType: toAccessType(findRow(id)) };
  });
}

export function deactivateAccessType(actor: SessionUser | null, id: string): AccessType {
  const admin = assertAdmin(actor);
  return inTransaction(() => {
    const row = findRow(id);
    if (row.active === 1) {
      getDb().prepare("UPDATE access_types SET active = 0, updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
      recordAudit(admin, "access_type.deactivate", "access_type", id, `slug=${row.slug}`);
    }
    return toAccessType(findRow(id));
  });
}
