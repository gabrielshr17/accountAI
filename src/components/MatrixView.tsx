"use client";

import { useToast } from "./Toast";

export function MatrixView({ matrix }: { matrix: Record<string, string> }) {
  const { copy } = useToast();
  const entries = Object.entries(matrix);
  if (entries.length === 0) return <p className="text-xs text-muted">Sin coordenadas registradas.</p>;
  return (
    <div className="flex flex-wrap justify-between gap-2">
      {entries.map(([coord, value]) => (
        <button
          key={coord}
          type="button"
          onClick={() => void copy(value)}
          className="flex min-h-11 flex-col items-center gap-0.5 rounded bg-surface px-3 py-1.5 lg:min-h-0"
          aria-label={`Copiar ${coord}`}
        >
          <span className="text-[10px] text-brand-light">{coord}</span>
          <span className="text-[13px] font-bold">{value}</span>
        </button>
      ))}
    </div>
  );
}
