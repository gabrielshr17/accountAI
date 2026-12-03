"use client";

import { useEffect, useRef } from "react";
import { ShieldAlert } from "lucide-react";
import { formatChange } from "@/lib/accessTypeForm";
import type { AccessTypeChange } from "@/lib/types";

interface Props {
  typeName: string;
  changes: AccessTypeChange[];
  busy: boolean;
  error: string;
  notice: string;
  onConfirm: () => void;
  onCancel: () => void;
}

const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

export function ConfirmBuiltinEditDialog({ typeName, changes, busy, error, notice, onConfirm, onCancel }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef(onCancel);

  useEffect(() => {
    cancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelButton.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!panel.current.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, []);

  const rows = changes.map(formatChange);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-builtin-title"
        className="flex max-h-[92vh] w-full max-w-xl flex-col gap-3 overflow-y-auto rounded-[10px] bg-card p-5"
      >
        <h2 id="confirm-builtin-title" className="section-bar">
          Confirmar cambios en {typeName}
        </h2>
        <p className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 p-3 text-xs text-warn">
          <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>Este es un portal integrado. Los cambios afectan la definición del catálogo para todos los clientes, no sus valores guardados.</span>
        </p>
        {notice && (
          <p role="status" className="rounded-lg border border-brand/40 bg-brand/10 p-3 text-xs">
            {notice}
          </p>
        )}
        {rows.length === 0 ? (
          <p className="text-xs text-muted">No hay cambios por aplicar.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((row, index) => (
              <li key={`${row.label}-${index}`} className="rounded-md bg-surface p-3 text-xs">
                <p className="label">{row.label}</p>
                <p className="break-words text-muted">
                  <span className="sr-only">Antes: </span>
                  <span className="font-mono line-through">{row.from}</span>
                </p>
                <p className="break-words font-bold text-ink">
                  <span aria-hidden="true">{"→ "}</span>
                  <span className="sr-only">Después: </span>
                  <span className="font-mono">{row.to}</span>
                  {row.masked && <span className="tag ml-2">secreto, modificado</span>}
                </p>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-xs text-bad">
            {error}
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button ref={cancelButton} type="button" className="btn-secondary !min-h-11" disabled={busy} onClick={onCancel}>
            Cancelar
          </button>
          <button type="button" className="btn-primary !min-h-11" disabled={busy || rows.length === 0} onClick={onConfirm}>
            {busy ? "Guardando..." : "Confirmar"}
          </button>
        </div>
      </div>
    </div>
  );
}
