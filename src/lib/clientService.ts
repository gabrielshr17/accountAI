import { randomUUID } from "node:crypto";
import { parseAttachmentLabel } from "./attachmentLabel";
import { latestCardImage } from "./cardImage";
import { parseCardInput, type CardDraft } from "./cardCodes";
import { decryptText, encryptText } from "./crypto";
import { getDb } from "./db";
import { ServiceError } from "./serviceError";
import { cleanRnc, RNC_ERROR, validateRnc } from "./rnc";
import { emptyClientInput, KIND_META } from "./types";
import type {
  Attachment,
  AttachmentKind,
  CertificateFile,
  Company,
  ClientInput,
  ClientRecord,
  ClientStatus,
  ClientSummary,
  ClientView,
  Credentials,
  MatrixEntry,
  Permissions,
  SessionUser,
} from "./types";

export { ServiceError };

interface Row {
  id: string;
  data: string;
  credentials: string;
}

type StoredClient = Omit<ClientRecord, "credentials">;

function normalizeMipyme(value: Partial<Credentials["mipyme"]> | undefined): Credentials["mipyme"] {
  return { user: String(value?.user ?? ""), password: String(value?.password ?? "") };
}

const MAX_CUSTOM_VALUE_LENGTH = 500;
const OLD_CARD_FIELDS = ["type", "user", "password", "matrix"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeStoredCustom(raw: unknown): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {};
  if (!isPlainObject(raw)) return result;
  for (const [typeId, values] of Object.entries(raw)) {
    if (!isPlainObject(values)) continue;
    result[typeId] = {};
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === "string") result[typeId][key] = value;
    }
  }
  return result;
}

function badInput(message: string): ServiceError {
  return new ServiceError(message, 400);
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function normalizeCompany(raw: unknown): Company {
  const source: Record<string, unknown> = isPlainObject(raw) ? raw : {};
  const partners = Array.isArray(source.partners)
    ? source.partners.filter(isPlainObject).map((partner) => ({
        name: asText(partner.name),
        role: asText(partner.role),
        cedula: asText(partner.cedula),
        phone: asText(partner.phone),
      }))
    : [];
  return {
    activity: asText(source.activity),
    localAdmin: asText(source.localAdmin),
    address: asText(source.address),
    branches: asStringList(source.branches),
    phones: asStringList(source.phones),
    emails: asStringList(source.emails),
    website: asText(source.website),
    representativeCedula: asText(source.representativeCedula),
    partners,
  };
}

function parseCustomInput(raw: unknown): Record<string, Record<string, string>> {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) throw badInput("Los datos de acceso personalizados son inválidos");
  const rows = getDb().prepare("SELECT id, fields FROM access_types").all() as unknown as { id: string; fields: string }[];
  const keysByType = new Map<string, Set<string>>();
  for (const row of rows) {
    const fields = JSON.parse(row.fields) as { key: string }[];
    keysByType.set(row.id, new Set(fields.map((f) => f.key)));
  }
  const parsed: Record<string, Record<string, string>> = {};
  for (const [typeId, values] of Object.entries(raw)) {
    const allowed = keysByType.get(typeId);
    if (!allowed) throw badInput("Tipo de acceso desconocido");
    if (!isPlainObject(values)) throw badInput("Los valores del tipo de acceso son inválidos");
    parsed[typeId] = {};
    for (const [key, value] of Object.entries(values)) {
      if (!allowed.has(key)) throw badInput("Campo desconocido para el tipo de acceso");
      if (typeof value !== "string") throw badInput("El valor del campo debe ser texto");
      if (value.length > MAX_CUSTOM_VALUE_LENGTH) throw badInput(`El valor del campo no puede superar ${MAX_CUSTOM_VALUE_LENGTH} caracteres`);
      parsed[typeId][key] = value;
    }
  }
  return parsed;
}

function mergeCustom(kept: Record<string, Record<string, string>>, incoming: Record<string, Record<string, string>>): Record<string, Record<string, string>> {
  const merged: Record<string, Record<string, string>> = {};
  for (const [typeId, values] of Object.entries(kept)) merged[typeId] = { ...values };
  for (const [typeId, values] of Object.entries(incoming)) merged[typeId] = { ...merged[typeId], ...values };
  return merged;
}

function toStored(row: Pick<Row, "data">): StoredClient {
  const stored = JSON.parse(row.data) as StoredClient;
  const defaults = emptyClientInput();
  return { ...stored, certificateFile: stored.certificateFile ?? null, company: { ...defaults.company, ...stored.company } };
}

function toCredentials(row: Pick<Row, "credentials">): Credentials {
  const defaults = emptyClientInput();
  const rawCredentials = JSON.parse(decryptText(row.credentials)) as Partial<Credentials>;
  return {
    ...defaults.credentials,
    ...rawCredentials,
    mipyme: normalizeMipyme(rawCredentials.mipyme),
    certificado: { password: String(rawCredentials.certificado?.password ?? "") },
    card: { ...defaults.credentials.card, ...rawCredentials.card },
    custom: normalizeStoredCustom(rawCredentials.custom),
  };
}

function toRecord(row: Row): ClientRecord {
  return { ...toStored(row), credentials: toCredentials(row) };
}

function save(client: ClientRecord): void {
  const { credentials, ...stored } = client;
  getDb()
    .prepare("UPDATE clients SET rnc = ?, data = ?, credentials = ? WHERE id = ?")
    .run(client.rnc, JSON.stringify(stored), encryptText(JSON.stringify(credentials)), client.id);
}

function allRecords(): ClientRecord[] {
  const rows = getDb().prepare("SELECT id, data, credentials FROM clients").all() as unknown as Row[];
  return rows.map(toRecord).sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt));
}

export function listSummaries(hideCardPhotos = false): ClientSummary[] {
  return allRecords().map((c) => ({
    id: c.id,
    rnc: c.rnc,
    name: c.name,
    status: c.status,
    company: c.company,
    attachmentCount: c.attachments.filter((a) => !(hideCardPhotos && a.kind === "tarjeta")).length,
    hasMatrix: Object.keys(c.credentials.card.matrix).length > 0,
    lastOpenedAt: c.lastOpenedAt,
  }));
}

export function listMatrices(): MatrixEntry[] {
  return allRecords()
    .filter((c) => Object.keys(c.credentials.card.matrix).length > 0)
    .map((c) => ({ id: c.id, name: c.name, rnc: c.rnc, matrix: c.credentials.card.matrix }));
}

export function getClient(id: string): ClientRecord {
  const row = getDb().prepare("SELECT id, data, credentials FROM clients WHERE id = ?").get(id) as Row | undefined;
  if (!row) throw new ServiceError("Cliente no encontrado", 404);
  return toRecord(row);
}

export interface ClientPdfSource {
  client: Pick<ClientRecord, "name" | "rnc" | "status" | "company">;
  credentials: Credentials | null;
}

export function getClientForPdf(user: Actor, id: string, includeAccess: boolean): ClientPdfSource {
  assertVisible(user, id);
  if (includeAccess) assertCan(user, "viewCredentials");
  const columns = includeAccess ? "data, credentials" : "data";
  const row = getDb().prepare(`SELECT ${columns} FROM clients WHERE id = ?`).get(id) as Partial<Row> | undefined;
  if (!row || row.data === undefined) throw new ServiceError("Cliente no encontrado", 404);
  const { name, rnc, status, company } = toStored({ data: row.data });
  const credentials = includeAccess && row.credentials !== undefined ? toCredentials({ credentials: row.credentials }) : null;
  return { client: { name, rnc, status, company }, credentials };
}

export function touchClient(id: string): ClientRecord {
  const client = getClient(id);
  client.lastOpenedAt = new Date().toISOString();
  save(client);
  return client;
}

const CLIENT_STATUSES: readonly ClientStatus[] = ["ACTIVO", "PENDIENTE_DGII", "INACTIVO"];

function validate(input: ClientInput, currentId?: string, current?: ClientRecord): ClientInput {
  const name = input.name?.trim();
  if (!name) throw new ServiceError("La razón social es obligatoria", 400);
  if (!validateRnc(input.rnc)) throw new ServiceError(RNC_ERROR, 400);
  if (!input.company || !input.credentials) throw new ServiceError("Datos de empresa y credenciales requeridos", 400);
  if (!CLIENT_STATUSES.includes(input.status)) throw new ServiceError("Estado de cliente inválido", 400);
  const rnc = cleanRnc(input.rnc);
  const dup = getDb().prepare("SELECT id FROM clients WHERE rnc = ?").get(rnc) as { id: string } | undefined;
  if (dup && dup.id !== currentId) throw new ServiceError("Ya existe un cliente con ese RNC", 409);
  const defaultCard = emptyClientInput().credentials.card;
  const kept = current?.credentials.card ?? defaultCard;
  const sentCard: Partial<Credentials["card"]> = isPlainObject(input.credentials.card) ? input.credentials.card : {};
  const keptOldFields = Object.fromEntries(OLD_CARD_FIELDS.map((field) => [field, kept[field]]));
  const sentOldFields = Object.fromEntries(OLD_CARD_FIELDS.filter((field) => sentCard[field] !== undefined).map((field) => [field, sentCard[field]]));
  const custom = mergeCustom(current?.credentials.custom ?? {}, parseCustomInput(input.credentials.custom));
  const credentials: Credentials = {
    ...input.credentials,
    mipyme: normalizeMipyme(input.credentials.mipyme),
    certificado: { password: String(input.credentials.certificado?.password ?? "") },
    card: { ...defaultCard, ...keptOldFields, ...sentOldFields, serial: kept.serial, codes: kept.codes, sourceAttachmentId: kept.sourceAttachmentId },
    custom,
  };
  return { rnc, name, status: input.status, company: normalizeCompany(input.company), credentials };
}

export function createClient(input: ClientInput): ClientRecord {
  const valid = validate(input);
  const now = new Date().toISOString();
  const client: ClientRecord = { ...valid, id: randomUUID(), attachments: [], certificateFile: null, lastOpenedAt: now, createdAt: now };
  const { credentials, ...stored } = client;
  getDb()
    .prepare("INSERT INTO clients (id, rnc, data, credentials) VALUES (?, ?, ?, ?)")
    .run(client.id, client.rnc, JSON.stringify(stored), encryptText(JSON.stringify(credentials)));
  return client;
}

export function updateClient(id: string, input: ClientInput): ClientRecord {
  const current = getClient(id);
  const valid = validate(input, id, current);
  const updated: ClientRecord = { ...current, ...valid };
  save(updated);
  return updated;
}

export function deleteClient(id: string): string[] {
  const client = getClient(id);
  getDb().prepare("DELETE FROM clients WHERE id = ?").run(id);
  const stored = client.attachments.map((a) => a.storedName);
  return client.certificateFile ? [...stored, client.certificateFile.storedName] : stored;
}

export function addAttachment(id: string, attachment: Omit<Attachment, "id">): Attachment {
  const client = getClient(id);
  const label = attachment.kind === "otro" || attachment.label !== undefined ? parseAttachmentLabel(attachment.label) : undefined;
  const created: Attachment = {
    id: randomUUID(),
    kind: attachment.kind,
    name: attachment.name,
    description: attachment.description,
    mime: attachment.mime,
    size: attachment.size,
    storedName: attachment.storedName,
    ...(label === undefined ? {} : { label }),
  };
  client.attachments.push(created);
  save(client);
  return created;
}

export function renameAttachment(id: string, attachmentId: string, labelRaw: unknown): { attachment: Attachment; previousTitle: string } {
  const label = parseAttachmentLabel(labelRaw);
  const client = getClient(id);
  const attachment = client.attachments.find((a) => a.id === attachmentId);
  if (!attachment) throw new ServiceError("Archivo no encontrado", 404);
  const previousTitle = attachment.label ?? KIND_META[attachment.kind].title;
  attachment.label = label;
  save(client);
  return { attachment, previousTitle };
}

export function saveCardAs(user: Actor, clientId: string, body: unknown): CardDraft {
  assertCan(user, "viewCredentials");
  assertCan(user, "editClients");
  assertVisible(user, clientId);
  const card = parseCardInput(body);
  const client = getClient(clientId);
  client.credentials.card = { ...client.credentials.card, serial: card.serial, codes: card.codes, sourceAttachmentId: latestCardImage(client.attachments)?.id ?? null };
  save(client);
  return card;
}

export function assertCanReadCard(user: Actor, clientId: string): void {
  assertCan(user, "viewCredentials");
  assertCan(user, "editClients");
  assertVisible(user, clientId);
}

export function hasSavedCardCodes(clientId: string): boolean {
  return Object.values(getClient(clientId).credentials.card.codes).some((code) => code !== "");
}

export function selectCardPhotoToRead(clientId: string): Attachment {
  const cards = getClient(clientId).attachments.filter((a) => a.kind === "tarjeta");
  const photo = cards.filter((a) => a.mime === "image/jpeg" || a.mime === "image/png").at(-1);
  if (photo) return photo;
  if (cards.some((a) => a.mime === "application/pdf")) throw new ServiceError("La lectura automática solo admite imágenes JPG o PNG; la tarjeta anexa es un PDF", 400);
  throw new ServiceError("No hay imagen de la tarjeta", 404);
}

export function removeAttachment(id: string, attachmentId: string): Attachment | undefined {
  const client = getClient(id);
  const removed = client.attachments.find((a) => a.id === attachmentId);
  client.attachments = client.attachments.filter((a) => a.id !== attachmentId);
  save(client);
  return removed;
}

export function findAttachmentByStoredName(storedName: string): Attachment | undefined {
  return allRecords()
    .flatMap((c) => c.attachments)
    .find((a) => a.storedName === storedName);
}

type Actor = Pick<SessionUser, "id" | "allClients" | "permissions">;

export function assertCan(user: Actor, permission: keyof Permissions): void {
  if (!user.permissions[permission]) throw new ServiceError("No tiene permiso para realizar esta acción", 403);
}

function assignedIds(user: Actor): Set<string> {
  const rows = getDb().prepare("SELECT client_id AS clientId FROM client_assignments WHERE user_id = ?").all(user.id) as { clientId: string }[];
  return new Set(rows.map((r) => r.clientId));
}

export function assertVisible(user: Actor, clientId: string): void {
  if (user.allClients) return;
  if (!assignedIds(user).has(clientId)) throw new ServiceError("Cliente no encontrado", 404);
}

function visibleTo<T extends { id: string }>(user: Actor, items: T[]): T[] {
  if (user.allClients) return items;
  const ids = assignedIds(user);
  return items.filter((item) => ids.has(item.id));
}

export interface ClientBasics {
  id: string;
  name: string;
  rnc: string;
  status: ClientStatus;
  phones: string[];
  emails: string[];
}

function toBasics(row: { id: string; rnc: string; data: string }): ClientBasics {
  const stored = JSON.parse(row.data) as Partial<StoredClient>;
  const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []);
  return {
    id: row.id,
    name: String(stored.name ?? ""),
    rnc: row.rnc,
    status: stored.status ?? "ACTIVO",
    phones: strings(stored.company?.phones),
    emails: strings(stored.company?.emails),
  };
}

export function listClientBasicsFor(user: Actor): ClientBasics[] {
  const rows = getDb().prepare("SELECT id, rnc, data FROM clients").all() as { id: string; rnc: string; data: string }[];
  return visibleTo(user, rows.map(toBasics));
}

export function getClientBasics(id: string): ClientBasics {
  const row = getDb().prepare("SELECT id, rnc, data FROM clients WHERE id = ?").get(id) as { id: string; rnc: string; data: string } | undefined;
  if (!row) throw new ServiceError("Cliente no encontrado", 404);
  return toBasics(row);
}

function toView(client: ClientRecord): ClientView {
  const file = client.certificateFile;
  return { ...client, certificateFile: file ? { name: file.name, size: file.size, uploadedAt: file.uploadedAt } : null };
}

function redact(client: ClientRecord): ClientView {
  return { ...toView(client), attachments: client.attachments.filter((a) => a.kind !== "tarjeta"), certificateFile: null, credentials: { ...emptyClientInput().credentials, custom: {} } };
}

export function listSummariesFor(user: Actor): ClientSummary[] {
  return visibleTo(user, listSummaries(!user.permissions.viewCredentials));
}

export function listMatricesFor(user: Actor): MatrixEntry[] {
  assertCan(user, "viewCredentials");
  return visibleTo(user, listMatrices());
}

export function openClient(user: Actor, id: string, touch: boolean): ClientView {
  assertVisible(user, id);
  const client = touch ? touchClient(id) : getClient(id);
  return user.permissions.viewCredentials ? toView(client) : redact(client);
}

export function createClientAs(user: Actor, input: ClientInput): ClientView {
  assertCan(user, "createClients");
  const created = createClient(user.permissions.viewCredentials ? input : { ...input, credentials: emptyClientInput().credentials });
  if (!user.allClients) getDb().prepare("INSERT OR IGNORE INTO client_assignments (client_id, user_id) VALUES (?, ?)").run(created.id, user.id);
  return user.permissions.viewCredentials ? toView(created) : redact(created);
}

export function updateClientAs(user: Actor, id: string, input: ClientInput): ClientView {
  assertCan(user, "editClients");
  assertVisible(user, id);
  if (user.permissions.viewCredentials) return toView(updateClient(id, input));
  const current = getClient(id);
  return redact(updateClient(id, { ...input, credentials: current.credentials }));
}

export function deleteClientAs(user: Actor, id: string): string[] {
  assertCan(user, "deleteClients");
  assertVisible(user, id);
  return deleteClient(id);
}

export function assertCanManageFiles(user: Actor, clientId: string): void {
  assertCan(user, "manageFiles");
  assertVisible(user, clientId);
}

export function findAttachmentFor(user: Actor, storedName: string): Attachment | undefined {
  const owner = allRecords().find((c) => c.attachments.some((a) => a.storedName === storedName));
  if (!owner) return undefined;
  assertVisible(user, owner.id);
  const attachment = owner.attachments.find((a) => a.storedName === storedName);
  if (attachment?.kind === "tarjeta" && !user.permissions.viewCredentials) return undefined;
  return attachment;
}

export function assertCanHandleKind(user: Actor, kind: AttachmentKind): void {
  if (kind === "tarjeta") assertCan(user, "viewCredentials");
}

export function assertCanHandleAttachment(user: Actor, clientId: string, attachmentId: string): void {
  const attachment = getClient(clientId).attachments.find((a) => a.id === attachmentId);
  if (attachment) assertCanHandleKind(user, attachment.kind);
}

export function assertCanDeleteFiles(user: Actor, clientId: string): void {
  assertCan(user, "deleteFiles");
  assertVisible(user, clientId);
}

export function assertCanDeleteCertificate(user: Actor, clientId: string): void {
  assertCan(user, "viewCredentials");
  assertCan(user, "deleteFiles");
  assertVisible(user, clientId);
}

export function assertCanManageCertificate(user: Actor, clientId: string): void {
  assertCan(user, "viewCredentials");
  assertCan(user, "manageFiles");
  assertVisible(user, clientId);
}

export function getCertificateFor(user: Actor, clientId: string): CertificateFile {
  assertCan(user, "viewCredentials");
  assertVisible(user, clientId);
  const file = getClient(clientId).certificateFile;
  if (!file) throw new ServiceError("El cliente no tiene certificado digital", 404);
  return file;
}

export function setCertificateAs(
  user: Actor,
  clientId: string,
  file: Pick<CertificateFile, "name" | "size" | "storedName">,
): { previous: CertificateFile | null; current: CertificateFile } {
  assertCanManageCertificate(user, clientId);
  const client = getClient(clientId);
  const previous = client.certificateFile;
  const current: CertificateFile = { name: file.name, size: file.size, storedName: file.storedName, uploadedAt: new Date().toISOString() };
  client.certificateFile = current;
  save(client);
  return { previous, current };
}

export function clearCertificateAs(user: Actor, clientId: string): CertificateFile {
  assertCanDeleteCertificate(user, clientId);
  const client = getClient(clientId);
  const previous = client.certificateFile;
  if (!previous) throw new ServiceError("El cliente no tiene certificado digital", 404);
  client.certificateFile = null;
  save(client);
  return previous;
}
