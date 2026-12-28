"use client";

import { useEffect, useRef, useState, type Dispatch, type DragEvent, type SetStateAction } from "react";
import { BarChart3, Building2, CreditCard, Download, File, FileText, Search, Trash2, UploadCloud, ScrollText } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import { MAX_LABEL_LENGTH } from "@/lib/attachmentLabel";
import { KIND_LABELS, KIND_META, type Attachment, type AttachmentKind } from "@/lib/types";
import { AttachmentTitle } from "../AttachmentTitle";
import { FilePreview } from "../FilePreview";
import { useToast } from "../Toast";

interface Props {
  clientId: string;
  attachments: Attachment[];
  setAttachments: Dispatch<SetStateAction<Attachment[]>>;
  canManage: boolean;
  canDelete: boolean;
  canViewCredentials: boolean;
}

const KIND_ICON: Record<AttachmentKind, typeof File> = {
  contrato: ScrollText,
  fachada: Building2,
  propuesta: BarChart3,
  tarjeta: CreditCard,
  anexo: FileText,
  otro: FileText,
};

const KIND_TILE: Record<AttachmentKind, string> = {
  contrato: "CONTRATO LEGAL",
  fachada: "ESTABLECIMIENTO",
  propuesta: "PROPUESTA APROBADA",
  tarjeta: "TARJETA MATRIZ",
  anexo: "ANEXO",
  otro: "DOCUMENTO",
};

export function AttachmentsTab({ clientId, attachments, setAttachments, canManage, canDelete, canViewCredentials }: Props) {
  const { notify } = useToast();
  const [kind, setKind] = useState<AttachmentKind>("anexo");
  const [preview, setPreview] = useState<Attachment | null>(null);
  const [dragging, setDragging] = useState(false);
  const [label, setLabel] = useState("");
  const [labelError, setLabelError] = useState("");
  const labelInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (kind === "otro") labelInput.current?.focus();
  }, [kind]);

  async function upload(files: FileList | File[]): Promise<void> {
    const custom = kind === "otro";
    const typedName = label.trim();
    if (custom && typedName === "") {
      setLabelError("Escriba el nombre del documento");
      labelInput.current?.focus();
      return;
    }
    setLabelError("");
    let selected = Array.from(files);
    if (custom && selected.length > 1) {
      notify("Solo se carga un archivo a la vez con nombre personalizado", "error");
      selected = selected.slice(0, 1);
    }
    for (const file of selected) {
      try {
        const created = await ApiClient.uploadFile(clientId, file, kind, custom ? typedName : undefined);
        setAttachments((list) => [...list, created]);
        if (custom) setLabel("");
        notify(`${file.name} cargado`);
      } catch (e) {
        notify(e instanceof Error ? e.message : "Error al cargar", "error");
      }
    }
  }

  async function remove(a: Attachment): Promise<void> {
    try {
      await ApiClient.deleteFile(clientId, a.id);
      setAttachments((list) => list.filter((x) => x.id !== a.id));
    } catch (e) {
      notify(e instanceof Error ? e.message : "Error al eliminar", "error");
    }
  }

  function drop(event: DragEvent): void {
    event.preventDefault();
    setDragging(false);
    if (!canManage) return;
    void upload(event.dataTransfer.files);
  }

  const url = (a: Attachment) => `/api/files/${a.storedName}`;

  return (
    <div className="flex flex-col gap-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
        className={`flex flex-wrap items-center justify-between gap-4 rounded-[10px] px-6 py-5 ${dragging ? "bg-brand/10 outline-2 outline-dashed outline-brand" : "border border-line bg-card shadow-sm"}`}
      >
        <div className="flex min-w-0 items-center gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-surface">
            <UploadCloud size={24} />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-sm font-bold">Arrastra y suelta imágenes o documentos anexos aquí</p>
            <p className="text-xs text-muted">Fotos del contrato firmado, fotos del local/establecimiento, propuesta, fotos de tarjeta de código (PNG, JPG, PDF hasta 25MB)</p>
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-3">
          <select className="field !w-auto" value={kind} onChange={(e) => setKind(e.target.value as AttachmentKind)} aria-label="Tipo de documento">
            {Object.entries(KIND_LABELS)
              .filter(([k]) => k !== "tarjeta" || canViewCredentials)
              .map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
          </select>
          {kind === "otro" && (
            <div className="flex flex-col gap-1">
              <input
                ref={labelInput}
                className="field !w-56"
                value={label}
                maxLength={MAX_LABEL_LENGTH}
                aria-required="true"
                aria-label="Nombre del documento"
                placeholder="Nombre del documento"
                onChange={(e) => {
                  setLabel(e.target.value);
                  setLabelError("");
                }}
              />
              {labelError && (
                <span role="alert" className="text-[11px] text-bad">
                  {labelError}
                </span>
              )}
            </div>
          )}
          {canManage && (
            <label className="inline-flex min-h-11 cursor-pointer items-center rounded-md bg-surface px-[18px] py-2.5 text-xs font-bold text-brand-light lg:min-h-0">
              + Cargar Nueva Imagen
              <input
                type="file"
                multiple={kind !== "otro"}
                accept="image/jpeg,image/png,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (picked.length > 0) void upload(picked);
                }}
              />
            </label>
          )}
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {attachments.map((a) => {
          const Icon = KIND_ICON[a.kind];
          const meta = KIND_META[a.kind];
          const isImage = a.storedName && a.mime.startsWith("image/");
          return (
            <article key={a.id} className="relative flex flex-col gap-3 rounded-[10px] border border-line bg-card p-4 shadow-sm">
              <div className="flex h-[140px] flex-col items-center justify-center gap-2 overflow-hidden rounded-lg bg-surface">
                {isImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={url(a)} alt={a.label ?? a.name} className="h-full w-full object-cover" />
                ) : (
                  <>
                    <Icon size={36} />
                    <span className="text-[11px] font-bold text-brand-light">{KIND_TILE[a.kind]}</span>
                  </>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <AttachmentTitle
                    clientId={clientId}
                    attachment={a}
                    fallbackTitle={meta.title}
                    canRename={canManage}
                    onRenamed={(updated) => setAttachments((list) => list.map((x) => (x.id === updated.id ? updated : x)))}
                  />
                  <span className="shrink-0 rounded bg-okbg px-1.5 py-0.5 text-[10px] font-bold text-ok">✓ {meta.badge}</span>
                </div>
                <p className="truncate text-[11px] text-muted">{a.label ? a.name : a.description || a.name}</p>
              </div>
              <div className="flex gap-2.5">
                <button
                  className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md bg-surface py-2 text-[11px] font-bold disabled:opacity-40 lg:min-h-0"
                  disabled={!a.storedName}
                  onClick={() => setPreview(a)}
                >
                  <Search size={12} /> Ver Grande
                </button>
                {a.storedName ? (
                  <a
                    className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md bg-surface py-2 text-[11px] font-bold text-brand-light lg:min-h-0"
                    href={`${url(a)}?download=${encodeURIComponent(a.name)}`}
                  >
                    <Download size={12} /> Descargar
                  </a>
                ) : (
                  <span className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md bg-surface py-2 text-[11px] font-bold text-brand-light opacity-40 lg:min-h-0">
                    <Download size={12} /> Descargar
                  </span>
                )}
              </div>
              {canDelete && (
                <button className="icon-btn absolute right-2 top-2 rounded-md bg-canvas/70 text-bad" onClick={() => void remove(a)} aria-label={`Eliminar ${a.label ?? a.name}`}>
                  <Trash2 size={12} />
                </button>
              )}
            </article>
          );
        })}
        {attachments.length === 0 && <p className="text-xs text-muted">Aún no hay archivos adjuntos.</p>}
      </div>

      {preview && <FilePreview attachment={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
