"use client";

import { useRef, useState } from "react";
import { Check, Clock, Minus, X, type LucideIcon } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import { createCellAutosave, describeLoss, type CellField, type CellState } from "@/lib/cellAutosave";
import { formatDate, monthLabel } from "@/lib/compliance";
import { MAX_NOTE_LENGTH, MAX_REFERENCE_LENGTH } from "@/lib/complianceConfig";
import type { ComplianceCell, ComplianceStoredStatus, ObligationId } from "@/lib/types";
import { useDialogA11y } from "./useDialogA11y";

const STATUS_OPTIONS: { value: ComplianceStoredStatus; label: string; icon: LucideIcon }[] = [
  { value: "PENDIENTE", label: "Pendiente", icon: Clock },
  { value: "ENVIADO", label: "Enviado", icon: Check },
  { value: "NO_APLICA", label: "No aplica", icon: Minus },
];

const OPTION_CLASS =
  "flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-line px-2 py-2 text-xs has-[:checked]:border-brand has-[:checked]:bg-surface has-[:checked]:font-bold has-[:checked]:text-brand has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand lg:min-h-0";

interface Props {
  clientId: string;
  clientName: string;
  period: string;
  today: string;
  obligation: { id: ObligationId; label: string };
  cell: ComplianceCell;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}

interface FieldError {
  field: CellField;
  message: string;
}

export function ComplianceCellDialog({ clientId, clientName, period, today, obligation, cell, canEdit, onClose, onSaved }: Props) {
  const [autosave] = useState(() =>
    createCellAutosave({
      save: (input) => ApiClient.setComplianceCell(clientId, input),
      initial: { status: cell.status === "VENCIDO" ? "PENDIENTE" : cell.status, sentAt: cell.sentAt, reference: cell.reference, note: cell.note },
      period,
      obligation: obligation.id,
      today,
    }),
  );
  const [state, setState] = useState<CellState>(() => autosave.confirmed());
  const [sentAt, setSentAt] = useState(cell.sentAt ?? today);
  const [reference, setReference] = useState(cell.reference ?? "");
  const [note, setNote] = useState(cell.note ?? "");
  const [confirmTarget, setConfirmTarget] = useState<ComplianceStoredStatus | null>(null);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [saving, setSaving] = useState(false);
  const closing = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  async function close(): Promise<void> {
    if (closing.current) return;
    closing.current = true;
    const pending = canEdit ? await Promise.all([autosave.setField("reference", reference), autosave.setField("note", note)]) : [];
    await autosave.flush();
    const failed = pending.find((result) => !result.ok);
    if (failed) {
      closing.current = false;
      setState(autosave.confirmed());
      if (!failed.ok) setError(failed.error);
      return;
    }
    if (autosave.dirty()) onSaved();
    else onClose();
  }

  useDialogA11y(dialogRef, () => void close());

  async function apply(next: ComplianceStoredStatus): Promise<void> {
    setError("");
    setConfirmTarget(null);
    setSaving(true);
    const result = await autosave.setStatus(next);
    setSaving(false);
    setState(autosave.confirmed());
    if (result.ok) {
      closing.current = true;
      onSaved();
    } else setError(result.error);
  }

  function choose(next: ComplianceStoredStatus): void {
    if (next === state.status) {
      void close();
      return;
    }
    if (!canEdit || saving) return;
    if (describeLoss(state, next)) {
      setConfirmTarget(next);
      return;
    }
    void apply(next);
  }

  async function saveField(field: CellField, value: string): Promise<void> {
    if (!canEdit) return;
    setFieldError(null);
    setSaving(true);
    const result = await autosave.setField(field, value);
    setSaving(false);
    const confirmed = autosave.confirmed();
    setState(confirmed);
    if (!result.ok) {
      setFieldError({ field, message: result.error });
      if (field === "sentAt") setSentAt(confirmed.sentAt ?? today);
      if (field === "reference") setReference(confirmed.reference ?? "");
      if (field === "note") setNote(confirmed.note ?? "");
    }
  }

  const loss = confirmTarget ? describeLoss(state, confirmTarget) : null;
  const fieldAlert = (field: CellField) =>
    fieldError?.field === field && (
      <span role="alert" className="mt-1 block text-[11px] text-bad">
        {fieldError.message}
      </span>
    );

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="compliance-cell-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={() => void close()}
    >
      <div className="flex w-full max-w-sm flex-col gap-3 rounded-[10px] bg-card p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 id="compliance-cell-dialog-title" className="section-bar">
              <span className="truncate">
                {obligation.label}
                <span className="sr-only"> </span>
                <span aria-hidden="true"> · </span>
                {clientName}
              </span>
            </h2>
            <p className="mt-1 text-[11px] text-muted">
              {monthLabel(period)} · vence {formatDate(cell.dueDate)}
              {cell.markedByEmail && ` · marcado por ${cell.markedByEmail}`}
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Cerrar" onClick={() => void close()}>
            <X size={16} />
          </button>
        </div>
        <div role="radiogroup" aria-label="Estado" aria-disabled={!canEdit} className="flex gap-2">
          {STATUS_OPTIONS.map((option) => (
            <label key={option.value} className={OPTION_CLASS}>
              <input
                type="radio"
                name={`estado-${obligation.id}-${period}`}
                value={option.value}
                checked={state.status === option.value}
                disabled={saving}
                aria-disabled={!canEdit}
                className="sr-only"
                onChange={() => undefined}
                onClick={() => choose(option.value)}
              />
              <option.icon size={14} aria-hidden="true" />
              {option.label}
            </label>
          ))}
        </div>
        {saving && (
          <p role="status" className="text-[11px] text-muted">
            Guardando...
          </p>
        )}
        {confirmTarget && loss && (
          <div role="alertdialog" aria-label="Confirmar cambio" className="flex flex-col gap-2 rounded-md border border-warn/40 bg-warn/10 p-3 text-xs">
            <p>Se borrarán {loss} guardadas.</p>
            <div className="flex gap-2">
              <button type="button" className="btn-primary min-h-11 flex-1 lg:min-h-0" onClick={() => void apply(confirmTarget)}>
                Borrar y cambiar
              </button>
              <button type="button" className="btn-secondary min-h-11 flex-1 lg:min-h-0" onClick={() => setConfirmTarget(null)}>
                Cancelar
              </button>
            </div>
          </div>
        )}
        {state.status === "ENVIADO" && (
          <>
            <label>
              <span className="label">Fecha de envío</span>
              <input
                className="field"
                type="date"
                value={sentAt}
                min={`${period}-01`}
                max={today}
                disabled={!canEdit}
                onChange={(e) => {
                  setSentAt(e.target.value);
                  void saveField("sentAt", e.target.value);
                }}
              />
              {fieldAlert("sentAt")}
            </label>
            <label>
              <span className="label">Número de referencia</span>
              <input
                className="field"
                value={reference}
                maxLength={MAX_REFERENCE_LENGTH}
                disabled={!canEdit}
                onChange={(e) => setReference(e.target.value)}
                onBlur={() => void saveField("reference", reference)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  void saveField("reference", reference);
                }}
              />
              {fieldAlert("reference")}
            </label>
          </>
        )}
        {state.status !== "PENDIENTE" && (
          <label>
            <span className="label">Nota</span>
            <textarea
              className="field min-h-20"
              value={note}
              maxLength={MAX_NOTE_LENGTH}
              disabled={!canEdit}
              onChange={(e) => setNote(e.target.value)}
              onBlur={() => void saveField("note", note)}
            />
            {fieldAlert("note")}
          </label>
        )}
        {error && (
          <p role="alert" className="text-xs text-bad">
            {error}
          </p>
        )}
        {!canEdit && <p className="text-[11px] text-muted">Solo lectura: su usuario no puede editar clientes.</p>}
      </div>
    </div>
  );
}
