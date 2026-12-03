import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUser, listUsers } from "./auth";
import { ConfirmationError, createAccessType, deactivateAccessType, listAccessTypes, updateAccessType, type AccessTypeInput, type UpdateResult } from "./accessTypeService";
import { ServiceError } from "./clientService";
import { encryptText } from "./crypto";
import { getDb } from "./db";
import { listAudit } from "./audit";
import type { AccessField, AccessType, SessionUser } from "./types";

let counter = 0;

function admin(): SessionUser {
  const user = listUsers().find((u) => u.email === "admin@test.do");
  if (!user) throw new Error("seed admin missing");
  return user;
}

function secondAdmin(): SessionUser {
  counter += 1;
  return createUser(`admin2-${counter}@test.do`, "Admin Dos", "admin", "temporary-pass-1", { mustChangePassword: false });
}

function accountant(): SessionUser {
  counter += 1;
  return createUser(`acc-${counter}@test.do`, "Contador", "accountant", "temporary-pass-1", { mustChangePassword: false });
}

function validInput(overrides: AccessTypeInput = {}): AccessTypeInput {
  counter += 1;
  return {
    slug: `portal-${counter}`,
    name: "Portal de prueba",
    shortName: "Prueba",
    url: "https://portal.gob.do/login",
    group: "consulta",
    fields: [
      { key: "usuario", label: "Usuario", kind: "text", required: true },
      { key: "clave", label: "Clave", kind: "secret", required: true },
    ],
    ...overrides,
  };
}

function statusOf(fn: () => unknown): number | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof ServiceError ? error.status : -1;
  }
  return undefined;
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof ConfirmationError ? error.code : undefined;
  }
  return undefined;
}

function rowCount(): number {
  return (getDb().prepare("SELECT COUNT(*) AS n FROM access_types").get() as { n: number }).n;
}

function storedUrl(id: string): string {
  return (getDb().prepare("SELECT url FROM access_types WHERE id = ?").get(id) as { url: string }).url;
}

function activeOf(id: string): number {
  return (getDb().prepare("SELECT active FROM access_types WHERE id = ?").get(id) as { active: number }).active;
}

function builtinId(slug: string): string {
  return `builtin-${slug}`;
}

function insertFieldlessCustom(): string {
  counter += 1;
  const id = `legacy-${counter}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      "INSERT INTO access_types (id, slug, name, short_name, url, group_name, fields, sort_order, builtin, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '[]', 900, 0, 1, ?, ?)",
    )
    .run(id, `legacy-${counter}`, "Heredado", "Her", "https://legacy.gob.do/login", "consulta", now, now);
  return id;
}

const FIELDS_REQUIRED_MESSAGE = "Agregue al menos un campo para que el acceso aparezca en las fichas";

function messageOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof ServiceError ? error.message : undefined;
  }
  return undefined;
}

function preview(result: UpdateResult): Extract<UpdateResult, { applied: false }> {
  if (result.applied) throw new Error("expected a preview");
  return result;
}

function issueToken(actor: SessionUser, id: string, update: AccessTypeInput): { token: string; changes: ReturnType<typeof preview>["changes"] } {
  const result = preview(updateAccessType(actor, id, { ...update, dryRun: true }));
  if (!result.confirmToken) throw new Error("missing token");
  return { token: result.confirmToken, changes: result.changes };
}

function seedClientValue(typeId: string, key: string, value: string): void {
  counter += 1;
  getDb()
    .prepare("INSERT INTO clients (id, rnc, data, credentials) VALUES (?, ?, ?, ?)")
    .run(`c-at-${counter}`, `9000${String(counter).padStart(5, "0")}`, "{}", encryptText(JSON.stringify({ custom: { [typeId]: { [key]: value } } })));
}

describe("listAccessTypes", () => {
  it("returns 401 without a session user", () => {
    expect(statusOf(() => listAccessTypes(null))).toBe(401);
  });

  it("returns only active types to accountants and all to admins", () => {
    const created = createAccessType(admin(), validInput());
    deactivateAccessType(admin(), created.id);
    const forAccountant = listAccessTypes(accountant());
    const forAdmin = listAccessTypes(admin());
    expect(forAccountant.some((t) => t.id === created.id)).toBe(false);
    expect(forAccountant.every((t) => t.active)).toBe(true);
    expect(forAdmin.some((t) => t.id === created.id)).toBe(true);
  });

  it("maps rows to AccessType with host and ordered by sortOrder", () => {
    const types = listAccessTypes(admin());
    const uaf = types.find((t) => t.slug === "uaf") as AccessType;
    expect(uaf.host).toBe("goaml.uaf.gob.do");
    expect(uaf.builtin).toBe(true);
    expect(uaf.group).toBe("credenciales");
    expect(uaf.fields.map((f) => f.key)).toEqual(["usuario", "clave"]);
    const orders = types.map((t) => t.sortOrder);
    expect([...orders].sort((a, b) => a - b)).toEqual(orders);
  });
});

describe("createAccessType authorization", () => {
  it("rejects unauthenticated with 401 and accountants with 403", () => {
    expect(statusOf(() => createAccessType(null, validInput()))).toBe(401);
    expect(statusOf(() => createAccessType(accountant(), validInput()))).toBe(403);
  });

  it("rejects non-admin update and deactivate with 403", () => {
    const created = createAccessType(admin(), validInput());
    expect(statusOf(() => updateAccessType(accountant(), created.id, { name: "X" }))).toBe(403);
    expect(statusOf(() => deactivateAccessType(accountant(), created.id))).toBe(403);
    expect(statusOf(() => updateAccessType(null, created.id, { name: "X" }))).toBe(401);
  });
});

describe("createAccessType validation", () => {
  const invalid: [string, AccessTypeInput][] = [
    ["http url", { url: "http://portal.gob.do" }],
    ["javascript url", { url: "javascript:alert(1)" }],
    ["data url", { url: "data:text/html,hola" }],
    ["url with credentials", { url: "https://user:pass@portal.gob.do" }],
    ["unparseable url", { url: "no es una url" }],
    ["url over 500 chars", { url: `https://portal.gob.do/${"a".repeat(500)}` }],
    ["empty name", { name: "   " }],
    ["name over 80", { name: "n".repeat(81) }],
    ["empty short name", { shortName: "" }],
    ["short name over 40", { shortName: "s".repeat(41) }],
    ["unknown group", { group: "otro" }],
    ["bad slug characters", { slug: "Bad Slug!" }],
    ["slug too short", { slug: "a" }],
    ["slug too long", { slug: "a".repeat(41) }],
    ["non-array fields", { fields: "nope" }],
    [
      "duplicate field key",
      {
        fields: [
          { key: "usuario", label: "Usuario", kind: "text", required: false },
          { key: "usuario", label: "Otro", kind: "text", required: false },
        ],
      },
    ],
    ["bad field key", { fields: [{ key: "Bad Key", label: "Usuario", kind: "text", required: false }] }],
    ["empty field label", { fields: [{ key: "usuario", label: "", kind: "text", required: false }] }],
    ["field label over 60", { fields: [{ key: "usuario", label: "l".repeat(61), kind: "text", required: false }] }],
    ["unknown kind", { fields: [{ key: "usuario", label: "Usuario", kind: "password", required: false }] }],
    ["non-boolean required", { fields: [{ key: "usuario", label: "Usuario", kind: "text", required: "si" }] }],
    ["21 fields", { fields: Array.from({ length: 21 }, (_, i) => ({ key: `campo_${i}`, label: `Campo ${i}`, kind: "text", required: false })) }],
    ["bad sort order", { sortOrder: -1 }],
  ];

  it.each(invalid)("rejects %s with 400 and stores nothing", (_name, overrides) => {
    const before = rowCount();
    expect(statusOf(() => createAccessType(admin(), validInput(overrides)))).toBe(400);
    expect(rowCount()).toBe(before);
  });

  it("returns 409 for a duplicate slug, case-insensitively", () => {
    const first = createAccessType(admin(), validInput({ slug: "dup-slug" }));
    expect(first.slug).toBe("dup-slug");
    expect(statusOf(() => createAccessType(admin(), validInput({ slug: "dup-slug" })))).toBe(409);
    expect(statusOf(() => createAccessType(admin(), validInput({ slug: "DUP-Slug" })))).toBe(409);
    expect(statusOf(() => createAccessType(admin(), validInput({ slug: "uaf" })))).toBe(409);
  });

  it("accepts 20 fields", () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({ key: `campo_${i}`, label: `Campo ${i}`, kind: "text", required: false }));
    expect(createAccessType(admin(), validInput({ fields: twenty })).fields).toHaveLength(20);
  });

  it("creates an active non-builtin type with host and generated id", () => {
    const created = createAccessType(admin(), validInput({ name: "  Portal Ñandú  ", url: "https://sub.portal.gob.do/path?x=1" }));
    expect(created.builtin).toBe(false);
    expect(created.active).toBe(true);
    expect(created.name).toBe("Portal Ñandú");
    expect(created.host).toBe("sub.portal.gob.do");
    expect(created.id).toBeTruthy();
    expect(created.id.startsWith("builtin-")).toBe(false);
  });
});

describe("built-in rules", () => {
  it("cannot change the slug", () => {
    expect(statusOf(() => updateAccessType(admin(), builtinId("uaf"), { slug: "otro" }))).toBe(400);
    expect((getDb().prepare("SELECT slug FROM access_types WHERE id = ?").get(builtinId("uaf")) as { slug: string }).slug).toBe("uaf");
  });

  it("can be deactivated and reactivated without a confirmation token", () => {
    const off = updateAccessType(admin(), builtinId("sisalril"), { active: false });
    expect(off.applied && off.accessType.active).toBe(false);
    expect(activeOf(builtinId("sisalril"))).toBe(0);
    const on = updateAccessType(admin(), builtinId("sisalril"), { active: true });
    expect(on.applied && on.accessType.active).toBe(true);
    expect(activeOf(builtinId("sisalril"))).toBe(1);
  });

  it("deactivates a built-in through deactivateAccessType", () => {
    const result = deactivateAccessType(admin(), builtinId("idoppril"));
    expect(result.active).toBe(false);
    expect(activeOf(builtinId("idoppril"))).toBe(0);
    updateAccessType(admin(), builtinId("idoppril"), { active: true });
  });

  it("writes one activate or deactivate audit row per real toggle", () => {
    const id = builtinId("tss");
    updateAccessType(admin(), id, { active: false });
    updateAccessType(admin(), id, { active: true });
    const actions = listAudit(200)
      .filter((a) => a.entityId === id)
      .map((a) => a.action)
      .sort();
    expect(actions).toEqual(["access_type.activate", "access_type.deactivate"]);
    const entry = listAudit(200).find((a) => a.entityId === id && a.action === "access_type.deactivate");
    expect(entry?.detail).toBe("slug=tss");
  });

  it("writes no audit row for a toggle to the current state", () => {
    const id = builtinId("sirla");
    const before = listAudit(500).filter((a) => a.entityId === id).length;
    updateAccessType(admin(), id, { active: true });
    deactivateAccessType(admin(), id);
    const afterFirst = listAudit(500).filter((a) => a.entityId === id).length;
    deactivateAccessType(admin(), id);
    updateAccessType(admin(), id, { active: false });
    expect(afterFirst).toBe(before + 1);
    expect(listAudit(500).filter((a) => a.entityId === id).length).toBe(afterFirst);
  });

  it("rejects toggles from non-admins and unauthenticated callers", () => {
    const before = activeOf(builtinId("dgii"));
    expect(statusOf(() => updateAccessType(accountant(), builtinId("dgii"), { active: false }))).toBe(403);
    expect(statusOf(() => deactivateAccessType(accountant(), builtinId("dgii")))).toBe(403);
    expect(statusOf(() => updateAccessType(null, builtinId("dgii"), { active: false }))).toBe(401);
    expect(statusOf(() => deactivateAccessType(null, builtinId("dgii")))).toBe(401);
    expect(activeOf(builtinId("dgii"))).toBe(before);
  });

  it("keeps stored credentials untouched across a toggle", () => {
    seedClientValue(builtinId("uaf"), "usuario", "valor-uaf");
    const snapshot = (): string => JSON.stringify(getDb().prepare("SELECT id, data, credentials FROM clients ORDER BY id").all());
    const before = snapshot();
    updateAccessType(admin(), builtinId("uaf"), { active: false });
    updateAccessType(admin(), builtinId("uaf"), { active: true });
    expect(snapshot()).toBe(before);
  });

  it("rejects field edits on typed built-ins with 400", () => {
    const fields: AccessField[] = [{ key: "usuario", label: "Usuario", kind: "text", required: false }];
    expect(statusOf(() => updateAccessType(admin(), builtinId("dgii"), { fields }))).toBe(400);
    expect(statusOf(() => updateAccessType(admin(), builtinId("dgii"), { fields, confirm: true, confirmToken: "x" }))).toBe(400);
  });

  it("returns 404 for an unknown id", () => {
    expect(statusOf(() => updateAccessType(admin(), "missing", { name: "X" }))).toBe(404);
    expect(statusOf(() => deactivateAccessType(admin(), "missing"))).toBe(404);
  });
});

describe("built-in confirmation protocol", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 409 CONFIRMATION_REQUIRED with a diff and a token, applying nothing", () => {
    const before = storedUrl(builtinId("dgii"));
    let caught: unknown;
    try {
      updateAccessType(admin(), builtinId("dgii"), { url: "https://nuevo.dgii.gov.do/login" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfirmationError);
    const error = caught as ConfirmationError;
    expect(error.status).toBe(409);
    expect(error.code).toBe("CONFIRMATION_REQUIRED");
    expect(error.changes).toEqual([{ field: "url", from: before, to: "https://nuevo.dgii.gov.do/login" }]);
    expect(error.confirmToken).toBeTruthy();
    expect(Date.parse(error.expiresAt ?? "")).toBeGreaterThan(Date.now());
    expect(storedUrl(builtinId("dgii"))).toBe(before);
  });

  it("requires both confirm true and a token", () => {
    const update = { url: "https://otro.dgii.gov.do/login" };
    const { token } = issueToken(admin(), builtinId("dgii"), update);
    expect(codeOf(() => updateAccessType(admin(), builtinId("dgii"), { ...update, confirmToken: token }))).toBe("CONFIRMATION_REQUIRED");
    expect(codeOf(() => updateAccessType(admin(), builtinId("dgii"), { ...update, confirm: true }))).toBe("CONFIRMATION_REQUIRED");
  });

  it("dryRun returns the same payload with status-200 semantics and applies nothing", () => {
    const before = storedUrl(builtinId("tss"));
    const result = preview(updateAccessType(admin(), builtinId("tss"), { url: "https://tss.gob.do/nuevo", dryRun: true }));
    expect(result.changes).toEqual([{ field: "url", from: before, to: "https://tss.gob.do/nuevo" }]);
    expect(result.confirmToken).toBeTruthy();
    expect(result.expiresAt).toBeTruthy();
    expect(storedUrl(builtinId("tss"))).toBe(before);
  });

  it("applies the change with a valid token and audits field names only", () => {
    const update = { url: "https://onapi.gob.do/nuevo", name: "ONAPI renombrado" };
    const { token } = issueToken(admin(), builtinId("onapi"), update);
    const result = updateAccessType(admin(), builtinId("onapi"), { ...update, confirm: true, confirmToken: token });
    expect(result.applied).toBe(true);
    expect(storedUrl(builtinId("onapi"))).toBe("https://onapi.gob.do/nuevo");
    const entry = listAudit(50).find((a) => a.entityId === builtinId("onapi") && a.action === "access_type.update");
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain("url");
    expect(entry?.detail).toContain("name");
    expect(entry?.detail).not.toContain("https://onapi.gob.do/nuevo");
    expect(entry?.detail).not.toContain("ONAPI renombrado");
  });

  it("rejects a reused token with 409", () => {
    const update = { shortName: "MIPYMES" };
    const { token } = issueToken(admin(), builtinId("mipyme"), update);
    updateAccessType(admin(), builtinId("mipyme"), { ...update, confirm: true, confirmToken: token });
    const status = statusOf(() => updateAccessType(admin(), builtinId("mipyme"), { ...update, confirm: true, confirmToken: token }));
    expect(status).toBe(409);
  });

  it("rejects an unknown token with 403 CONFIRMATION_MISMATCH", () => {
    const error = (() => {
      try {
        updateAccessType(admin(), builtinId("mt"), { sortOrder: 40, confirm: true, confirmToken: "not-a-real-token" });
      } catch (e) {
        return e;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(ConfirmationError);
    expect((error as ConfirmationError).status).toBe(403);
    expect((error as ConfirmationError).code).toBe("CONFIRMATION_MISMATCH");
  });

  it("rejects a token issued to another admin with 403", () => {
    const update = { name: "Ministerio de Trabajo editado" };
    const { token } = issueToken(admin(), builtinId("mt"), update);
    const status = statusOf(() => updateAccessType(secondAdmin(), builtinId("mt"), { ...update, confirm: true, confirmToken: token }));
    expect(status).toBe(403);
  });

  it("rejects a token issued for another type with 403", () => {
    const update = { shortName: "RM" };
    const { token } = issueToken(admin(), builtinId("registroMercantil".toLowerCase()), update);
    const status = statusOf(() => updateAccessType(admin(), builtinId("dgcp"), { ...update, confirm: true, confirmToken: token }));
    expect(status).toBe(403);
  });

  it("rejects a token issued for a different diff with 403", () => {
    const { token } = issueToken(admin(), builtinId("dgcp"), { shortName: "DGCP1" });
    const status = statusOf(() => updateAccessType(admin(), builtinId("dgcp"), { shortName: "DGCP2", confirm: true, confirmToken: token }));
    expect(status).toBe(403);
    expect((getDb().prepare("SELECT short_name FROM access_types WHERE id = ?").get(builtinId("dgcp")) as { short_name: string }).short_name).not.toBe("DGCP2");
  });

  it("rejects the token when the stored type changed in between", () => {
    const update = { name: "Plan Piloto editado" };
    const { token } = issueToken(admin(), builtinId("planpiloto"), update);
    getDb().prepare("UPDATE access_types SET name = ? WHERE id = ?").run("Cambio concurrente", builtinId("planpiloto"));
    const status = statusOf(() => updateAccessType(admin(), builtinId("planpiloto"), { ...update, confirm: true, confirmToken: token }));
    expect(status).toBe(403);
  });

  it("expires tokens after 5 minutes with 409 CONFIRMATION_EXPIRED", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-09T10:00:00Z"));
    const update = { sortOrder: 77 };
    const { token } = issueToken(admin(), builtinId("sirla"), update);
    vi.setSystemTime(new Date("2026-11-09T10:05:01Z"));
    let caught: unknown;
    try {
      updateAccessType(admin(), builtinId("sirla"), { ...update, confirm: true, confirmToken: token });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfirmationError);
    expect((caught as ConfirmationError).status).toBe(409);
    expect((caught as ConfirmationError).code).toBe("CONFIRMATION_EXPIRED");
    expect((getDb().prepare("SELECT sort_order FROM access_types WHERE id = ?").get(builtinId("sirla")) as { sort_order: number }).sort_order).not.toBe(77);
  });

  it("still accepts a token just before 5 minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-09T11:00:00Z"));
    const update = { sortOrder: 78 };
    const { token } = issueToken(admin(), builtinId("idoppril"), update);
    vi.setSystemTime(new Date("2026-11-09T11:04:59Z"));
    expect(updateAccessType(admin(), builtinId("idoppril"), { ...update, confirm: true, confirmToken: token }).applied).toBe(true);
  });

  it("masks secret-kind field entries in the diff for UAF", () => {
    const fields: AccessField[] = [
      { key: "usuario", label: "Usuario", kind: "text", required: true },
      { key: "clave", label: "Contraseña GoAML", kind: "secret", required: true },
    ];
    const result = preview(updateAccessType(admin(), builtinId("uaf"), { fields, dryRun: true }));
    const secretEntries = result.changes.filter((c) => c.masked === true);
    expect(secretEntries.length).toBeGreaterThan(0);
    for (const entry of secretEntries) {
      expect(entry.from).toBe("••••");
      expect(entry.to).toBe("••••");
      expect(entry.changed).toBe(true);
    }
    expect(JSON.stringify(result.changes)).not.toContain("Contraseña GoAML");
  });

  it("applies a confirmed UAF fields edit", () => {
    const fields: AccessField[] = [
      { key: "usuario", label: "Usuario GoAML", kind: "text", required: true },
      { key: "clave", label: "Clave", kind: "secret", required: true },
    ];
    const { token } = issueToken(admin(), builtinId("uaf"), { fields });
    const result = updateAccessType(admin(), builtinId("uaf"), { fields, confirm: true, confirmToken: token });
    expect(result.applied).toBe(true);
    if (result.applied) expect(result.accessType.fields[0]?.label).toBe("Usuario GoAML");
  });

  it("treats a built-in update with no effective change as applied without a token", () => {
    const current = listAccessTypes(admin()).find((t) => t.id === builtinId("facturador")) as AccessType;
    const result = updateAccessType(admin(), builtinId("facturador"), { name: current.name });
    expect(result.applied).toBe(true);
  });

  it("allows reactivating is a no-op for an active built-in", () => {
    const result = updateAccessType(admin(), builtinId("facturador"), { active: true });
    expect(result.applied).toBe(true);
  });
});

describe("non-built-in updates", () => {
  it("applies any edit without a token", () => {
    const created = createAccessType(admin(), validInput());
    const result = updateAccessType(admin(), created.id, { name: "Nuevo nombre", url: "https://nuevo.gob.do", sortOrder: 5, group: "credenciales" });
    expect(result.applied).toBe(true);
    if (result.applied) {
      expect(result.accessType.name).toBe("Nuevo nombre");
      expect(result.accessType.host).toBe("nuevo.gob.do");
      expect(result.accessType.group).toBe("credenciales");
      expect(result.accessType.sortOrder).toBe(5);
    }
  });

  it("validates updates like creates", () => {
    const created = createAccessType(admin(), validInput());
    expect(statusOf(() => updateAccessType(admin(), created.id, { url: "http://inseguro.do" }))).toBe(400);
    expect(statusOf(() => updateAccessType(admin(), created.id, { slug: "otro-slug" }))).toBe(400);
  });

  it("dryRun on a custom type returns the diff without a token and applies nothing", () => {
    const created = createAccessType(admin(), validInput());
    const result = preview(updateAccessType(admin(), created.id, { name: "Solo vista previa", dryRun: true }));
    expect(result.changes).toEqual([{ field: "name", from: "Portal de prueba", to: "Solo vista previa" }]);
    expect(result.confirmToken).toBeNull();
    expect(listAccessTypes(admin()).find((t) => t.id === created.id)?.name).toBe("Portal de prueba");
  });

  it("deactivates, hides from accountants, and reactivates", () => {
    const created = createAccessType(admin(), validInput());
    deactivateAccessType(admin(), created.id);
    expect(listAccessTypes(accountant()).some((t) => t.id === created.id)).toBe(false);
    const reactivated = updateAccessType(admin(), created.id, { active: true });
    expect(reactivated.applied && reactivated.accessType.active).toBe(true);
    expect(listAccessTypes(accountant()).some((t) => t.id === created.id)).toBe(true);
  });
});

describe("field immutability with stored values", () => {
  it("rejects changing key or kind of a field with a stored value, allows label changes", () => {
    const created = createAccessType(admin(), validInput());
    seedClientValue(created.id, "usuario", "mi-usuario");
    const withKey: AccessField[] = [
      { key: "user", label: "Usuario", kind: "text", required: true },
      { key: "clave", label: "Clave", kind: "secret", required: true },
    ];
    const withKind: AccessField[] = [
      { key: "usuario", label: "Usuario", kind: "email", required: true },
      { key: "clave", label: "Clave", kind: "secret", required: true },
    ];
    const withLabel: AccessField[] = [
      { key: "usuario", label: "Nombre de usuario", kind: "text", required: false },
      { key: "clave", label: "Clave", kind: "secret", required: true },
    ];
    expect(statusOf(() => updateAccessType(admin(), created.id, { fields: withKey }))).toBe(409);
    expect(statusOf(() => updateAccessType(admin(), created.id, { fields: withKind }))).toBe(409);
    const ok = updateAccessType(admin(), created.id, { fields: withLabel });
    expect(ok.applied && ok.accessType.fields[0]?.label).toBe("Nombre de usuario");
  });

  it("rejects removing a field with stored values but allows adding fields and reordering", () => {
    const created = createAccessType(admin(), validInput());
    seedClientValue(created.id, "clave", "secreto");
    const removed: AccessField[] = [{ key: "usuario", label: "Usuario", kind: "text", required: true }];
    expect(statusOf(() => updateAccessType(admin(), created.id, { fields: removed }))).toBe(409);
    const added: AccessField[] = [
      { key: "clave", label: "Clave", kind: "secret", required: true },
      { key: "usuario", label: "Usuario", kind: "text", required: true },
      { key: "pin", label: "PIN", kind: "secret", required: false },
    ];
    const ok = updateAccessType(admin(), created.id, { fields: added });
    expect(ok.applied && ok.accessType.fields.map((f) => f.key)).toEqual(["clave", "usuario", "pin"]);
  });

  it("allows changing keys that have no stored value", () => {
    const created = createAccessType(admin(), validInput());
    const renamed: AccessField[] = [{ key: "login", label: "Login", kind: "text", required: true }];
    const ok = updateAccessType(admin(), created.id, { fields: renamed });
    expect(ok.applied && ok.accessType.fields[0]?.key).toBe("login");
  });

  it("keeps stored values after deactivation", () => {
    const created = createAccessType(admin(), validInput());
    seedClientValue(created.id, "usuario", "persistente");
    deactivateAccessType(admin(), created.id);
    const rows = getDb().prepare("SELECT COUNT(*) AS n FROM clients WHERE credentials IS NOT NULL").get() as { n: number };
    expect(rows.n).toBeGreaterThan(0);
  });
});

describe("audit", () => {
  it("writes entries for create, update and deactivate with the slug and no values", () => {
    const input = validInput({
      slug: "audit-portal",
      name: "Nombre Sensible Unico",
      url: "https://audit.gob.do/secreto-url",
    });
    const created = createAccessType(admin(), input);
    updateAccessType(admin(), created.id, { name: "Otro Nombre Unico", url: "https://audit.gob.do/otra" });
    deactivateAccessType(admin(), created.id);
    const entries = listAudit(100).filter((a) => a.entityId === created.id);
    expect(entries.map((a) => a.action).sort()).toEqual(["access_type.create", "access_type.deactivate", "access_type.update"]);
    for (const entry of entries) {
      expect(entry.detail).toContain("audit-portal");
      expect(entry.detail).not.toContain("Nombre Sensible Unico");
      expect(entry.detail).not.toContain("Otro Nombre Unico");
      expect(entry.detail).not.toContain("secreto-url");
    }
    const update = entries.find((a) => a.action === "access_type.update");
    expect(update?.detail).toContain("name");
    expect(update?.detail).toContain("url");
  });

  it("does not audit failed validations", () => {
    const before = listAudit(500).length;
    statusOf(() => createAccessType(admin(), validInput({ url: "http://x.do" })));
    expect(listAudit(500).length).toBe(before);
  });
});

describe("custom types require at least one field", () => {
  it("rejects creating a custom type with no fields or a missing field list", () => {
    expect(statusOf(() => createAccessType(admin(), validInput({ fields: [] })))).toBe(400);
    expect(messageOf(() => createAccessType(admin(), validInput({ fields: [] })))).toBe(FIELDS_REQUIRED_MESSAGE);
    expect(statusOf(() => createAccessType(admin(), validInput({ fields: undefined })))).toBe(400);
  });

  it("rejects emptying the fields of a custom type", () => {
    const created = createAccessType(admin(), validInput());
    expect(statusOf(() => updateAccessType(admin(), created.id, { fields: [] }))).toBe(400);
    expect(messageOf(() => updateAccessType(admin(), created.id, { fields: [] }))).toBe(FIELDS_REQUIRED_MESSAGE);
    expect(listAccessTypes(admin()).find((t) => t.id === created.id)?.fields).toHaveLength(2);
  });

  it("still lets a typed built-in be renamed with confirmation while keeping zero fields", () => {
    const update = { name: "DGII renombrada" };
    const { token } = issueToken(admin(), builtinId("dgii"), update);
    const result = updateAccessType(admin(), builtinId("dgii"), { ...update, fields: [], confirm: true, confirmToken: token });
    expect(result.applied).toBe(true);
    expect(listAccessTypes(admin()).find((t) => t.id === builtinId("dgii"))?.fields).toEqual([]);
  });

  it("never rejects a legacy fieldless custom row that sends no fields", () => {
    const id = insertFieldlessCustom();
    const off = updateAccessType(admin(), id, { active: false });
    expect(off.applied && off.accessType.active).toBe(false);
    const on = updateAccessType(admin(), id, { active: true });
    expect(on.applied && on.accessType.active).toBe(true);
    const renamed = updateAccessType(admin(), id, { name: "Heredado renombrado" });
    expect(renamed.applied && renamed.accessType.name).toBe("Heredado renombrado");
    expect(statusOf(() => updateAccessType(admin(), id, { fields: [] }))).toBe(400);
  });
});
