import type { ComplianceStoredStatus, ComplianceWriteInput, ObligationId } from "./types";

export interface CellState {
  status: ComplianceStoredStatus;
  sentAt: string | null;
  reference: string | null;
  note: string | null;
}

export type CellField = "sentAt" | "reference" | "note";

export type SaveFn = (input: ComplianceWriteInput) => Promise<unknown>;

export type SaveResult = { ok: true; unchanged?: true; stale?: true } | { ok: false; error: string };

export interface CellAutosaveOptions {
  save: SaveFn;
  initial: CellState;
  period: string;
  obligation: ObligationId;
  today: string;
  serialize?: boolean;
}

export interface CellAutosave {
  confirmed: () => CellState;
  setStatus: (status: ComplianceStoredStatus) => Promise<SaveResult>;
  setField: (field: CellField, value: string) => Promise<SaveResult>;
  busy: () => boolean;
  dirty: () => boolean;
  flush: () => Promise<void>;
}

const UNAVAILABLE = "Servicio no disponible. Intente de nuevo.";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const UNCHANGED: SaveResult = { ok: true, unchanged: true };

export function describeLoss(current: CellState, next: ComplianceStoredStatus): string | null {
  if (next === "ENVIADO" || current.status === "PENDIENTE") return null;
  const lost: string[] = [];
  if (current.reference) lost.push("la referencia");
  if (next === "PENDIENTE" && current.note) lost.push("la nota");
  return lost.length > 0 ? lost.join(" y ") : null;
}

function stateFor(status: ComplianceStoredStatus, current: CellState, today: string): CellState {
  if (status === "ENVIADO") return { status, sentAt: current.sentAt ?? today, reference: current.reference, note: current.note };
  if (status === "NO_APLICA") return { status, sentAt: null, reference: null, note: current.note };
  return { status, sentAt: null, reference: null, note: null };
}

function inputFor(period: string, obligation: ObligationId, state: CellState): ComplianceWriteInput {
  const input: ComplianceWriteInput = { period, obligation, status: state.status };
  if (state.status === "ENVIADO" && state.sentAt) input.sentAt = state.sentAt;
  if (state.status === "ENVIADO" && state.reference) input.reference = state.reference;
  if (state.status !== "PENDIENTE" && state.note) input.note = state.note;
  return input;
}

function hasField(status: ComplianceStoredStatus, field: CellField): boolean {
  if (field === "note") return status !== "PENDIENTE";
  return status === "ENVIADO";
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : UNAVAILABLE;
}

function isRealDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function createCellAutosave(options: CellAutosaveOptions): CellAutosave {
  const { save, period, obligation, today, serialize = true } = options;
  let confirmed: CellState = { ...options.initial };
  let tail: Promise<unknown> = Promise.resolve();
  let pending = 0;
  let sequence = 0;
  let saved = false;

  async function commit(next: CellState): Promise<SaveResult> {
    sequence += 1;
    const mine = sequence;
    try {
      await save(inputFor(period, obligation, next));
    } catch (error) {
      if (mine !== sequence) return { ok: true, stale: true };
      return { ok: false, error: messageOf(error) };
    }
    if (mine !== sequence) return { ok: true, stale: true };
    confirmed = next;
    saved = true;
    return { ok: true };
  }

  function enqueue(task: () => Promise<SaveResult>): Promise<SaveResult> {
    pending += 1;
    const run = async (): Promise<SaveResult> => {
      try {
        return await task();
      } finally {
        pending -= 1;
      }
    };
    if (!serialize) return run();
    const result = tail.then(run);
    tail = result;
    return result;
  }

  return {
    confirmed: () => ({ ...confirmed }),
    setStatus: (status) =>
      enqueue(async () => {
        if (status === confirmed.status) return UNCHANGED;
        return commit(stateFor(status, confirmed, today));
      }),
    setField: (field, value) =>
      enqueue(async () => {
        if (!hasField(confirmed.status, field)) return UNCHANGED;
        if (field === "sentAt") {
          if (!DATE_PATTERN.test(value) || !isRealDate(value) || value < `${period}-01` || value > today || value === confirmed.sentAt) return UNCHANGED;
          return commit({ ...confirmed, sentAt: value });
        }
        const trimmed = value.trim();
        const next = trimmed === "" ? null : trimmed;
        if (next === confirmed[field]) return UNCHANGED;
        return commit({ ...confirmed, [field]: next });
      }),
    busy: () => pending > 0,
    dirty: () => saved,
    flush: async () => {
      await tail;
    },
  };
}
