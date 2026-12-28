"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import type { ClientView } from "@/lib/types";
import { getPortal } from "@/lib/portals";
import { SecretField } from "./SecretField";
import { useDialogA11y } from "./useDialogA11y";

export function CredentialsDialog({ clientId, onClose }: { clientId: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [client, setClient] = useState<ClientView | null>(null);
  const [error, setError] = useState("");

  useDialogA11y(dialogRef, onClose);

  useEffect(() => {
    ApiClient.getClient(clientId)
      .then(setClient)
      .catch((e) => {
        console.error("credentials load failed", e);
        setError(e instanceof Error ? e.message : "Servicio no disponible");
      });
  }, [clientId]);

  const c = client?.credentials;
  const noop = () => undefined;

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="credentials-dialog-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[10px] border border-line bg-card p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="section-bar">
            <span id="credentials-dialog-title">Credenciales</span> — {client?.name ?? "..."}
          </h2>
          <button className="icon-btn" aria-label="Cerrar" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        {error && (
          <p role="alert" className="text-xs text-bad">
            {error}
          </p>
        )}
        {c && (
          <div className="grid gap-3 sm:grid-cols-2">
            <SecretField label="DGII Clave" secret value={c.dgii.password} onChange={noop} href={getPortal("dgii").url} />
            <SecretField label="DGII Correo" value={c.dgii.email} onChange={noop} />
            <SecretField label="TSS Clave" secret value={c.tss.password} onChange={noop} href={getPortal("tss").url} />
            <SecretField label="TSS Cédula" value={c.tss.cedula} onChange={noop} />
            <SecretField label="SISALRIL Usuario" value={c.sisalril.user} onChange={noop} href={getPortal("sisalril").url} />
            <SecretField label="SISALRIL Contraseña" secret value={c.sisalril.password} onChange={noop} />
            <SecretField label="SIRLA Clave" secret value={c.sirla.password} onChange={noop} href={getPortal("sirla").url} />
            <SecretField label="IDOPPRIL Usuario" value={c.idoppril.user} onChange={noop} href={getPortal("idoppril").url} />
            <SecretField label="IDOPPRIL Contraseña" secret value={c.idoppril.password} onChange={noop} />
            <SecretField label="MIPyME Usuario" value={c.mipyme.user} onChange={noop} href={getPortal("mipyme").url} />
            <SecretField label="MIPyME Contraseña" secret value={c.mipyme.password} onChange={noop} />
            <SecretField label="ERP Usuario" value={c.erp.user} onChange={noop} />
            <SecretField label="ERP Contraseña" secret value={c.erp.password} onChange={noop} />
            <SecretField label="Libro de Ventas Usuario" value={c.libro.user} onChange={noop} />
            <SecretField label="Libro de Ventas Contraseña" secret value={c.libro.password} onChange={noop} />
            {client?.certificateFile ? (
              <SecretField label="Certificado Digital (archivo)" value={client.certificateFile.name} onChange={noop} />
            ) : (
              <div>
                <span className="label">Certificado Digital (archivo)</span>
                <div className="field flex items-center font-normal text-muted">Sin archivo</div>
              </div>
            )}
            <SecretField label="Clave del Certificado Digital" secret value={c.certificado.password} onChange={noop} />
            <SecretField label="Clave Facturador Electrónico Gratuito" secret value={c.facturador.password} onChange={noop} href={getPortal("facturador").url} />
            <SecretField label="Tarjeta DGII Usuario" value={c.card.user} onChange={noop} />
            <SecretField label="Tarjeta DGII Contraseña" secret value={c.card.password} onChange={noop} />
          </div>
        )}
        {!c && !error && <p className="text-xs text-muted">Cargando...</p>}
      </div>
    </div>
  );
}
