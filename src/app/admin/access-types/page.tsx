"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Pencil, Plus } from "lucide-react";
import { AccessTypeForm } from "@/components/AccessTypeForm";
import { AppHeader } from "@/components/AppHeader";
import { ConfirmBuiltinEditDialog } from "@/components/ConfirmBuiltinEditDialog";
import { useMe } from "@/components/useMe";
import { isConfirmationExpired, toAccessTypeInput, type AccessTypeFormState } from "@/lib/accessTypeForm";
import { ApiClient, ApiError } from "@/lib/apiClient";
import type { AccessType, AccessTypeChange, AccessTypeInput, AccessTypePreview, AccessTypeUpdateResult } from "@/lib/types";

type Editing = { kind: "new" } | { kind: "edit"; type: AccessType } | null;

interface PendingConfirm {
  type: AccessType;
  input: AccessTypeInput;
  changes: AccessTypeChange[];
  confirmToken: string | null;
  notice: string;
}

function isPreview(result: AccessTypeUpdateResult): result is AccessTypePreview {
  return "applied" in result && result.applied === false;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function AccessTypesPage() {
  const me = useMe();
  const [types, setTypes] = useState<AccessType[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<Editing>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [confirmError, setConfirmError] = useState("");
  const [status, setStatus] = useState("");
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const formAnchor = useRef<HTMLDivElement>(null);
  const focusAfterLoad = useRef<string | null>(null);

  const load = useCallback(async (): Promise<boolean> => {
    try {
      const result = await ApiClient.listAccessTypes();
      setTypes(result.accessTypes);
      setLoadError("");
      return true;
    } catch (e) {
      console.error("access types load failed", e);
      setLoadError(messageOf(e, "Servicio no disponible"));
      return false;
    }
  }, []);

  useEffect(() => {
    ApiClient.listAccessTypes()
      .then((result) => setTypes(result.accessTypes))
      .catch((e) => {
        console.error("access types load failed", e);
        setLoadError(messageOf(e, "Servicio no disponible"));
      });
  }, []);

  useEffect(() => {
    if (editing) formAnchor.current?.scrollIntoView({ block: "start" });
  }, [editing]);

  useEffect(() => {
    if (!types || !focusAfterLoad.current) return;
    const id = focusAfterLoad.current;
    focusAfterLoad.current = null;
    document.querySelector<HTMLButtonElement>(`[data-toggle-id="${id}"]`)?.focus();
  }, [types]);

  const isAdmin = me === null || me.role === "admin";

  async function requestPreview(type: AccessType, input: AccessTypeInput, notice: string): Promise<void> {
    const result = await ApiClient.updateAccessType(type.id, { ...input, dryRun: true });
    if (!isPreview(result) || result.changes.length === 0) {
      setPending(null);
      setEditing(null);
      setStatus("No hay cambios por aplicar");
      return;
    }
    setConfirmError("");
    setPending({ type, input, changes: result.changes, confirmToken: result.confirmToken, notice });
  }

  async function submit(state: AccessTypeFormState): Promise<void> {
    if (!editing) return;
    setSaving(true);
    setFormError("");
    setStatus("");
    try {
      if (editing.kind === "new") {
        const created = await ApiClient.createAccessType(toAccessTypeInput(state, { builtin: false, hasFields: true }));
        setEditing(null);
        setStatus(`${created.name} creado`);
        await load();
      } else if (editing.type.builtin) {
        const input = toAccessTypeInput(state, { builtin: true, hasFields: editing.type.fields.length > 0, edit: true });
        await requestPreview(editing.type, input, "");
      } else {
        const input = toAccessTypeInput(state, { builtin: false, hasFields: true, edit: true });
        await ApiClient.updateAccessType(editing.type.id, input);
        setEditing(null);
        setStatus(`${editing.type.name} actualizado`);
        await load();
      }
    } catch (e) {
      setFormError(messageOf(e, "No se pudo guardar"));
    } finally {
      setSaving(false);
    }
  }

  async function confirm(): Promise<void> {
    if (!pending) return;
    setSaving(true);
    setConfirmError("");
    try {
      await ApiClient.updateAccessType(pending.type.id, { ...pending.input, confirm: true, confirmToken: pending.confirmToken ?? undefined });
      setStatus(`${pending.type.name} actualizado`);
      setPending(null);
      setEditing(null);
      await load();
    } catch (e) {
      if (e instanceof ApiError && isConfirmationExpired(e.details)) {
        try {
          await requestPreview(pending.type, pending.input, "La confirmación venció. Revise los cambios y confirme de nuevo.");
        } catch (inner) {
          setConfirmError(messageOf(inner, "No se pudo renovar la confirmación"));
        }
      } else {
        setConfirmError(messageOf(e, "No se pudo guardar"));
      }
    } finally {
      setSaving(false);
    }
  }

  async function toggle(type: AccessType): Promise<void> {
    if (type.active && !window.confirm(`¿Desactivar ${type.name}? Dejará de mostrarse en las fichas de clientes; los valores guardados se conservan.`)) return;
    setStatus("");
    setLoadError("");
    setTogglingId(type.id);
    try {
      if (type.active) await ApiClient.deactivateAccessType(type.id);
      else await ApiClient.activateAccessType(type.id);
      setStatus(`${type.name} ${type.active ? "desactivado" : "activado"}`);
      if (await load()) focusAfterLoad.current = type.id;
    } catch (e) {
      console.error("access type toggle failed", e);
      setLoadError(messageOf(e, type.active ? "No se pudo desactivar" : "No se pudo activar"));
    } finally {
      setTogglingId(null);
    }
  }

  function startEdit(next: Editing): void {
    setFormError("");
    setStatus("");
    setEditing(next);
  }

  return (
    <>
      <AppHeader />
      <main className="mx-auto flex max-w-[1440px] flex-col gap-5 px-4 py-6 lg:px-8">
        <Link href="/admin" className="inline-flex min-h-11 items-center gap-1 self-start text-xs font-bold text-brand-light">
          <ArrowLeft size={14} /> Administración
        </Link>
        {!isAdmin ? (
          <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-3 text-xs text-bad">
            Solo los administradores pueden gestionar los tipos de acceso.
          </p>
        ) : (
          <>
            {loadError && (
              <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-3 text-xs text-bad">
                {loadError}
              </p>
            )}
            {status && (
              <p role="status" className="rounded-lg border border-brand/40 bg-brand/10 p-3 text-xs">
                {status}
              </p>
            )}
            <div ref={formAnchor}>
              {editing && (
                <AccessTypeForm
                  key={editing.kind === "new" ? "new" : editing.type.id}
                  type={editing.kind === "edit" ? editing.type : null}
                  saving={saving}
                  serverError={formError}
                  onSubmit={(state) => void submit(state)}
                  onCancel={() => setEditing(null)}
                />
              )}
            </div>
            <section className="panel" aria-label="Catálogo de tipos de acceso">
              <div className="flex items-center justify-between gap-2">
                <h1 className="section-bar">Tipos de acceso</h1>
                <button className="btn-primary min-h-11" onClick={() => startEdit({ kind: "new" })}>
                  <Plus size={14} /> Nuevo tipo
                </button>
              </div>
              {types === null && !loadError && (
                <p role="status" className="text-xs text-muted">
                  Cargando tipos de acceso...
                </p>
              )}
              {types !== null && types.length === 0 && <p className="text-xs text-muted">No hay tipos de acceso.</p>}
              {types !== null && types.length > 0 && (
                <ul className="flex flex-col">
                  {types.map((t) => (
                    <li
                      key={t.id}
                      data-testid={`access-type-${t.slug}`}
                      className="flex flex-col gap-2 border-t border-line py-3 first:border-t-0 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
                          <span className="break-words">{t.name}</span>
                          {t.builtin && <span className="tag">Integrado</span>}
                          <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${t.active ? "bg-okbg text-ok" : "bg-bad/15 text-bad"}`}>
                            {t.active ? "Activo" : "Inactivo"}
                          </span>
                          {!t.builtin && t.fields.length === 0 && (
                            <span className="rounded bg-warn/10 px-2 py-0.5 text-[11px] font-bold text-warn">Sin campos: no aparece en las fichas</span>
                          )}
                        </p>
                        <p className="break-all text-xs text-info">{t.host}</p>
                        <p className="text-[11px] text-muted">
                          {t.group === "credenciales" ? "Credenciales" : "Consulta"} · Orden {t.sortOrder}
                        </p>
                      </div>
                      <div className="flex">
                        <button className="icon-btn" aria-label={`Editar ${t.name}`} title="Editar" onClick={() => startEdit({ kind: "edit", type: t })}>
                          <Pencil size={14} />
                        </button>
                        <button
                          className="btn-secondary min-h-11 lg:min-h-0"
                          data-toggle-id={t.id}
                          aria-label={`${t.active ? "Desactivar" : "Activar"} ${t.name}`}
                          disabled={togglingId === t.id}
                          onClick={() => void toggle(t)}
                        >
                          {t.active ? "Desactivar" : "Activar"}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
      {pending && (
        <ConfirmBuiltinEditDialog
          typeName={pending.type.name}
          changes={pending.changes}
          busy={saving}
          error={confirmError}
          notice={pending.notice}
          onConfirm={() => void confirm()}
          onCancel={() => setPending(null)}
        />
      )}
    </>
  );
}
