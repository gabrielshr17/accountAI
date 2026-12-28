"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { Download, FileKey, Replace, Trash2, Upload } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import type { CertificateInfo } from "@/lib/types";
import { useToast } from "./Toast";

interface Props {
  clientId?: string;
  certificate: CertificateInfo | null;
  onChange: (certificate: CertificateInfo | null) => void;
  canManage: boolean;
  canDelete: boolean;
}

const ACCEPTED_EXTENSIONS = [".p12", ".pfx"];

function formatSize(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("es-DO");
}

export function CertificateRow({ clientId, certificate, onChange, canManage, canDelete }: Props) {
  const { notify } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  if (!clientId) {
    return (
      <div className="rounded-md bg-surface px-3 py-2.5 text-xs text-muted" data-testid="certificate-row">
        Guarde el cliente para cargar el certificado
      </div>
    );
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !clientId) return;
    if (!ACCEPTED_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      notify("Use un archivo .p12 o .pfx", "error");
      return;
    }
    setBusy(true);
    try {
      const saved = await ApiClient.uploadCertificate(clientId, file);
      onChange(saved);
      notify("Certificado cargado");
    } catch (e) {
      notify(e instanceof Error ? e.message : "No se pudo cargar el certificado", "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<void> {
    if (!clientId || !window.confirm("¿Eliminar el certificado digital de este cliente?")) return;
    setBusy(true);
    try {
      await ApiClient.deleteCertificate(clientId);
      onChange(null);
      notify("Certificado eliminado");
    } catch (e) {
      notify(e instanceof Error ? e.message : "No se pudo eliminar el certificado", "error");
    } finally {
      setBusy(false);
    }
  }

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept=".p12,.pfx,application/x-pkcs12"
      className="hidden"
      onChange={(e) => void handleFile(e)}
      disabled={busy}
      aria-label="Archivo del certificado"
    />
  );
  const buttonClass = "inline-flex min-h-11 items-center gap-1.5 rounded-md bg-card px-3 py-2 text-xs font-bold disabled:opacity-40 lg:min-h-0";

  if (!certificate) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface px-3 py-2.5" data-testid="certificate-row">
        <span className="flex items-center gap-2 text-xs text-muted">
          <FileKey size={16} className="shrink-0" /> {busy ? "Cargando..." : "Sin certificado cargado"}
        </span>
        {canManage && (
          <>
            <button type="button" className={`${buttonClass} text-brand-light`} disabled={busy} onClick={() => inputRef.current?.click()}>
              <Upload size={12} /> Cargar certificado
            </button>
            {fileInput}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-md bg-surface px-3 py-2.5" data-testid="certificate-row">
      <div className="flex min-w-0 items-center gap-2">
        <FileKey size={18} className="shrink-0 text-brand-light" />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-xs font-bold" title={certificate.name}>
            {certificate.name}
          </span>
          <span className="text-[10px] text-muted">
            {formatSize(certificate.size)} • {busy ? "Cargando..." : `cargado el ${formatDate(certificate.uploadedAt)}`}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <a className={`${buttonClass} text-brand-light`} href={`/api/clients/${clientId}/certificate`} download>
          <Download size={12} /> Descargar
        </a>
        {canManage && (
          <>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => inputRef.current?.click()}>
              <Replace size={12} /> Reemplazar
            </button>
            {fileInput}
          </>
        )}
        {canDelete && (
          <button type="button" className={`${buttonClass} text-bad`} disabled={busy} onClick={() => void remove()}>
            <Trash2 size={12} /> Eliminar
          </button>
        )}
      </div>
    </div>
  );
}
