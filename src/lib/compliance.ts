import { COMPLIANCE_TIME_ZONE, DUE_MONTH_OFFSET, MAX_COMPANY_NAME_LENGTH, MAX_YEAR, MIN_YEAR, OBLIGATIONS } from "./complianceConfig";
import type { ComplianceCell, ComplianceCells, ComplianceDisplayStatus, ComplianceStoredStatus, ObligationId } from "./types";

const MONTH_NAMES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"] as const;

const PERIOD_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: COMPLIANCE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function parsePeriod(period: string): { year: number; month: number } {
  const match = PERIOD_PATTERN.exec(period);
  if (!match) throw new RangeError(`Invalid period: ${period}`);
  return { year: Number(match[1]), month: Number(match[2]) };
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function todayIn(now: Date = new Date()): string {
  return dateFormat.format(now);
}

export function currentPeriod(now: Date = new Date()): string {
  return todayIn(now).slice(0, 7);
}

export function defaultPeriod(now: Date = new Date()): string {
  const { year, month } = parsePeriod(currentPeriod(now));
  const previous = shiftMonth(year, month, -1);
  return `${previous.year}-${pad(previous.month)}`;
}

export function isValidPeriod(period: unknown): period is string {
  if (typeof period !== "string") return false;
  const match = PERIOD_PATTERN.exec(period);
  if (!match) return false;
  const year = Number(match[1]);
  return year >= MIN_YEAR && year <= MAX_YEAR;
}

export function previousPeriods(from: string, count: number): string[] {
  const { year, month } = parsePeriod(from);
  return Array.from({ length: count }, (_, i) => {
    const shifted = shiftMonth(year, month, -i);
    return `${shifted.year}-${pad(shifted.month)}`;
  });
}

export function dueDate(period: string, obligation: ObligationId): string {
  const { year, month } = parsePeriod(period);
  const due = shiftMonth(year, month, DUE_MONTH_OFFSET);
  const definition = OBLIGATIONS.find((o) => o.id === obligation);
  if (!definition) throw new RangeError(`Unknown obligation: ${obligation}`);
  return `${due.year}-${pad(due.month)}-${pad(definition.dueDay)}`;
}

export function displayStatus(stored: ComplianceStoredStatus, due: string, today: string): ComplianceDisplayStatus {
  return stored === "PENDIENTE" && today > due ? "VENCIDO" : stored;
}

export function monthLabel(period: string): string {
  const { year, month } = parsePeriod(period);
  return `${MONTH_NAMES[month - 1]} de ${year}`;
}

export function monthPickerLabel(period: string): string {
  const { year, month } = parsePeriod(period);
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

export function formatDayMonth(isoDate: string): string {
  return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}`;
}

export function formatDate(isoDate: string): string {
  return `${formatDayMonth(isoDate)}/${isoDate.slice(0, 4)}`;
}

function cleanName(name: string): string {
  return name
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_COMPANY_NAME_LENGTH)
    .trim();
}

type MessageCell = Pick<ComplianceCell, "status" | "sentAt" | "dueDate">;

function describeCell(label: string, verb: string, cell: MessageCell): string {
  switch (cell.status) {
    case "ENVIADO":
      return cell.sentAt ? `${label} ${verb} el ${formatDayMonth(cell.sentAt)}` : `${label} ${verb}`;
    case "VENCIDO":
      return `${label} vencido (venció el ${formatDayMonth(cell.dueDate)})`;
    case "NO_APLICA":
      return `${label} no aplica`;
    default:
      return `${label} pendiente`;
  }
}

export interface MessageInput {
  name: string;
  period: string;
  today: string;
  cells: Record<ObligationId, MessageCell> | ComplianceCells;
}

export function buildMessage({ name, period, cells }: MessageInput): string {
  const items = OBLIGATIONS.map((o) => describeCell(o.label, o.verb, cells[o.id]));
  return `Hola ${cleanName(name)}, en ${monthLabel(period)}: ${items.join(", ")}.`;
}
