"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import { MAX_LABEL_LENGTH } from "@/lib/attachmentLabel";
import type { Attachment } from "@/lib/types";

interface Props {
  clientId: string;
  attachment: Attachment;
  fallbackTitle: string;
  canRename: boolean;
  onRenamed: (attachment: Attachment) => void;
}

export function AttachmentTitle({ clientId, attachment, fallbackTitle, canRename, onRenamed }: Props) {
  const title = attachment.label ?? fallbackTitle;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      pencil.current?.focus();
    }
  }, [editing]);

  function start(): void {
    setValue(title);
    setError("");
    setEditing(true);
  }

  function cancel(): void {
    returnFocus.current = true;
    setError("");
    setEditing(false);
  }

  async function save(): Promise<void> {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const updated = await ApiClient.renameFile(clientId, attachment.id, value);
      onRenamed(updated);
      returnFocus.current = true;
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo renombrar");
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <div className="flex min-w-0 items-center gap-1">
        <h3 className="truncate text-[13px] font-bold">{title}</h3>
        {canRename && (
          <button ref={pencil} type="button" className="icon-btn shrink-0" aria-label={`Renombrar ${title}`} onClick={start}>
            <Pencil size={12} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-center gap-1">
        <input
          ref={input}
          className="field min-w-0 flex-1 !py-1.5"
          value={value}
          maxLength={MAX_LABEL_LENGTH}
          aria-label="Nombre del documento"
          disabled={saving}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void save();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              cancel();
            }
          }}
        />
        <button type="button" className="icon-btn shrink-0" aria-label="Guardar nombre" disabled={saving} onClick={() => void save()}>
          <Check size={14} />
        </button>
        <button type="button" className="icon-btn shrink-0" aria-label="Cancelar" disabled={saving} onClick={cancel}>
          <X size={14} />
        </button>
      </div>
      {error && (
        <span role="alert" className="text-[11px] text-bad">
          {error}
        </span>
      )}
    </div>
  );
}
