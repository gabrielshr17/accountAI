"use client";

import { useEffect } from "react";
import { ExternalLink, X } from "lucide-react";
import type { Attachment } from "@/lib/types";

interface Props {
  attachment: Attachment;
  alt?: string;
  onClose: () => void;
}

export function attachmentUrl(attachment: Attachment): string {
  return `/api/files/${attachment.storedName}`;
}

export function FilePreview({ attachment, alt, onClose }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div role="dialog" aria-modal="true" aria-label={alt ?? attachment.name} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <button className="icon-btn absolute right-4 top-4 text-white" aria-label="Cerrar" onClick={onClose}>
        <X size={24} />
      </button>
      {attachment.mime === "application/pdf" ? (
        <div className="flex h-full w-full max-w-4xl flex-col gap-2 pt-12" onClick={(e) => e.stopPropagation()}>
          <iframe src={attachmentUrl(attachment)} title={alt ?? attachment.name} className="min-h-0 w-full flex-1 rounded-lg bg-white" />
          <a
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-5 py-2.5 text-[13px] font-semibold text-white hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            href={attachmentUrl(attachment)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink size={16} aria-hidden="true" /> Abrir en pestaña nueva
          </a>
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={attachmentUrl(attachment)} alt={alt ?? attachment.name} className="max-h-[90vh] max-w-full rounded-lg" onClick={(e) => e.stopPropagation()} />
      )}
    </div>
  );
}
