"use client";

import Link from "next/link";
import { useState } from "react";
import { ClipboardList } from "lucide-react";
import type { ClientStatus, ClientSummary } from "@/lib/types";
import { cleanRnc } from "@/lib/rnc";
import { CopyButton } from "./CopyButton";
import { CredentialsDialog } from "./CredentialsDialog";

const STATUS_STYLE: Record<ClientStatus, { label: string; cls: string }> = {
  ACTIVO: { label: "ACTIVO", cls: "bg-okbg text-ok" },
  PENDIENTE_DGII: { label: "PENDIENTE DGII", cls: "bg-warn/15 text-warn" },
  INACTIVO: { label: "INACTIVO", cls: "bg-bad/15 text-bad" },
};

export function StatusBadge({ status, large = false }: { status: ClientStatus; large?: boolean }) {
  const s = STATUS_STYLE[status];
  return <span className={`inline-flex items-center rounded font-bold ${large ? "rounded-md px-3 py-1.5 text-xs" : "px-2 py-1 text-[11px]"} ${s.cls}`}>● {s.label}</span>;
}

function initials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase();
}

export function ClientTable({ clients, canViewCredentials = false }: { clients: ClientSummary[]; canViewCredentials?: boolean }) {
  const [dialogFor, setDialogFor] = useState<string | null>(null);
  if (clients.length === 0) return <p className="p-6 text-center text-sm text-muted">No hay expedientes que coincidan.</p>;
  return (
    <>
      <ul className="flex flex-col gap-2">
        {clients.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface px-4 py-3">
            <div className="flex min-w-0 items-center gap-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-card text-xs font-bold text-brand-light">{initials(c.name)}</div>
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="truncate text-[13px] font-bold">{c.name}</div>
                <div className="truncate text-[11px] text-muted">
                  RNC: <span className="folio-number">{c.rnc}</span>
                  {c.company.localAdmin && ` • Adm. Local: ${c.company.localAdmin}`}
                  {c.company.activity && ` • ${c.company.activity}`}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge status={c.status} />
              <CopyButton value={cleanRnc(c.rnc)} label={`Copiar RNC de ${c.name}`} />
              <Link href={`/clients/${c.id}`} className="inline-flex min-h-11 items-center rounded-md bg-brand px-3.5 py-2 text-xs font-bold text-white lg:min-h-0">
                Abrir Expediente →
              </Link>
              {canViewCredentials && (
                <button className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-card px-3 py-2 text-xs lg:min-h-0" onClick={() => setDialogFor(c.id)}>
                  <ClipboardList size={12} /> Credenciales
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {dialogFor && <CredentialsDialog clientId={dialogFor} onClose={() => setDialogFor(null)} />}
    </>
  );
}
