"use client";

import { useState } from "react";
import { FileText, TriangleAlert } from "lucide-react";
import { ApiClient, ApiError } from "@/lib/apiClient";

interface Props {
  clientId?: string;
  canViewCredentials: boolean;
  hasUnsavedChanges: () => boolean;
}

const NETWORK_ERROR = "No se pudo generar el PDF. Revise su conexión e intente de nuevo.";

function describeError(error: unknown): string {
  if (error instanceof ApiError) return `No se pudo generar el PDF: ${error.message}`;
  return NETWORK_ERROR;
}

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function PdfExport({ clientId, canViewCredentials, hasUnsavedChanges }: Props) {
  const [includeAccess, setIncludeAccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function download(): Promise<void> {
    if (!clientId || busy) return;
    setBusy(true);
    setError("");
    try {
      const { blob, fileName } = await ApiClient.downloadClientPdf(clientId, canViewCredentials && includeAccess);
      saveBlob(blob, fileName);
    } catch (e) {
      console.error("client pdf export failed", e);
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" className="btn-secondary w-full sm:w-fit" disabled={!clientId || busy} onClick={() => void download()}>
        <FileText size={12} aria-hidden="true" /> {busy ? "Preparando..." : "Exportar PDF Ficha"}
      </button>
      {!clientId && <p className="text-[11px] text-muted">Guarde el cliente para exportar la ficha</p>}
      {clientId && hasUnsavedChanges() && (
        <p role="status" className="text-[11px] text-muted">
          El PDF refleja los datos guardados
        </p>
      )}
      {clientId && canViewCredentials && (
        <>
          <label className="flex min-h-11 w-full cursor-pointer items-center gap-2 text-xs font-bold lg:min-h-0">
            <input type="checkbox" className="h-4 w-4 accent-brand" checked={includeAccess} onChange={(e) => setIncludeAccess(e.target.checked)} />
            Incluir accesos
          </label>
          {includeAccess && (
            <p data-testid="pdf-access-warning" className="flex items-start gap-1 text-[11px] font-bold text-warn">
              <TriangleAlert size={12} className="mt-px shrink-0" aria-hidden="true" />
              <span>El archivo contendrá claves en texto plano. No lo reenvíe ni lo deje en descargas compartidas.</span>
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-[11px] text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
