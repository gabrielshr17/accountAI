"use client";

import { useState } from "react";
import { FileText } from "lucide-react";
import { latestCardImage } from "@/lib/cardImage";
import type { Attachment } from "@/lib/types";
import { attachmentUrl, FilePreview } from "./FilePreview";

interface Props {
  clientId?: string;
  attachments: Attachment[];
  onOpenImages: () => void;
}

const CARD_ALT = "Tarjeta de coordenadas DGII";

export function CardImage({ clientId, attachments, onOpenImages }: Props) {
  const [open, setOpen] = useState(false);
  const cards = attachments.filter((a) => a.kind === "tarjeta");
  const latest = latestCardImage(attachments);
  const pdf = cards.filter((a) => a.mime === "application/pdf").at(-1);
  const shown = latest ?? pdf;

  if (!clientId) return <p className="text-xs text-muted">Guarde el cliente y suba la tarjeta para verla aquí.</p>;

  if (!shown) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-md bg-surface px-3 py-3">
        <p className="text-xs text-muted">No hay imagen de la tarjeta. Cárguela en la pestaña Imágenes y anexos con el tipo Tarjeta de coordenadas DGII.</p>
        <button type="button" className="btn-secondary min-h-11 lg:min-h-0" onClick={onOpenImages}>
          Ir a Imágenes y anexos
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className="overflow-hidden rounded-lg bg-surface text-left focus-visible:outline-2 focus-visible:outline-brand"
        aria-label={latest ? "Ampliar tarjeta" : "Ver tarjeta (PDF)"}
        onClick={() => setOpen(true)}
      >
        {latest ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={attachmentUrl(latest)} alt={CARD_ALT} className="max-h-40 w-full lg:max-h-[220px] object-contain" />
        ) : (
          <span className="flex min-h-11 items-center gap-2 px-3 py-3 text-xs font-bold text-brand-light">
            <FileText size={16} /> Ver tarjeta (PDF)
          </span>
        )}
      </button>
      {cards.length > 1 && (
        <button type="button" className="inline-flex min-h-11 items-center self-start text-xs font-bold text-brand-light underline" onClick={onOpenImages}>
          {cards.length} tarjetas anexas
        </button>
      )}
      {open && <FilePreview attachment={shown} alt={CARD_ALT} onClose={() => setOpen(false)} />}
    </div>
  );
}
