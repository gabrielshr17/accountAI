"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { MatrixView } from "@/components/MatrixView";
import { ApiClient } from "@/lib/apiClient";
import type { MatrixEntry } from "@/lib/types";

export default function MatricesPage() {
  const [clients, setClients] = useState<MatrixEntry[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    ApiClient.listMatrices()
      .then(setClients)
      .catch((e) => {
        console.error("matrices load failed", e);
        setError("Servicio no disponible");
      })
      .finally(() => setLoading(false));
  }, []);

  const q = query.trim().toLowerCase();
  const visible = clients.filter((c) => !q || c.name.toLowerCase().includes(q) || c.rnc.includes(q));

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-[1440px] space-y-4 px-4 py-6">
        <h1 className="section-bar !text-lg">Matrices de Seguridad</h1>
        <input className="field sm:max-w-md" placeholder="Filtrar por cliente o RNC" aria-label="Filtrar por cliente o RNC" value={query} onChange={(e) => setQuery(e.target.value)} />
        {error && (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        )}
        {loading && (
          <p role="status" className="text-sm text-muted">
            Cargando matrices...
          </p>
        )}
        {!loading && !error && visible.length === 0 && (
          <p className="text-sm text-muted">No hay matrices que coincidan con el filtro.</p>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          {visible.map((c) => (
            <div key={c.id} className="space-y-3 rounded-[10px] border border-line bg-card p-4 shadow-sm">
              <Link href={`/clients/${c.id}`} className="block font-bold hover:text-brand">
                {c.name} <span className="font-mono text-xs text-muted">{c.rnc}</span>
              </Link>
              <MatrixView matrix={c.matrix} />
            </div>
          ))}
        </div>
      </main>
    </>
  );
}
