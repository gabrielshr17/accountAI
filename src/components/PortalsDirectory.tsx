"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import { catalogToPortals, type CatalogPortal, type PortalGroup } from "@/lib/portals";
import type { AccessType } from "@/lib/types";

const GROUPS: { key: PortalGroup; title: string }[] = [
  { key: "credenciales", title: "Con credenciales en el expediente" },
  { key: "consulta", title: "Otros portales" },
];

function PortalCard({ portal }: { portal: CatalogPortal }) {
  return (
    <a
      href={portal.url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-20 items-center justify-between gap-3 rounded-[10px] border border-line bg-card p-4 shadow-sm hover:border-brand hover:ring-1 hover:ring-brand"
    >
      <span className="min-w-0">
        <span className="block font-bold">{portal.name}</span>
        <span className="block truncate font-mono text-xs text-info">{portal.host}</span>
      </span>
      <ExternalLink size={18} className="shrink-0 text-brand" />
    </a>
  );
}

export function PortalsDirectory() {
  const [catalog, setCatalog] = useState<AccessType[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    ApiClient.listAccessTypes()
      .then((result) => {
        if (!cancelled) setCatalog(result.accessTypes);
      })
      .catch((error: unknown) => {
        console.error("No se pudo cargar el catálogo de portales", error);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const view = catalogToPortals(catalog);

  return (
    <>
      {failed && (
        <p role="status" className="rounded-lg border border-line bg-panel p-3 text-xs text-muted">
          Catálogo no disponible. Se muestra la lista estática de portales.
        </p>
      )}
      {catalog === null && !failed && (
        <p role="status" className="text-xs text-muted">
          Cargando portales...
        </p>
      )}
      {(catalog !== null || failed) &&
        GROUPS.map((group) => (
          <section key={group.key} className="flex flex-col gap-3" aria-labelledby={`portals-${group.key}`}>
            <h2 id={`portals-${group.key}`} className="text-sm font-bold text-muted">
              {group.title}
            </h2>
            {view.portals.filter((p) => p.group === group.key).length === 0 ? (
              <p className="text-xs text-muted">No hay portales en este grupo.</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {view.portals
                  .filter((p) => p.group === group.key)
                  .map((portal) => (
                    <PortalCard key={portal.id} portal={portal} />
                  ))}
              </div>
            )}
          </section>
        ))}
    </>
  );
}
