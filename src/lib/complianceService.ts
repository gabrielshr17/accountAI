import { assertCan, assertVisible, getClientBasics, listClientBasicsFor, ServiceError } from "./clientService";
import { buildMessage, currentPeriod, defaultPeriod, displayStatus, dueDate, isValidPeriod, monthLabel, previousPeriods, todayIn } from "./compliance";
import { MAX_NOTE_LENGTH, MAX_REFERENCE_LENGTH, OBLIGATIONS } from "./complianceConfig";
import { isValidEmail, mailtoUrl, normalizePhones, whatsappUrl } from "./contactLinks";
import { getDb } from "./db";
import type {
  ClientComplianceHistory,
  ComplianceBoard,
  ComplianceBoardRow,
  ComplianceCell,
  ComplianceCellResult,
  ComplianceCells,
  ComplianceMessage,
  ComplianceStoredStatus,
  ComplianceSummary,
  ObligationId,
  SessionUser,
} from "./types";

type Actor = Pick<SessionUser, "id" | "email" | "allClients" | "permissions">;

export type SendChannel = "whatsapp" | "email";

interface StoredRow {
  client_id: string;
  period: string;
  obligation: ObligationId;
  status: ComplianceStoredStatus;
  sent_at: string | null;
  reference: string | null;
  note: string | null;
  marked_by_email: string | null;
  updated_at: string;
}

interface WriteFields {
  period: string;
  obligation: ObligationId;
  status: ComplianceStoredStatus;
  sentAt: string | null;
  reference: string | null;
  note: string | null;
}

const STORED_STATUSES: readonly ComplianceStoredStatus[] = ["PENDIENTE", "ENVIADO", "NO_APLICA"];

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const REFERENCE_FORBIDDEN = /[\u0000-\u001f\u007f]/;

const NOTE_FORBIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f]/;

const DEFAULT_HISTORY_MONTHS = 12;

const MAX_HISTORY_MONTHS = 24;

const ROW_COLUMNS = "client_id, period, obligation, status, sent_at, reference, note, marked_by_email, updated_at";

function invalidBody(message = "Cuerpo de solicitud inválido"): ServiceError {
  return new ServiceError(message, 400);
}

function asObject(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw invalidBody();
  return body as Record<string, unknown>;
}

function field(body: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(body, key) ? body[key] : undefined;
}

function isRealDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function optionalText(value: unknown, label: string, max: number, forbidden: RegExp): string | null {
  if (typeof value !== "string") throw invalidBody(`${label} inválido`);
  if (forbidden.test(value)) throw invalidBody(`${label} contiene caracteres no permitidos`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw invalidBody(`${label} no puede superar ${max} caracteres`);
  return trimmed === "" ? null : trimmed;
}

function validateWrite(body: Record<string, unknown>, now: Date): WriteFields {
  const period = field(body, "period");
  if (!isValidPeriod(period)) throw invalidBody("Periodo inválido");
  if (period > currentPeriod(now)) throw invalidBody("Periodo futuro");
  const obligation = field(body, "obligation");
  if (!OBLIGATIONS.some((o) => o.id === obligation)) throw invalidBody("Obligación inválida");
  const status = field(body, "status");
  if (!STORED_STATUSES.includes(status as ComplianceStoredStatus)) throw invalidBody("Estado inválido");
  const sentAtRaw = field(body, "sentAt");
  const referenceRaw = field(body, "reference");
  const noteRaw = field(body, "note");
  const fields: WriteFields = { period, obligation: obligation as ObligationId, status: status as ComplianceStoredStatus, sentAt: null, reference: null, note: null };
  if (fields.status === "PENDIENTE") {
    if (sentAtRaw !== undefined || referenceRaw !== undefined || noteRaw !== undefined) throw invalidBody("Un estado pendiente no admite fecha, referencia ni nota");
    return fields;
  }
  if (noteRaw !== undefined) fields.note = optionalText(noteRaw, "Nota", MAX_NOTE_LENGTH, NOTE_FORBIDDEN);
  if (fields.status === "NO_APLICA") {
    if (sentAtRaw !== undefined || referenceRaw !== undefined) throw invalidBody("Un estado no aplica no admite fecha ni referencia");
    return fields;
  }
  const today = todayIn(now);
  if (sentAtRaw === undefined) fields.sentAt = today;
  else {
    if (typeof sentAtRaw !== "string" || !isRealDate(sentAtRaw)) throw invalidBody("Fecha de envío inválida");
    if (sentAtRaw > today) throw invalidBody("La fecha de envío no puede ser futura");
    if (sentAtRaw < `${period}-01`) throw invalidBody("La fecha de envío no puede ser anterior al periodo");
    fields.sentAt = sentAtRaw;
  }
  if (referenceRaw !== undefined) fields.reference = optionalText(referenceRaw, "Referencia", MAX_REFERENCE_LENGTH, REFERENCE_FORBIDDEN);
  return fields;
}

function toCell(period: string, obligation: ObligationId, row: StoredRow | undefined, today: string): ComplianceCell {
  const due = dueDate(period, obligation);
  return {
    status: displayStatus(row?.status ?? "PENDIENTE", due, today),
    dueDate: due,
    sentAt: row?.sent_at ?? null,
    markedByEmail: row?.marked_by_email ?? null,
    reference: row?.reference ?? null,
    note: row?.note ?? null,
    updatedAt: row?.updated_at ?? null,
  };
}

function buildCells(period: string, byObligation: Map<ObligationId, StoredRow> | undefined, today: string): ComplianceCells {
  const entries = OBLIGATIONS.map((o) => [o.id, toCell(period, o.id, byObligation?.get(o.id), today)] as const);
  return Object.fromEntries(entries) as ComplianceCells;
}

function resolvePeriod(period: string | null | undefined, now: Date): string {
  if (period === undefined || period === null) return defaultPeriod(now);
  if (!isValidPeriod(period)) throw invalidBody("Periodo inválido");
  return period;
}

function requireClient(user: Actor, clientId: string) {
  assertVisible(user, clientId);
  return getClientBasics(clientId);
}

function requireWritableClient(user: Actor, clientId: string) {
  assertCan(user, "editClients");
  const client = requireClient(user, clientId);
  if (client.status === "INACTIVO") throw new ServiceError("Cliente inactivo", 409);
  return client;
}

function summarize(rows: ComplianceBoardRow[]): ComplianceSummary {
  const summary: ComplianceSummary = { clients: rows.length, done: 0, pending: 0, overdue: 0, notApplicable: 0 };
  for (const row of rows) {
    for (const cell of Object.values(row.cells)) {
      if (cell.status === "ENVIADO") summary.done += 1;
      else if (cell.status === "PENDIENTE") summary.pending += 1;
      else if (cell.status === "VENCIDO") summary.overdue += 1;
      else summary.notApplicable += 1;
    }
  }
  return summary;
}

export function getBoardFor(user: Actor, periodParam: string | null | undefined, now: Date = new Date()): ComplianceBoard {
  const period = resolvePeriod(periodParam, now);
  const today = todayIn(now);
  const stored = getDb().prepare(`SELECT ${ROW_COLUMNS} FROM compliance_records WHERE period = ?`).all(period) as unknown as StoredRow[];
  const byClient = new Map<string, Map<ObligationId, StoredRow>>();
  for (const row of stored) {
    const cells = byClient.get(row.client_id) ?? new Map<ObligationId, StoredRow>();
    cells.set(row.obligation, row);
    byClient.set(row.client_id, cells);
  }
  const rows: ComplianceBoardRow[] = listClientBasicsFor(user)
    .filter((client) => client.status !== "INACTIVO")
    .sort((a, b) => a.name.localeCompare(b.name, "es"))
    .map((client) => ({ clientId: client.id, name: client.name, rnc: client.rnc, cells: buildCells(period, byClient.get(client.id), today) }));
  return {
    period,
    today,
    obligations: OBLIGATIONS.map((o) => ({ id: o.id, label: o.label, dueDate: dueDate(period, o.id) })),
    rows,
    summary: summarize(rows),
  };
}

function parseMonths(months: string | null | undefined): number {
  if (months === undefined || months === null) return DEFAULT_HISTORY_MONTHS;
  if (!/^\d{1,3}$/.test(months)) throw invalidBody("Cantidad de meses inválida");
  const count = Number(months);
  if (count < 1 || count > MAX_HISTORY_MONTHS) throw invalidBody("Cantidad de meses inválida");
  return count;
}

export function getHistoryFor(user: Actor, clientId: string, months: string | null | undefined, now: Date = new Date()): ClientComplianceHistory {
  requireClient(user, clientId);
  const count = parseMonths(months);
  const periods = previousPeriods(defaultPeriod(now), count);
  const today = todayIn(now);
  const stored = getDb()
    .prepare(`SELECT ${ROW_COLUMNS} FROM compliance_records WHERE client_id = ? AND period BETWEEN ? AND ?`)
    .all(clientId, periods[periods.length - 1], periods[0]) as unknown as StoredRow[];
  const byPeriod = new Map<string, Map<ObligationId, StoredRow>>();
  for (const row of stored) {
    const cells = byPeriod.get(row.period) ?? new Map<ObligationId, StoredRow>();
    cells.set(row.obligation, row);
    byPeriod.set(row.period, cells);
  }
  return { today, periods: periods.map((period) => ({ period, cells: buildCells(period, byPeriod.get(period), today) })) };
}

export function setCellAs(user: Actor, clientId: string, body: unknown, now: Date = new Date()): { cell: ComplianceCellResult; previousStatus: ComplianceStoredStatus } {
  const input = asObject(body);
  requireWritableClient(user, clientId);
  const fields = validateWrite(input, now);
  const db = getDb();
  const previous = db.prepare("SELECT status FROM compliance_records WHERE client_id = ? AND period = ? AND obligation = ?").get(clientId, fields.period, fields.obligation) as
    { status: ComplianceStoredStatus } | undefined;
  const updatedAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO compliance_records (client_id, period, obligation, status, sent_at, reference, note, marked_by_user_id, marked_by_email, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (client_id, period, obligation) DO UPDATE SET
       status = excluded.status, sent_at = excluded.sent_at, reference = excluded.reference, note = excluded.note,
       marked_by_user_id = excluded.marked_by_user_id, marked_by_email = excluded.marked_by_email, updated_at = excluded.updated_at`,
  ).run(clientId, fields.period, fields.obligation, fields.status, fields.sentAt, fields.reference, fields.note, user.id, user.email, updatedAt);
  const row: StoredRow = {
    client_id: clientId,
    period: fields.period,
    obligation: fields.obligation,
    status: fields.status,
    sent_at: fields.sentAt,
    reference: fields.reference,
    note: fields.note,
    marked_by_email: user.email,
    updated_at: updatedAt,
  };
  const cell = { ...toCell(fields.period, fields.obligation, row, todayIn(now)), period: fields.period, obligation: fields.obligation };
  return { cell, previousStatus: previous?.status ?? "PENDIENTE" };
}

export function getMessageFor(user: Actor, clientId: string, periodParam: string | null | undefined, now: Date = new Date()): ComplianceMessage {
  if (periodParam === undefined || periodParam === null || !isValidPeriod(periodParam)) throw invalidBody("Periodo inválido");
  const client = requireClient(user, clientId);
  const today = todayIn(now);
  const stored = getDb().prepare(`SELECT ${ROW_COLUMNS} FROM compliance_records WHERE client_id = ? AND period = ?`).all(clientId, periodParam) as unknown as StoredRow[];
  const cells = buildCells(periodParam, new Map(stored.map((row) => [row.obligation, row])), today);
  const message = buildMessage({ name: client.name, period: periodParam, today, cells });
  const phones = normalizePhones(client.phones);
  const subject = `Estado de obligaciones fiscales - ${monthLabel(periodParam)}`;
  const addresses = [...new Set(client.emails.map((email) => email.trim()).filter(isValidEmail))];
  return {
    period: periodParam,
    message,
    whatsapp: phones.digits.map((digits) => ({ label: `+${digits}`, url: whatsappUrl(digits, message) })),
    email: addresses.map((address) => ({ address, url: mailtoUrl(address, subject, message) })),
    skippedPhones: phones.skipped,
  };
}

export function prepareSend(user: Actor, clientId: string, body: unknown): { period: string; channel: SendChannel } {
  const input = asObject(body);
  requireWritableClient(user, clientId);
  const period = field(input, "period");
  if (!isValidPeriod(period)) throw invalidBody("Periodo inválido");
  const channel = field(input, "channel");
  if (channel !== "whatsapp" && channel !== "email") throw invalidBody("Canal inválido");
  return { period, channel };
}
