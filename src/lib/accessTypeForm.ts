import type { AccessField, AccessFieldKind, AccessType, AccessTypeChange, AccessTypeInput } from "./types";

export const MAX_FIELDS = 20;
export const MAX_SORT_ORDER = 9999;
export const FIELD_KINDS: { value: AccessFieldKind; label: string }[] = [
  { value: "text", label: "Texto" },
  { value: "secret", label: "Secreto" },
  { value: "email", label: "Correo" },
  { value: "phone", label: "Teléfono" },
  { value: "url", label: "URL" },
];

const KEY_PATTERN = /^[a-z0-9_]{1,32}$/;
const SLUG_PATTERN = /^[a-z0-9-]{2,40}$/;

export interface AccessTypeFormState {
  slug: string;
  name: string;
  shortName: string;
  url: string;
  group: AccessType["group"];
  sortOrder: string;
  fields: AccessField[];
}

export type FormErrors = Record<string, string>;

export interface ValidateOptions {
  slugLocked?: boolean;
  typedBuiltin?: boolean;
}

export interface InputOptions {
  builtin: boolean;
  hasFields: boolean;
  edit?: boolean;
}

export interface FormattedChange {
  label: string;
  from: string;
  to: string;
  masked: boolean;
}

export function emptyFormState(): AccessTypeFormState {
  return { slug: "", name: "", shortName: "", url: "", group: "credenciales", sortOrder: "", fields: [] };
}

export function formStateFromType(type: AccessType): AccessTypeFormState {
  return {
    slug: type.slug,
    name: type.name,
    shortName: type.shortName,
    url: type.url,
    group: type.group,
    sortOrder: String(type.sortOrder),
    fields: type.fields.map((field) => ({ ...field })),
  };
}

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function suggestKey(label: string): string {
  return normalize(label)
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

export function suggestSlug(name: string): string {
  return normalize(name)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function moveField(fields: AccessField[], index: number, direction: -1 | 1): AccessField[] {
  const target = index + direction;
  if (target < 0 || target >= fields.length) return fields;
  const next = fields.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function isHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateForm(state: AccessTypeFormState, options: ValidateOptions = {}): FormErrors {
  const errors: FormErrors = {};
  if (!state.name.trim()) errors.name = "El nombre es obligatorio";
  else if (state.name.trim().length > 80) errors.name = "El nombre admite hasta 80 caracteres";
  if (!state.shortName.trim()) errors.shortName = "El nombre corto es obligatorio";
  else if (state.shortName.trim().length > 40) errors.shortName = "El nombre corto admite hasta 40 caracteres";
  if (!options.slugLocked && !SLUG_PATTERN.test(state.slug.trim())) errors.slug = "El identificador debe tener entre 2 y 40 caracteres: minúsculas, números y guiones";
  if (!isHttpsUrl(state.url)) errors.url = "Ingrese una URL válida que empiece con https://";
  if (state.sortOrder.trim() !== "") {
    const order = Number(state.sortOrder);
    if (!Number.isInteger(order) || order < 0 || order > MAX_SORT_ORDER) errors.sortOrder = `El orden debe ser un entero entre 0 y ${MAX_SORT_ORDER}`;
  }
  if (state.fields.length > MAX_FIELDS) errors.fields = `Máximo ${MAX_FIELDS} campos`;
  else if (state.fields.length === 0 && !options.typedBuiltin) errors.fields = "Agregue al menos un campo para que el acceso aparezca en las fichas";
  const seen = new Set<string>();
  state.fields.forEach((field, index) => {
    if (!KEY_PATTERN.test(field.key)) errors[`fields.${index}.key`] = "Use minúsculas, números y guion bajo (máximo 32)";
    else if (seen.has(field.key)) errors[`fields.${index}.key`] = "La clave está repetida";
    seen.add(field.key);
    if (!field.label.trim()) errors[`fields.${index}.label`] = "La etiqueta es obligatoria";
    else if (field.label.trim().length > 60) errors[`fields.${index}.label`] = "La etiqueta admite hasta 60 caracteres";
  });
  return errors;
}

export function toAccessTypeInput(state: AccessTypeFormState, options: InputOptions): AccessTypeInput {
  const input: AccessTypeInput = {
    name: state.name.trim(),
    shortName: state.shortName.trim(),
    url: state.url.trim(),
    group: state.group,
  };
  if (!options.edit) input.slug = state.slug.trim();
  if (state.sortOrder.trim() !== "") input.sortOrder = Number(state.sortOrder);
  if (!options.builtin || options.hasFields) input.fields = state.fields.map((field) => ({ ...field, label: field.label.trim() }));
  return input;
}

const CHANGE_LABELS: Record<string, string> = {
  name: "Nombre",
  shortName: "Nombre corto",
  url: "URL",
  group: "Grupo",
  sortOrder: "Orden",
  "fields.order": "Orden de los campos",
};

export function formatChange(change: AccessTypeChange): FormattedChange {
  const label = CHANGE_LABELS[change.field] ?? (change.field.startsWith("fields.") ? `Campo ${change.field.slice(7)}` : change.field);
  return { label, from: change.from === "" ? "(vacío)" : change.from, to: change.to === "" ? "(vacío)" : change.to, masked: change.masked === true };
}

export function isConfirmationExpired(details: Record<string, unknown> | undefined): boolean {
  return details?.code === "CONFIRMATION_EXPIRED";
}
