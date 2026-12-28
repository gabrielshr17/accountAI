"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Mail, MessageCircle, Send, X } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import { monthLabel } from "@/lib/compliance";
import type { ComplianceMessage } from "@/lib/types";
import { useToast } from "./Toast";
import { useDialogA11y } from "./useDialogA11y";

interface DialogProps {
  clientId: string;
  clientName: string;
  period: string;
  canLog: boolean;
  onClose: () => void;
}

function SendDialog({ clientId, clientName, period, canLog, onClose }: DialogProps) {
  const toast = useToast();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<ComplianceMessage | null>(null);
  const [error, setError] = useState("");

  useDialogA11y(dialogRef, onClose);

  useEffect(() => {
    ApiClient.getComplianceMessage(clientId, period)
      .then(setData)
      .catch((e) => {
        console.error("compliance message failed", e);
        setError(e instanceof Error ? e.message : "Servicio no disponible. Intente de nuevo.");
      });
  }, [clientId, period]);

  function logSend(channel: "whatsapp" | "email"): void {
    if (!canLog) return;
    ApiClient.logComplianceSend(clientId, period, channel).catch((e) => {
      console.error("compliance send log failed", e);
      toast.notify("No se pudo registrar el envío", "error");
    });
  }

  const noContacts = data !== null && data.whatsapp.length === 0 && data.email.length === 0;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="compliance-send-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div className="flex max-h-full w-full max-w-sm flex-col gap-3 overflow-y-auto rounded-[10px] bg-card p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 id="compliance-send-dialog-title" className="section-bar">
              <span className="truncate">Enviar resumen</span>
              <span className="sr-only"> a {clientName}</span>
            </h2>
            <p className="mt-1 truncate text-[11px] text-muted">
              {clientName} · {monthLabel(period)}
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Cerrar" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        {error && (
          <p role="alert" className="text-xs text-bad">
            {error}
          </p>
        )}
        {!data && !error && <p className="text-xs text-muted">Cargando mensaje...</p>}
        {data && (
          <>
            <p className="whitespace-pre-wrap rounded-md border border-line bg-panel p-3 text-xs" data-testid="compliance-message">
              {data.message}
            </p>
            {data.whatsapp.map((link) => (
              <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" onClick={() => logSend("whatsapp")} className="btn-secondary justify-start !text-ok">
                <MessageCircle size={16} /> WhatsApp {link.label}
              </a>
            ))}
            {data.email.map((link) => (
              <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" onClick={() => logSend("email")} className="btn-secondary justify-start !text-info">
                <Mail size={16} /> Correo {link.address}
              </a>
            ))}
            {data.skippedPhones > 0 && <p className="text-[11px] text-muted">{data.skippedPhones} teléfono(s) no válidos omitidos</p>}
            {noContacts && <p className="text-xs text-muted">Este cliente no tiene teléfono ni correo válidos. Puede copiar el mensaje.</p>}
            <button type="button" className="btn-primary" onClick={() => void toast.copy(data.message)}>
              <Copy size={16} /> Copiar mensaje
            </button>
          </>
        )}
      </div>
    </div>
  );
}

interface ButtonProps {
  clientId: string;
  clientName: string;
  period: string;
  canLog: boolean;
}

export function ComplianceSendButton({ clientId, clientName, period, canLog }: ButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn-secondary w-full md:w-auto" aria-label={`Enviar resumen a ${clientName}`} onClick={() => setOpen(true)}>
        <Send size={14} /> Enviar resumen
      </button>
      {open && <SendDialog clientId={clientId} clientName={clientName} period={period} canLog={canLog} onClose={() => setOpen(false)} />}
    </>
  );
}
