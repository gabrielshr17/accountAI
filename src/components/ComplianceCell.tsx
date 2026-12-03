"use client";

import { useState } from "react";
import { Check, Clock, Minus, TriangleAlert, type LucideIcon } from "lucide-react";
import { formatDayMonth } from "@/lib/compliance";
import type { ComplianceCell, ComplianceDisplayStatus, ObligationId } from "@/lib/types";
import { ComplianceCellDialog } from "./ComplianceCellDialog";

interface StateStyle {
  icon: LucideIcon;
  word: string;
  className: string;
}

const STATE_STYLES: Record<ComplianceDisplayStatus, StateStyle> = {
  ENVIADO: { icon: Check, word: "Enviado", className: "border-ok/30 bg-okbg text-ok" },
  PENDIENTE: { icon: Clock, word: "Pendiente", className: "border-warn/30 bg-warn/10 text-warn" },
  VENCIDO: { icon: TriangleAlert, word: "Vencido", className: "border-bad/30 bg-bad/10 text-bad" },
  NO_APLICA: { icon: Minus, word: "No aplica", className: "border-line bg-surface text-muted" },
};

export function cellDetail(cell: ComplianceCell): string {
  if (cell.status === "ENVIADO") return cell.sentAt ? formatDayMonth(cell.sentAt) : "";
  if (cell.status === "PENDIENTE") return `vence ${formatDayMonth(cell.dueDate)}`;
  if (cell.status === "VENCIDO") return `venció ${formatDayMonth(cell.dueDate)}`;
  return "";
}

export function cellAriaLabel(label: string, clientName: string, cell: ComplianceCell): string {
  const word = STATE_STYLES[cell.status].word.toLowerCase();
  const detail = cellDetail(cell);
  return [label, clientName, word, detail].filter(Boolean).join(", ");
}

interface Props {
  clientId: string;
  clientName: string;
  period: string;
  today: string;
  obligation: { id: ObligationId; label: string };
  cell: ComplianceCell;
  canEdit: boolean;
  showLabel?: boolean;
  onSaved: () => void;
}

export function ComplianceCellButton({ clientId, clientName, period, today, obligation, cell, canEdit, showLabel = true, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const style = STATE_STYLES[cell.status];
  const Icon = style.icon;
  const detail = cellDetail(cell);

  return (
    <>
      <button
        type="button"
        aria-label={cellAriaLabel(obligation.label, clientName, cell)}
        onClick={() => setOpen(true)}
        className={`flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors hover:brightness-95 ${style.className}`}
      >
        <Icon size={16} className="shrink-0" aria-hidden="true" />
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="font-bold">{showLabel ? `${obligation.label} · ${style.word}` : style.word}</span>
          {detail && <span className="text-[11px] opacity-90">{detail}</span>}
        </span>
      </button>
      {open && (
        <ComplianceCellDialog
          clientId={clientId}
          clientName={clientName}
          period={period}
          today={today}
          obligation={obligation}
          cell={cell}
          canEdit={canEdit}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onSaved();
          }}
        />
      )}
    </>
  );
}
