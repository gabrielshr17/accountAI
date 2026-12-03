import { describe, expect, it } from "vitest";
import {
  emptyFormState,
  formStateFromType,
  formatChange,
  isConfirmationExpired,
  moveField,
  suggestKey,
  suggestSlug,
  toAccessTypeInput,
  validateForm,
  type AccessTypeFormState,
} from "./accessTypeForm";
import type { AccessType } from "./types";

const base: AccessTypeFormState = {
  ...emptyFormState(),
  name: "Portal X",
  shortName: "PX",
  slug: "portal-x",
  url: "https://portal.example.do/login",
  fields: [{ key: "usuario", label: "Usuario", kind: "text", required: true }],
};

describe("suggestKey and suggestSlug", () => {
  it("normalizes accents, spaces and symbols", () => {
    expect(suggestKey("Clave de Acceso")).toBe("clave_de_acceso");
    expect(suggestKey("  Contraseña #2 ")).toBe("contrasena_2");
    expect(suggestSlug("Portal Ñandú X")).toBe("portal-nandu-x");
  });

  it("caps length", () => {
    expect(suggestKey("a".repeat(60)).length).toBe(32);
    expect(suggestSlug("a".repeat(60)).length).toBe(40);
  });
});

describe("moveField", () => {
  const fields = [
    { key: "a", label: "A", kind: "text" as const, required: false },
    { key: "b", label: "B", kind: "text" as const, required: false },
  ];

  it("moves down and up without mutating", () => {
    expect(moveField(fields, 0, 1).map((f) => f.key)).toEqual(["b", "a"]);
    expect(moveField(fields, 1, -1).map((f) => f.key)).toEqual(["b", "a"]);
    expect(fields.map((f) => f.key)).toEqual(["a", "b"]);
  });

  it("ignores out of range moves", () => {
    expect(moveField(fields, 0, -1)).toEqual(fields);
    expect(moveField(fields, 1, 1)).toEqual(fields);
  });
});

describe("validateForm", () => {
  it("rejects http urls because the server only accepts https", () => {
    expect(validateForm({ ...base, url: "http://portal.example.do" }).url).toBeDefined();
  });

  it("accepts a valid form", () => {
    expect(validateForm(base)).toEqual({});
  });

  it("flags missing text, bad url, bad slug and sort order", () => {
    const errors = validateForm({ ...base, name: " ", shortName: "", slug: "A B", url: "ftp://x", sortOrder: "-1" });
    expect(Object.keys(errors).sort()).toEqual(["name", "shortName", "slug", "sortOrder", "url"]);
  });

  it("flags duplicate or invalid field keys and empty labels", () => {
    const errors = validateForm({
      ...base,
      fields: [
        { key: "a", label: "A", kind: "text", required: false },
        { key: "a", label: "", kind: "secret", required: false },
        { key: "Bad Key", label: "C", kind: "text", required: false },
      ],
    });
    expect(errors["fields.1.key"]).toBeDefined();
    expect(errors["fields.1.label"]).toBeDefined();
    expect(errors["fields.2.key"]).toBeDefined();
    expect(errors["fields.0.key"]).toBeUndefined();
  });

  it("limits to 20 fields", () => {
    const fields = Array.from({ length: 21 }, (_, i) => ({ key: `k${i}`, label: `K${i}`, kind: "text" as const, required: false }));
    expect(validateForm({ ...base, fields }).fields).toBeDefined();
  });

  it("requires at least one field for a new type and for a custom edit", () => {
    const message = "Agregue al menos un campo para que el acceso aparezca en las fichas";
    expect(validateForm({ ...base, fields: [] }).fields).toBe(message);
    expect(validateForm({ ...base, fields: [] }, { slugLocked: true }).fields).toBe(message);
  });

  it("does not require fields when editing a typed built-in", () => {
    expect(validateForm({ ...base, fields: [] }, { slugLocked: true, typedBuiltin: true }).fields).toBeUndefined();
  });

  it("does not validate slug when it is locked", () => {
    expect(validateForm({ ...base, slug: "" }, { slugLocked: true })).toEqual({});
  });
});

describe("toAccessTypeInput", () => {
  it("builds a create payload with trimmed values and numeric order", () => {
    const input = toAccessTypeInput({ ...base, name: " Portal X ", sortOrder: "12" }, { builtin: false, hasFields: true });
    expect(input).toMatchObject({ slug: "portal-x", name: "Portal X", shortName: "PX", sortOrder: 12, group: "credenciales" });
    expect(input.fields).toHaveLength(1);
  });

  it("omits slug always for edits and fields for typed built-ins", () => {
    const input = toAccessTypeInput(base, { builtin: true, hasFields: false, edit: true });
    expect(input.slug).toBeUndefined();
    expect(input.fields).toBeUndefined();
  });

  it("omits an empty sort order", () => {
    expect(toAccessTypeInput({ ...base, sortOrder: "" }, { builtin: false, hasFields: true }).sortOrder).toBeUndefined();
  });
});

describe("formStateFromType", () => {
  it("copies an access type into form state", () => {
    const type: AccessType = {
      id: "i",
      slug: "uaf",
      name: "UAF",
      shortName: "UAF",
      url: "https://uaf.gob.do",
      host: "uaf.gob.do",
      group: "consulta",
      fields: [],
      sortOrder: 3,
      builtin: true,
      active: true,
    };
    expect(formStateFromType(type)).toMatchObject({ slug: "uaf", group: "consulta", sortOrder: "3" });
  });
});

describe("formatChange", () => {
  it("labels known fields in Spanish", () => {
    expect(formatChange({ field: "url", from: "https://a", to: "https://b" })).toEqual({ label: "URL", from: "https://a", to: "https://b", masked: false });
    expect(formatChange({ field: "sortOrder", from: "1", to: "2" }).label).toBe("Orden");
    expect(formatChange({ field: "fields.clave", from: "", to: "Clave (secret, opcional)" }).label).toBe("Campo clave");
    expect(formatChange({ field: "fields.order", from: "a, b", to: "b, a" }).label).toBe("Orden de los campos");
  });

  it("shows empty values as a dash and keeps masks", () => {
    const result = formatChange({ field: "fields.clave", from: "", to: "••••", masked: true, changed: true });
    expect(result.from).toBe("(vacío)");
    expect(result.masked).toBe(true);
    expect(result.to).toBe("••••");
  });
});

describe("isConfirmationExpired", () => {
  it("detects the expired code from ApiError details", () => {
    expect(isConfirmationExpired({ code: "CONFIRMATION_EXPIRED" })).toBe(true);
    expect(isConfirmationExpired({ code: "CONFIRMATION_MISMATCH" })).toBe(false);
    expect(isConfirmationExpired(undefined)).toBe(false);
  });
});
