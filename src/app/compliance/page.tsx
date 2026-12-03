"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { ComplianceCellButton } from "@/components/ComplianceCell";
import { ComplianceSendButton } from "@/components/ComplianceSendDialog";
import { useMe } from "@/components/useMe";
import { ApiClient } from "@/lib/apiClient";
import { monthPickerLabel, previousPeriods } from "@/lib/compliance";
import type { ComplianceBoard, ComplianceBoardRow } from "@/lib/types";

const PICKER_MONTHS = 24;

const SUMMARY_CHIPS = [
  { key: "pending", label: "pendientes", className: "bg-warn/10 text-warn" },
  { key: "overdue", label: "vencidas", className: "bg-bad/10 text-bad" },
  { key: "done", label: "completadas", className: "bg-okbg text-ok" },
] as const;

function needsWork(row: ComplianceBoardRow): boolean {
  return Object.values(row.cells).some((cell) => cell.status === "PENDIENTE" || cell.status === "VENCIDO");
}

export default function CompliancePage() {
  const me = useMe();
  const canEdit = Boolean(me?.permissions.editClients);
  const [board, setBoard] = useState<ComplianceBoard | null>(null);
  const [latest, setLatest] = useState<string | null>(null);
  const [period, setPeriod] = useState<string | undefined>(undefined);
  const [onlyPending, setOnlyPending] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const latestRequest = useRef(0);

  const load = useCallback((): Promise<void> => {
    latestRequest.current += 1;
    const requestId = latestRequest.current;
    const isCurrent = (): boolean => requestId === latestRequest.current;
    return ApiClient.getComplianceBoard(period)
      .then((next) => {
        if (!isCurrent()) return;
        setBoard(next);
        setLatest((current) => current ?? next.period);
        setError("");
      })
      .catch((e) => {
        console.error("compliance board failed", e);
        if (isCurrent()) setError("Servicio no disponible. Intente de nuevo.");
      })
      .finally(() => {
        if (isCurrent()) setLoading(false);
      });
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  const options = useMemo(() => (latest ? previousPeriods(latest, PICKER_MONTHS) : []), [latest]);
  const current = board?.period ?? period ?? latest ?? "";
  const index = options.indexOf(current);
  const rows = board ? (onlyPending ? board.rows.filter(needsWork) : board.rows) : [];

  function renderCells(row: ComplianceBoardRow, showLabel: boolean): React.ReactNode[] {
    if (!board) return [];
    return board.obligations.map((obligation) => (
      <ComplianceCellButton
        key={obligation.id}
        clientId={row.clientId}
        clientName={row.name}
        period={board.period}
        today={board.today}
        obligation={obligation}
        cell={row.cells[obligation.id]}
        canEdit={canEdit}
        showLabel={showLabel}
        onSaved={() => void load()}
      />
    ));
  }

  return (
    <>
      <AppHeader />
      <main className="mx-auto flex max-w-[1440px] flex-col gap-4 px-4 py-6 lg:px-8">
        <h1 className="text-lg font-black">Cumplimiento mensual</h1>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="icon-btn bg-surface"
              aria-label="Mes anterior"
              disabled={index < 0 || index >= options.length - 1}
              onClick={() => setPeriod(options[index + 1])}
            >
              <ChevronLeft size={16} />
            </button>
            <select className="field !w-auto min-w-44" aria-label="Mes" value={current} onChange={(e) => setPeriod(e.target.value)}>
              {options.map((p) => (
                <option key={p} value={p}>
                  {monthPickerLabel(p)}
                </option>
              ))}
            </select>
            <button type="button" className="icon-btn bg-surface" aria-label="Mes siguiente" disabled={index <= 0} onClick={() => setPeriod(options[index - 1])}>
              <ChevronRight size={16} />
            </button>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={onlyPending}
            onClick={() => setOnlyPending((value) => !value)}
            className={`flex min-h-11 items-center gap-2 rounded-md px-3 text-xs font-bold ${onlyPending ? "bg-brand text-white" : "bg-surface text-muted"}`}
          >
            Solo pendientes
          </button>
        </div>

        {board && (
          <div className="flex flex-wrap gap-2" aria-label="Resumen del mes">
            {SUMMARY_CHIPS.map((chip) => (
              <span key={chip.key} className={`rounded-md px-2.5 py-1.5 text-xs font-bold ${chip.className}`}>
                {board.summary[chip.key]} {chip.label}
              </span>
            ))}
          </div>
        )}

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-bad/40 bg-bad/10 p-3 text-xs text-bad">
            <span>{error}</span>
            <button type="button" className="btn-secondary" onClick={() => void load()}>
              Reintentar
            </button>
          </div>
        )}
        {loading && !board && <p className="text-xs text-muted">Cargando cumplimiento...</p>}
        {board && board.rows.length === 0 && (
          <p className="text-xs text-muted">
            No hay clientes activos para mostrar.{" "}
            <Link href="/clients/new" className="font-bold text-brand-light">
              Crear cliente
            </Link>
          </p>
        )}
        {board && board.rows.length > 0 && rows.length === 0 && <p className="text-xs text-muted">Todo al día para este mes.</p>}

        {board && rows.length > 0 && (
          <>
            <ul className="flex flex-col gap-3 md:hidden">
              {rows.map((row) => (
                <li key={row.clientId} className="flex flex-col gap-2 rounded-[10px] border border-line bg-card p-4 shadow-sm">
                  <div className="flex flex-col">
                    <Link href={`/clients/${row.clientId}`} className="flex min-h-11 items-center truncate font-bold">
                      {row.name}
                    </Link>
                    <span className="font-mono text-[11px] text-muted">{row.rnc}</span>
                  </div>
                  {renderCells(row, true)}
                  <ComplianceSendButton clientId={row.clientId} clientName={row.name} period={board.period} canLog={canEdit} />
                </li>
              ))}
            </ul>

            <div className="hidden overflow-x-auto rounded-[10px] border border-line bg-card shadow-sm md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-line text-[11px] text-muted">
                    <th scope="col" className="sticky left-0 bg-card px-4 py-3 font-bold">
                      Cliente
                    </th>
                    {board.obligations.map((o) => (
                      <th key={o.id} scope="col" className="px-2 py-3 font-bold">
                        {o.label}
                      </th>
                    ))}
                    <th scope="col" className="px-4 py-3 font-bold">
                      Acciones
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.clientId} className="border-b border-line last:border-b-0">
                      <th scope="row" className="sticky left-0 bg-card px-4 py-2 text-left font-normal">
                        <Link href={`/clients/${row.clientId}`} className="flex min-h-11 max-w-56 items-center truncate font-bold">
                          {row.name}
                        </Link>
                        <span className="font-mono text-[11px] text-muted">{row.rnc}</span>
                      </th>
                      {renderCells(row, false).map((cell, i) => (
                        <td key={board.obligations[i]!.id} className="min-w-36 px-2 py-2">
                          {cell}
                        </td>
                      ))}
                      <td className="px-4 py-2">
                        <ComplianceSendButton clientId={row.clientId} clientName={row.name} period={board.period} canLog={canEdit} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
    </>
  );
}
