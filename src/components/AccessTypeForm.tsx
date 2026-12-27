"use client";

import { useMemo, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, TriangleAlert } from "lucide-react";
import {
  FIELD_KINDS,
  MAX_FIELDS,
  emptyFormState,
  formStateFromType,
  moveField,
  suggestKey,
  suggestSlug,
  validateForm,
  type AccessTypeFormState,
  type FormErrors,
} from "@/lib/accessTypeForm";
import type { AccessField, AccessFieldKind, AccessType } from "@/lib/types";

interface Props {
  type: AccessType | null;
  saving: boolean;
  serverError: string;
  onSubmit: (state: AccessTypeFormState) => void;
  onCancel: () => void;
}

function FieldError({ message, id }: { message: string | undefined; id: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1 flex items-start gap-1 text-[11px] text-bad">
      <TriangleAlert size={12} className="mt-px shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

export function AccessTypeForm({ type, saving, serverError, onSubmit, onCancel }: Props) {
  const [state, setState] = useState<AccessTypeFormState>(() => (type ? formStateFromType(type) : emptyFormState()));
  const [errors, setErrors] = useState<FormErrors>({});
  const [slugTouched, setSlugTouched] = useState(type !== null);
  const lockedKeys = useMemo(() => new Set(type ? type.fields.map((field) => field.key) : []), [type]);
  const typedBuiltin = type !== null && type.builtin && type.fields.length === 0;
  const editing = type !== null;

  function patch(next: Partial<AccessTypeFormState>): void {
    setState((current) => ({ ...current, ...next }));
  }

  function changeName(name: string): void {
    patch(slugTouched ? { name } : { name, slug: suggestSlug(name) });
  }

  function updateField(index: number, change: Partial<AccessField>): void {
    setState((current) => ({ ...current, fields: current.fields.map((field, i) => (i === index ? { ...field, ...change } : field)) }));
  }

  function changeLabel(index: number, label: string): void {
    const field = state.fields[index];
    const suggestsKey = !lockedKeys.has(field.key) && field.key === suggestKey(field.label);
    updateField(index, suggestsKey ? { label, key: suggestKey(label) } : { label });
  }

  function addField(): void {
    setState((current) => ({ ...current, fields: [...current.fields, { key: "", label: "", kind: "text", required: false }] }));
  }

  function removeField(index: number): void {
    setState((current) => ({ ...current, fields: current.fields.filter((_, i) => i !== index) }));
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    const found = validateForm(state, { slugLocked: editing, typedBuiltin });
    setErrors(found);
    if (Object.keys(found).length === 0) onSubmit(state);
  }

  return (
    <form onSubmit={submit} noValidate aria-label={editing ? "Editar tipo de acceso" : "Nuevo tipo de acceso"} className="panel flex flex-col gap-3">
      <h2 className="section-bar">{editing ? `Editar ${type.name}` : "Nuevo tipo de acceso"}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label>
            <span className="label">Nombre</span>
            <input className="field" value={state.name} onChange={(e) => changeName(e.target.value)} aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? "err-name" : undefined} />
          </label>
          <FieldError id="err-name" message={errors.name} />
        </div>
        <div>
          <label>
            <span className="label">Nombre corto</span>
            <input className="field" value={state.shortName} onChange={(e) => patch({ shortName: e.target.value })} aria-invalid={errors.shortName ? true : undefined} aria-describedby={errors.shortName ? "err-short" : undefined} />
          </label>
          <FieldError id="err-short" message={errors.shortName} />
        </div>
        <div>
          <label>
            <span className="label">Identificador (slug)</span>
            <input
              className="field font-mono"
              value={state.slug}
              disabled={editing}
              onChange={(e) => {
                setSlugTouched(true);
                patch({ slug: e.target.value });
              }}
              aria-invalid={errors.slug ? true : undefined}
              aria-describedby={errors.slug ? "err-slug" : undefined}
            />
          </label>
          <FieldError id="err-slug" message={errors.slug} />
        </div>
        <div>
          <label>
            <span className="label">URL del portal</span>
            <input className="field" inputMode="url" value={state.url} onChange={(e) => patch({ url: e.target.value })} aria-invalid={errors.url ? true : undefined} aria-describedby={errors.url ? "err-url" : undefined} />
          </label>
          <FieldError id="err-url" message={errors.url} />
        </div>
        <label>
          <span className="label">Grupo</span>
          <select className="field" value={state.group} onChange={(e) => patch({ group: e.target.value as AccessType["group"] })}>
            <option value="credenciales">Credenciales</option>
            <option value="consulta">Consulta</option>
          </select>
        </label>
        <div>
          <label>
            <span className="label">Orden</span>
            <input
              className="field"
              inputMode="numeric"
              value={state.sortOrder}
              onChange={(e) => patch({ sortOrder: e.target.value })}
              aria-invalid={errors.sortOrder ? true : undefined}
              aria-describedby={errors.sortOrder ? "err-order" : undefined}
            />
          </label>
          <FieldError id="err-order" message={errors.sortOrder} />
        </div>
      </div>

      {typedBuiltin ? (
        <p className="text-xs text-muted">Este portal integrado conserva sus campos propios; solo se editan los datos del catálogo.</p>
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="label">
            Campos ({state.fields.length}/{MAX_FIELDS})
          </legend>
          <FieldError id="err-fields" message={errors.fields} />
          {state.fields.length === 0 && <p className="text-xs text-muted">Aún no hay campos. Agregue al menos uno para que se pueda guardar información.</p>}
          <ul className="flex flex-col gap-2">
            {state.fields.map((field, index) => (
              <li key={index} className="flex flex-col gap-2 rounded-md bg-surface p-3">
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label>
                      <span className="label">Etiqueta</span>
                      <input
                        className="field"
                        aria-label={`Etiqueta del campo ${index + 1}`}
                        value={field.label}
                        onChange={(e) => changeLabel(index, e.target.value)}
                        aria-invalid={errors[`fields.${index}.label`] ? true : undefined}
                        aria-describedby={errors[`fields.${index}.label`] ? `err-label-${index}` : undefined}
                      />
                    </label>
                    <FieldError id={`err-label-${index}`} message={errors[`fields.${index}.label`]} />
                  </div>
                  <div>
                    <label>
                      <span className="label">Clave</span>
                      <input
                        className="field font-mono"
                        aria-label={`Clave del campo ${index + 1}`}
                        value={field.key}
                        disabled={lockedKeys.has(field.key)}
                        onChange={(e) => updateField(index, { key: e.target.value })}
                        aria-invalid={errors[`fields.${index}.key`] ? true : undefined}
                        aria-describedby={errors[`fields.${index}.key`] ? `err-key-${index}` : undefined}
                      />
                    </label>
                    <FieldError id={`err-key-${index}`} message={errors[`fields.${index}.key`]} />
                  </div>
                  <label>
                    <span className="label">Tipo</span>
                    <select
                      className="field"
                      aria-label={`Tipo del campo ${index + 1}`}
                      value={field.kind}
                      onChange={(e) => updateField(index, { kind: e.target.value as AccessFieldKind })}
                    >
                      {FIELD_KINDS.map((kind) => (
                        <option key={kind.value} value={kind.value}>
                          {kind.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex min-h-11 items-center gap-2 self-end text-xs">
                    <input type="checkbox" className="h-4 w-4 accent-brand" checked={field.required} onChange={(e) => updateField(index, { required: e.target.checked })} />
                    Obligatorio
                  </label>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Subir campo ${index + 1}`}
                    disabled={index === 0}
                    onClick={() => setState({ ...state, fields: moveField(state.fields, index, -1) })}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Bajar campo ${index + 1}`}
                    disabled={index === state.fields.length - 1}
                    onClick={() => setState({ ...state, fields: moveField(state.fields, index, 1) })}
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Quitar campo ${index + 1}`} onClick={() => removeField(index)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <button type="button" className="btn-secondary min-h-11 self-start" disabled={state.fields.length >= MAX_FIELDS} onClick={addField}>
            <Plus size={14} /> Agregar campo
          </button>
        </fieldset>
      )}

      {serverError && (
        <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-3 text-xs text-bad">
          {serverError}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <button type="button" className="btn-secondary min-h-11" disabled={saving} onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="btn-primary min-h-11" disabled={saving}>
          {saving ? "Guardando..." : "Guardar"}
        </button>
      </div>
    </form>
  );
}
