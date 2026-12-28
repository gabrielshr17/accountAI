"use client";

import { useEffect, useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { ClientTable } from "@/components/ClientTable";
import { useMe } from "@/components/useMe";
import { ApiClient } from "@/lib/apiClient";
import type { ClientSummary } from "@/lib/types";

export default function DirectoryPage() {
  const [clients, setClients] = useState<ClientSummary[]>([]);
  const [admin, setAdmin] = useState("");
  const [status, setStatus] = useState("");
  const me = useMe();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    ApiClient.listClients()
      .then(setClients)
      .catch((e) => {
        console.error("directory load failed", e);
        setError("Servicio no disponible");
      })
      .finally(() => setLoading(false));
  }, []);

  const admins = Array.from(new Set(clients.map((c) => c.company.localAdmin).filter(Boolean)));
  const visible = clients.filter((c) => (!admin || c.company.localAdmin === admin) && (!status || c.status === status));

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-[1440px] space-y-4 px-4 py-6">
        <h1 className="section-bar !text-lg">Directorio de Clientes</h1>
        {error && (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <select className="field sm:w-64" value={admin} onChange={(e) => setAdmin(e.target.value)} aria-label="Administración local">
            <option value="">Todas las administraciones</option>
            {admins.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
          <select className="field sm:w-64" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Estado">
            <option value="">Todos los estados</option>
            <option value="ACTIVO">Activo</option>
            <option value="PENDIENTE_DGII">Pendiente DGII</option>
            <option value="INACTIVO">Inactivo</option>
          </select>
        </div>
        <div className="rounded-2xl border border-line bg-card p-4 shadow-sm">
          {loading ? (
            <p role="status" className="p-6 text-center text-sm text-muted">
              Cargando expedientes...
            </p>
          ) : (
            <ClientTable clients={visible} canViewCredentials={Boolean(me?.permissions.viewCredentials)} />
          )}
        </div>
      </main>
    </>
  );
}
