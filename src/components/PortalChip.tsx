import { ExternalLink } from "lucide-react";
import type { Portal } from "@/lib/portals";

export type PortalChipTarget = Pick<Portal, "url" | "host" | "shortName">;

export function PortalChip({ portal }: { portal: PortalChipTarget }) {
  return (
    <a
      className="tag inline-flex min-h-11 items-center gap-1 hover:text-brand-deep focus-visible:outline-2 focus-visible:outline-brand lg:min-h-0"
      href={portal.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Abrir ${portal.shortName} (${portal.host})`}
    >
      {portal.host}
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}
