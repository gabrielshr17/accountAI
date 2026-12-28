"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Copy, TriangleAlert } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import { CARD_CODE_COUNT, STANDARD_CODE_LENGTH, validateCard, type CardDraft, type CardFlag } from "@/lib/cardCodes";
import type { CodeFlag, ExtractedCard, SerialFlag } from "@/lib/cardExtraction";
import { latestCardImage } from "@/lib/cardImage";
import { parseCardPaste } from "@/lib/cardPaste";
import type { Attachment } from "@/lib/types";
import { CardImage } from "./CardImage";
import { useToast } from "./Toast";

interface Props {
  clientId?: string;
  attachments: Attachment[];
  card: CardDraft & { sourceAttachmentId: string | null };
  canEdit: boolean;
  onOpenImages: () => void;
  onSaved: (card: CardDraft) => void;
}

interface Conflict {
  codes: Record<string, string>;
  serial: string | null;
  flags: Record<string, CodeFlag[]>;
  serialFlags: SerialFlag[];
}

interface ReviewRow {
  index: string;
  flag: CardFlag | undefined;
  texts: string[];
}

const INDEXES = Array.from({ length: CARD_CODE_COUNT }, (_, i) => String(i + 1));

const MAX_CODE_INPUT = 8;

const FLAG_TEXT: Record<CodeFlag, string> = {
  unreadable: "ilegible",
  length: "longitud distinta de 5",
  missing: "falta",
  duplicate: "repetido",
};

const READ_FAILED = "No se pudo leer la tarjeta automáticamente. Puede escribir o pegar los códigos.";

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

function sameCard(a: CardDraft, b: CardDraft): boolean {
  return a.serial === b.serial && INDEXES.every((i) => (a.codes[i] ?? "") === (b.codes[i] ?? ""));
}

function acknowledgedFor(codes: Record<string, string>): Record<string, boolean> {
  const keep: Record<string, boolean> = {};
  for (const i of INDEXES) if (codes[i] !== undefined && codes[i]!.length !== STANDARD_CODE_LENGTH) keep[i] = true;
  return keep;
}

function reviewTexts(flag: CardFlag | undefined, readFlags: CodeFlag[]): string[] {
  const texts: string[] = [];
  if (flag === "length") texts.push("no tiene 5 dígitos");
  if (flag === "invalid") texts.push("solo dígitos, de 3 a 8");
  if (flag === "duplicate") texts.push("se repite en otro código");
  for (const f of readFlags) if (!(f === "length" && flag === "length")) texts.push(FLAG_TEXT[f]);
  return [...new Set(texts)];
}

export function CardCodesPanel({ clientId, attachments, card, canEdit, onOpenImages, onSaved }: Props) {
  const { copy, notify } = useToast();
  const saved: CardDraft = { serial: card.serial, codes: card.codes };
  const hasSaved = card.serial !== "" || Object.keys(card.codes).length > 0;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<CardDraft>(saved);
  const [acknowledged, setAcknowledged] = useState<Record<string, boolean>>({});
  const [pasteText, setPasteText] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [available, setAvailable] = useState(false);
  const [reading, setReading] = useState(false);
  const [readMessage, setReadMessage] = useState("");
  const [codeFlags, setCodeFlags] = useState<Record<string, CodeFlag[]>>({});
  const [serialFlags, setSerialFlags] = useState<SerialFlag[]>([]);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [confirmingReread, setConfirmingReread] = useState(false);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const pendingFocus = useRef<number | null>(null);
  const latest = useRef({ draft, editing });

  useEffect(() => {
    latest.current = { draft, editing };
  });

  useEffect(() => {
    if (pendingFocus.current !== null) {
      inputs.current[pendingFocus.current]?.focus();
      pendingFocus.current = null;
    }
  });

  useEffect(() => {
    if (!clientId || !canEdit) return;
    let cancelled = false;
    ApiClient.getCardExtractionAvailability(clientId)
      .then((result) => {
        if (!cancelled) setAvailable(result.extractionAvailable);
      })
      .catch((error: unknown) => {
        console.error("card availability failed", error);
        if (!cancelled) setAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, canEdit]);

  const validation = validateCard(draft);
  const lengthFlagged = INDEXES.filter((i) => validation.flags[i] === "length");
  const unacknowledged = lengthFlagged.filter((i) => !acknowledged[i]);
  const canSave = validation.valid && unacknowledged.length === 0 && !saving;
  const dirty = !sameCard(draft, saved);
  const reviewRows: ReviewRow[] = INDEXES.map((index) => ({
    index,
    flag: validation.flags[index],
    texts: reviewTexts(validation.flags[index], codeFlags[index] ?? []),
  })).filter((row) => row.texts.length > 0);
  const photo = latestCardImage(attachments);
  const photoChanged = !editing && hasSaved && card.sourceAttachmentId !== null && card.sourceAttachmentId !== photo?.id;
  const canRead = available && canEdit && Boolean(clientId) && photo !== undefined && !hasSaved;
  const canReread = available && canEdit && Boolean(clientId) && photo !== undefined && hasSaved;

  function clearReading(): void {
    setCodeFlags({});
    setSerialFlags([]);
    setConflict(null);
    setReadMessage("");
    setConfirmingReread(false);
  }

  function startEditing(): void {
    setDraft({ serial: saved.serial, codes: { ...saved.codes } });
    setAcknowledged(acknowledgedFor(saved.codes));
    setPasteText("");
    setAnnouncement("");
    setError("");
    clearReading();
    setEditing(true);
  }

  function cancel(): void {
    setEditing(false);
    setError("");
    setAnnouncement("");
    clearReading();
  }

  function dropFlag(index: string): void {
    setCodeFlags((flags) => {
      const next = { ...flags };
      delete next[index];
      return next;
    });
  }

  function setCode(index: string, value: string): void {
    setDraft((d) => ({ ...d, codes: { ...d.codes, [index]: value } }));
    setAcknowledged((a) => ({ ...a, [index]: false }));
    dropFlag(index);
  }

  function merge(text: string): void {
    const parsed = parseCardPaste(text);
    if (parsed.recognized === 0 && parsed.serial === null) {
      setAnnouncement("No se reconoció ningún código en el texto pegado");
      return;
    }
    let replaced = 0;
    for (const [index, code] of Object.entries(parsed.codes)) if ((draft.codes[index] ?? "") !== "" && draft.codes[index] !== code) replaced += 1;
    setDraft((d) => ({ serial: parsed.serial ?? d.serial, codes: { ...d.codes, ...parsed.codes } }));
    setAcknowledged((a) => {
      const next = { ...a };
      for (const index of Object.keys(parsed.codes)) next[index] = false;
      return next;
    });
    for (const index of Object.keys(parsed.codes)) dropFlag(index);
    setAnnouncement(`Se completaron ${parsed.recognized} códigos, ${replaced} reemplazados; revise cada código contra la foto`);
  }

  function mergeExtracted(extracted: ExtractedCard, base: CardDraft): void {
    const fill: Record<string, string> = {};
    const differ: Record<string, string> = {};
    for (const [index, value] of Object.entries(extracted.codes)) {
      const current = base.codes[index] ?? "";
      if (current === "") fill[index] = value;
      else if (current !== value) differ[index] = value;
    }
    const serialFill = extracted.serial !== null && base.serial === "" ? extracted.serial : null;
    const serialDiffer = extracted.serial !== null && base.serial !== "" && base.serial !== extracted.serial ? extracted.serial : null;
    setDraft((d) => ({ serial: serialFill ?? d.serial, codes: { ...d.codes, ...fill } }));
    setCodeFlags((flags) => {
      const next = { ...flags };
      for (const index of Object.keys(fill)) {
        const found = extracted.flags[index];
        if (found) next[index] = found;
        else delete next[index];
      }
      for (const index of INDEXES) if ((base.codes[index] ?? "") === "" && extracted.flags[index]?.includes("missing")) next[index] = extracted.flags[index]!;
      return next;
    });
    if (serialFill !== null) setSerialFlags(extracted.serialFlags);
    setConflict(
      Object.keys(differ).length > 0 || serialDiffer !== null ? { codes: differ, serial: serialDiffer, flags: extracted.flags, serialFlags: extracted.serialFlags } : null,
    );
  }

  function replaceWithReading(): void {
    if (!conflict) return;
    setDraft((d) => ({ serial: conflict.serial ?? d.serial, codes: { ...d.codes, ...conflict.codes } }));
    setAcknowledged((a) => {
      const next = { ...a };
      for (const index of Object.keys(conflict.codes)) next[index] = false;
      return next;
    });
    setCodeFlags((flags) => {
      const next = { ...flags };
      for (const index of Object.keys(conflict.codes)) {
        const found = conflict.flags[index];
        if (found) next[index] = found;
        else delete next[index];
      }
      return next;
    });
    if (conflict.serial !== null) setSerialFlags(conflict.serialFlags);
    setConflict(null);
  }

  async function read(replace: boolean): Promise<void> {
    if (!clientId || reading) return;
    setConfirmingReread(false);
    setReading(true);
    setReadMessage("Leyendo tarjeta...");
    try {
      const extracted = await ApiClient.extractCard(clientId, replace);
      const wasEditing = latest.current.editing;
      const base = wasEditing ? latest.current.draft : saved;
      if (!wasEditing) {
        setAcknowledged(acknowledgedFor(saved.codes));
        setPasteText("");
        setAnnouncement("");
        setError("");
        setEditing(true);
      }
      mergeExtracted(extracted, base);
      setReadMessage("");
    } catch (e) {
      setReadMessage(e instanceof Error && e.message ? e.message : READ_FAILED);
    } finally {
      setReading(false);
    }
  }

  function onCodeChange(position: number, value: string): void {
    const index = INDEXES[position]!;
    const next = digitsOnly(value).slice(0, MAX_CODE_INPUT);
    const before = draft.codes[index] ?? "";
    setCode(index, next);
    if (next.length === STANDARD_CODE_LENGTH && before.length < STANDARD_CODE_LENGTH && position < CARD_CODE_COUNT - 1) pendingFocus.current = position + 1;
  }

  function onCodeKeyDown(position: number, event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const target = event.shiftKey ? position - 1 : position + 1;
    inputs.current[target]?.focus();
  }

  function onCodePaste(event: ClipboardEvent<HTMLInputElement>): void {
    const text = event.clipboardData.getData("text");
    if (parseCardPaste(text).recognized > 1) {
      event.preventDefault();
      merge(text);
    }
  }

  async function submit(): Promise<void> {
    if (!clientId || !canSave) return;
    setSaving(true);
    setError("");
    try {
      const stored = await ApiClient.saveCard(clientId, draft);
      onSaved(stored);
      setEditing(false);
      setAnnouncement("");
      clearReading();
      notify("Tarjeta guardada");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Servicio no disponible. Intente de nuevo.");
    } finally {
      setSaving(false);
    }
  }

  const status = announcement && (
    <p role="status" className="text-[11px] text-muted">
      {announcement}
    </p>
  );

  const readStatus = readMessage && (
    <p role="status" className="text-[11px] text-muted">
      {readMessage}
    </p>
  );

  const readButton = canRead && (
    <div className="flex flex-col items-start gap-1">
      <button type="button" className="btn-secondary min-h-11 lg:min-h-0" disabled={reading} onClick={() => void read(false)}>
        Leer tarjeta
      </button>
      <p className="text-[11px] text-muted">
        La foto de la tarjeta y los códigos se envían al servicio de lectura con IA configurado para leerlos. Revise cada código contra la foto.
      </p>
    </div>
  );

  return (
    <section className="panel min-w-0" aria-labelledby="card-codes-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="card-codes-title" className="section-bar">
          Códigos numerados de la tarjeta DGII
        </h2>
        {canEdit && clientId && !editing && hasSaved && (
          <button type="button" className="btn-secondary min-h-11 lg:min-h-0" onClick={startEditing}>
            Editar
          </button>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
        <div className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          <CardImage clientId={clientId} attachments={attachments} onOpenImages={onOpenImages} />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          {photoChanged && (
            <p className="rounded-md border border-warn/40 bg-warn/10 p-2 text-[11px]">
              La foto de la tarjeta cambió desde que se guardaron los códigos. Los códigos guardados no se modificaron; verifíquelos con la foto si es necesario.
            </p>
          )}
          {!editing && !hasSaved && (
            <div className="flex flex-col items-start gap-3 rounded-md bg-surface px-3 py-3">
              <p className="text-xs text-muted">Aún no hay códigos. Escríbalos o pegue el texto de la tarjeta.</p>
              <div className="flex flex-wrap items-start gap-3">
                {canEdit && clientId && (
                  <button type="button" className="btn-primary min-h-11 lg:min-h-0" onClick={startEditing}>
                    Escribir códigos
                  </button>
                )}
                {readButton}
              </div>
              {readStatus}
            </div>
          )}
          {!editing && hasSaved && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="label !mb-0">Serie</span>
                <span className="font-mono text-sm font-bold">{saved.serial}</span>
                <button type="button" className="btn-secondary min-h-11 lg:min-h-0" aria-label="Copiar serie" onClick={() => void copy(saved.serial)}>
                  <Copy size={12} /> Copiar serie
                </button>
                {canReread && (
                  <button type="button" className="btn-secondary min-h-11 lg:min-h-0" disabled={reading} onClick={() => setConfirmingReread(true)}>
                    Volver a leer tarjeta
                  </button>
                )}
              </div>
              {confirmingReread && (
                <div role="alertdialog" aria-label="Confirmar nueva lectura" className="flex flex-col gap-2 rounded-md border border-warn/40 bg-warn/10 p-3 text-xs">
                  <p>Se leerá la foto de nuevo y se enviará otra vez al servicio de lectura con IA. Los códigos guardados se reemplazarán solo si luego pulsa Guardar tarjeta.</p>
                  <div className="flex gap-2">
                    <button type="button" className="btn-primary min-h-11 flex-1 lg:min-h-0" onClick={() => void read(true)}>
                      Reemplazar y leer
                    </button>
                    <button type="button" className="btn-secondary min-h-11 flex-1 lg:min-h-0" onClick={() => setConfirmingReread(false)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
              {readStatus}
              <div role="group" aria-label="Códigos de la tarjeta">
                <ul className="grid grid-flow-col grid-rows-10 grid-cols-4 gap-1">
                  {INDEXES.map((index) => (
                    <li key={index} className="min-w-0">
                      <button
                        type="button"
                        className="flex min-h-11 w-full min-w-0 items-center justify-between gap-1 rounded-md bg-surface px-1.5 py-1 text-left text-xs hover:bg-line lg:min-h-8"
                        aria-label={`Copiar código ${index}`}
                        onClick={() => void copy(saved.codes[index] ?? "")}
                      >
                        <span className="text-muted">{index}</span>
                        <span className="font-mono text-xs font-bold">{saved.codes[index] ?? ""}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              {status}
            </>
          )}
          {editing && (
            <>
              <p className="rounded-md border border-warn/40 bg-warn/10 p-2 text-[11px]">Revise cada código contra la foto: un dígito mal escrito puede bloquear la cuenta DGII</p>
              <div className="flex flex-col gap-2">
                <label htmlFor="card-paste" className="label">
                  Pegar texto
                </label>
                <textarea
                  id="card-paste"
                  className="field min-h-20"
                  value={pasteText}
                  placeholder="Pegue aquí el texto copiado de la foto de la tarjeta"
                  onChange={(e) => setPasteText(e.target.value)}
                />
                <div className="flex flex-wrap items-start gap-3">
                  <button type="button" className="btn-secondary min-h-11 lg:min-h-0" onClick={() => merge(pasteText)}>
                    Rellenar
                  </button>
                  {readButton}
                </div>
              </div>
              {status}
              {readStatus}
              {conflict && (
                <div role="alertdialog" aria-label="La lectura difiere" className="flex flex-col gap-2 rounded-md border border-warn/40 bg-warn/10 p-3 text-xs">
                  <p>
                    La lectura difiere en {Object.keys(conflict.codes).length} códigos ya escritos{conflict.serial !== null ? " y en la serie" : ""}
                  </p>
                  <div className="flex gap-2">
                    <button type="button" className="btn-primary min-h-11 flex-1 lg:min-h-0" onClick={replaceWithReading}>
                      Reemplazar
                    </button>
                    <button type="button" className="btn-secondary min-h-11 flex-1 lg:min-h-0" onClick={() => setConflict(null)}>
                      Mantener
                    </button>
                  </div>
                </div>
              )}
              <label className="block">
                <span className="label">Serie</span>
                <input
                  className={`field font-mono ${validation.serialError && draft.serial !== "" ? "!border-bad" : serialFlags.length > 0 ? "!border-warn" : ""}`}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={20}
                  value={draft.serial}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, serial: digitsOnly(e.target.value).slice(0, 20) }));
                    setSerialFlags([]);
                  }}
                />
              </label>
              {serialFlags.length > 0 && (
                <p className="flex items-center gap-1 text-[11px] text-warn">
                  <TriangleAlert size={12} aria-hidden="true" /> verificar{serialFlags.includes("length") ? " (longitud distinta de 13)" : ""}
                </p>
              )}
              {validation.serialError && draft.serial !== "" && (
                <p role="alert" className="text-[11px] text-bad">
                  {validation.serialError}
                </p>
              )}
              <div role="group" aria-label="Códigos de la tarjeta">
                <ul className="grid grid-flow-col grid-rows-10 grid-cols-4 gap-1">
                  {INDEXES.map((index, position) => {
                    const flag = validation.flags[index];
                    const readFlags = codeFlags[index] ?? [];
                    const hasNote = reviewRows.some((row) => row.index === index);
                    const border = flag === "invalid" ? "!border-bad" : flag === "length" || flag === "duplicate" || readFlags.length > 0 ? "!border-warn" : "";
                    return (
                      <li key={index} className="min-w-0">
                        <label className="flex min-w-0 flex-col gap-1 text-xs md:flex-row md:items-center md:gap-2">
                          <span className="text-muted md:w-5 md:shrink-0">{index}</span>
                          <input
                            ref={(el) => {
                              inputs.current[position] = el;
                            }}
                            aria-label={`Código ${index}`}
                            aria-describedby={hasNote ? `code-note-${index}` : undefined}
                            className={`field min-h-11 min-w-0 lg:min-h-0 w-full font-mono !px-1.5 text-center ${border}`}
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={MAX_CODE_INPUT}
                            value={draft.codes[index] ?? ""}
                            onChange={(e) => onCodeChange(position, e.target.value)}
                            onKeyDown={(e) => onCodeKeyDown(position, e)}
                            onPaste={onCodePaste}
                          />
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
              {reviewRows.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="label">Revisar</h3>
                  <ul className="flex flex-col gap-2">
                    {reviewRows.map((row) => (
                      <li
                        key={row.index}
                        id={`code-note-${row.index}`}
                        className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] ${row.flag === "invalid" ? "text-bad" : "text-warn"}`}
                      >
                        <span className="flex items-center gap-1">
                          <TriangleAlert size={12} aria-hidden="true" />
                          Código {row.index}: {row.texts.join(", ")}
                        </span>
                        {row.flag === "length" && (
                          <label className="flex min-h-11 items-center gap-1 lg:min-h-0">
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-brand"
                              checked={Boolean(acknowledged[row.index])}
                              onChange={(e) => {
                                setAcknowledged((a) => ({ ...a, [row.index]: e.target.checked }));
                                if (e.target.checked) dropFlag(row.index);
                              }}
                            />
                            Es correcto <span className="sr-only">el código {row.index}</span>
                          </label>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {dirty && <p className="text-[11px] font-bold text-warn">Cambios sin guardar</p>}
              {!validation.valid && (
                <p role="status" className="text-[11px] text-muted">
                  {validation.serialError ? `${validation.serialError}. ` : ""}
                  {Object.values(validation.flags).some((f) => f === "empty" || f === "invalid") ? "Complete los 40 códigos con 3 a 8 dígitos." : ""}
                </p>
              )}
              {error && (
                <p role="alert" className="text-xs text-bad">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-primary min-h-11 lg:min-h-0" disabled={!canSave} onClick={() => void submit()}>
                  {saving ? "Guardando..." : "Guardar tarjeta"}
                </button>
                <button type="button" className="btn-secondary min-h-11 lg:min-h-0" disabled={saving} onClick={cancel}>
                  Cancelar
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
