"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiClient } from "@/lib/apiClient";
import { monthLabel } from "@/lib/compliance";
import { OBLIGATIONS } from "@/lib/complianceConfig";
import type { ClientComplianceHistory } from "@/lib/types";
import { ComplianceCellButton } from "../ComplianceCell";
import { ComplianceSendButton } from "../ComplianceSendDialog";

interface Props {
  clientId?: string;
  clientName: string;
  canEdit: boolean;
}

function History({ clientId, clientName, canEdit }: Props & { clientId: string }) {
  const [history, setHistory] = useState<ClientComplianceHistory | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(
    (): Promise<void> =>
      ApiClient.getClientCompliance(clientId)
        .then((next) => {
          setHistory(next);
          setError("");
        })
        .catch((e) => {
          console.error("client compliance failed", e);
          setError("Servicio no disponible. Intente de nuevo.");
        }),
    [clientId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-bad/40 bg-bad/10 p-3 text-xs text-bad">
        <span>{error}</span>
        <button type="button" className="btn-secondary" onClick={() => void load()}>
          Reintentar
        </button>
      </div>
    );
  }
  if (!history) return <p role="status" className="text-xs text-muted">Cargando cumplimiento...</p>;

  return (
    <ul className="flex flex-col gap-3">
      {history.periods.map(({ period, cells }) => (
        <li
          key={period}
          data-testid="compliance-period"
          className="flex flex-col gap-2 rounded-[10px] border border-line bg-card p-4 shadow-sm md:grid md:grid-cols-[170px_repeat(3,minmax(0,1fr))_auto] md:items-center md:gap-3"
        >
          <h3 className="text-sm font-bold">{monthLabel(period)}</h3>
          {OBLIGATIONS.map((obligation) => (
            <ComplianceCellButton
              key={obligation.id}
              clientId={clientId}
              clientName={clientName}
              period={period}
              today={history.today}
              obligation={obligation}
              cell={cells[obligation.id]}
              canEdit={canEdit}
              onSaved={() => void load()}
            />
          ))}
          <ComplianceSendButton clientId={clientId} clientName={clientName} period={period} canLog={canEdit} />
        </li>
      ))}
    </ul>
  );
}

export function ComplianceTab({ clientId, clientName, canEdit }: Props) {
  if (!clientId) return <p className="text-muted">Guarde el cliente para ver el cumplimiento.</p>;
  return <History clientId={clientId} clientName={clientName} canEdit={canEdit} />;
}
