import { describe, expect, it } from "vitest";
import { sampleClient } from "../../test/fixtures";
import { createUser, listUsers } from "./auth";
import { createClient, deleteClient, ServiceError, updateClient } from "./clientService";
import { getBoardFor, getHistoryFor, getMessageFor, prepareSend, setCellAs } from "./complianceService";
import { getDb } from "./db";
import { emptyClientInput } from "./types";
import type { ClientInput, ClientStatus, SessionUser } from "./types";

const NOW = new Date("2026-10-14T15:00:00Z");

let counter = 0;

function admin(): SessionUser {
  const user = listUsers().find((u) => u.email === "admin@test.do");
  if (!user) throw new Error("seed admin missing");
  return user;
}

function accountant(options: Parameters<typeof createUser>[4] = {}): SessionUser {
  counter += 1;
  return createUser(`comp${counter}@test.do`, `Comp ${counter}`, "accountant", "temporary-pass-1", { mustChangePassword: false, ...options });
}

interface NewClient {
  id: string;
  input: ClientInput;
}

function newClient(options: { name?: string; status?: ClientStatus; phones?: string[]; emails?: string[] } = {}): NewClient {
  counter += 1;
  const company = { ...emptyClientInput().company, phones: options.phones ?? [], emails: options.emails ?? [] };
  const input = sampleClient({
    rnc: `00300${String(counter).padStart(6, "0")}`,
    name: options.name ?? `Compliance Client ${counter}`,
    status: options.status ?? "ACTIVO",
    company,
  });
  return { id: createClient(input).id, input };
}

function statusOf(fn: () => unknown): number | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof ServiceError ? error.status : -1;
  }
  return undefined;
}

const valid = { period: "2026-09", obligation: "DGII", status: "ENVIADO", sentAt: "2026-10-12" };

function rows(clientId: string): {
  period: string;
  obligation: string;
  status: string;
  sent_at: string | null;
  reference: string | null;
  note: string | null;
  marked_by_email: string | null;
  updated_at: string;
}[] {
  return getDb()
    .prepare("SELECT period, obligation, status, sent_at, reference, note, marked_by_email, updated_at FROM compliance_records WHERE client_id = ? ORDER BY period, obligation")
    .all(clientId) as never;
}

describe("setCellAs", () => {
  it("upserts one row per cell and keeps the latest values", () => {
    const { id } = newClient();
    const first = setCellAs(admin(), id, { ...valid, reference: "REF-1" }, NOW);
    expect(first.cell.status).toBe("ENVIADO");
    expect(first.previousStatus).toBe("PENDIENTE");
    const second = setCellAs(admin(), id, { ...valid, reference: "REF-2", note: "segunda" }, NOW);
    expect(second.previousStatus).toBe("ENVIADO");
    const stored = rows(id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ reference: "REF-2", note: "segunda", sent_at: "2026-10-12", marked_by_email: "admin@test.do" });
    expect(stored[0]!.updated_at >= first.cell.updatedAt!).toBe(true);
  });

  it("returns the cell with period, obligation and due date", () => {
    const { id } = newClient();
    const { cell } = setCellAs(admin(), id, valid, NOW);
    expect(cell).toMatchObject({ period: "2026-09", obligation: "DGII", status: "ENVIADO", dueDate: "2026-10-20", sentAt: "2026-10-12", markedByEmail: "admin@test.do" });
  });

  it("defaults the sent date to today in Santo Domingo", () => {
    const { id } = newClient();
    const late = new Date("2026-10-21T03:59:59Z");
    expect(setCellAs(admin(), id, { period: "2026-09", obligation: "TSS", status: "ENVIADO" }, late).cell.sentAt).toBe("2026-10-20");
  });

  it("validates period, obligation and status strictly", () => {
    const { id } = newClient();
    const bad: Record<string, unknown>[] = [
      { ...valid, period: "2026-13" },
      { ...valid, period: "2026-1" },
      { ...valid, period: " 2026-09" },
      { ...valid, period: "2019-12" },
      { ...valid, period: 202609 },
      { ...valid, obligation: "dgii" },
      { ...valid, obligation: " DGII" },
      { ...valid, obligation: "IT-1" },
      { ...valid, obligation: "" },
      { ...valid, status: "VENCIDO" },
      { ...valid, status: "enviado" },
      { ...valid, status: "" },
      { ...valid, status: 1 },
      { ...valid, status: null },
    ];
    for (const body of bad)
      expect(
        statusOf(() => setCellAs(admin(), id, body, NOW)),
        JSON.stringify(body),
      ).toBe(400);
    expect(rows(id)).toHaveLength(0);
  });

  it("rejects future periods and accepts the current month", () => {
    const { id } = newClient();
    expect(statusOf(() => setCellAs(admin(), id, { ...valid, period: "2026-11", sentAt: undefined }, NOW))).toBe(400);
    expect(statusOf(() => setCellAs(admin(), id, { ...valid, period: "2026-10", sentAt: undefined }, NOW))).toBeUndefined();
  });

  it("applies the field rules per status", () => {
    const { id } = newClient();
    const enviado = (extra: Record<string, unknown>) => ({ period: "2026-09", obligation: "TSS", status: "ENVIADO", ...extra });
    const rejected: Record<string, unknown>[] = [
      enviado({ sentAt: "2026-02-30" }),
      enviado({ sentAt: "2026-10-15" }),
      enviado({ sentAt: "2026-08-31" }),
      enviado({ sentAt: 20261012 }),
      enviado({ sentAt: "20261012" }),
      enviado({ reference: "x".repeat(61) }),
      enviado({ note: "x".repeat(501) }),
      enviado({ reference: "AB\u0000CD" }),
      enviado({ reference: "AB\nCD" }),
      enviado({ note: "bell\u0007" }),
      enviado({ note: 5 }),
      enviado({ reference: 5 }),
      { period: "2026-09", obligation: "TSS", status: "NO_APLICA", reference: "R" },
      { period: "2026-09", obligation: "TSS", status: "NO_APLICA", sentAt: "2026-10-01" },
      { period: "2026-09", obligation: "TSS", status: "PENDIENTE", note: "n" },
      { period: "2026-09", obligation: "TSS", status: "PENDIENTE", reference: "r" },
      { period: "2026-09", obligation: "TSS", status: "PENDIENTE", sentAt: "2026-10-01" },
    ];
    for (const body of rejected)
      expect(
        statusOf(() => setCellAs(admin(), id, body, NOW)),
        JSON.stringify(body),
      ).toBe(400);
    expect(statusOf(() => setCellAs(admin(), id, enviado({ reference: "x".repeat(60), note: "línea1\nlínea2\tok".padEnd(500, "y") }), NOW))).toBeUndefined();
    expect(statusOf(() => setCellAs(admin(), id, { period: "2026-09", obligation: "TSS", status: "NO_APLICA", note: "no tiene empleados" }, NOW))).toBeUndefined();
  });

  it("clears sent date, reference and note when moving back to pending", () => {
    const { id } = newClient();
    setCellAs(admin(), id, { ...valid, reference: "R", note: "n" }, NOW);
    setCellAs(admin(), id, { period: "2026-09", obligation: "DGII", status: "PENDIENTE" }, NOW);
    expect(rows(id)[0]).toMatchObject({ status: "PENDIENTE", sent_at: null, reference: null, note: null });
  });

  it("rejects bodies that are not plain objects", () => {
    const { id } = newClient();
    for (const body of [[], null, "x", 42, undefined]) expect(statusOf(() => setCellAs(admin(), id, body, NOW))).toBe(400);
  });

  it("ignores extra keys and takes the client from the argument and the marker from the session", () => {
    const { id } = newClient();
    const other = newClient();
    const body = JSON.parse(
      `{"period":"2026-09","obligation":"DGII","status":"ENVIADO","sentAt":"2026-10-12","clientId":"${other.id}","markedByEmail":"evil@x.do","updatedAt":"1999-01-01","__proto__":{"status":"NO_APLICA"},"constructor":{"x":1}}`,
    );
    setCellAs(admin(), id, body, NOW);
    expect(rows(other.id)).toHaveLength(0);
    expect(rows(id)[0]).toMatchObject({ status: "ENVIADO", marked_by_email: "admin@test.do" });
    expect(rows(id)[0]!.updated_at).not.toBe("1999-01-01");
  });

  it("checks permission before visibility, visibility before existence, then inactive", () => {
    const { id } = newClient();
    const inactive = newClient({ status: "INACTIVO" });
    const noEdit = accountant({ allClients: true, permissions: { editClients: false } });
    expect(statusOf(() => setCellAs(noEdit, id, valid, NOW))).toBe(403);
    expect(statusOf(() => setCellAs(noEdit, "ghost", valid, NOW))).toBe(403);
    const assigned = accountant({ clientIds: [id] });
    const stranger = newClient();
    expect(statusOf(() => setCellAs(assigned, stranger.id, valid, NOW))).toBe(404);
    expect(statusOf(() => setCellAs(admin(), "ghost", valid, NOW))).toBe(404);
    expect(statusOf(() => setCellAs(admin(), inactive.id, valid, NOW))).toBe(409);
    expect(rows(inactive.id)).toHaveLength(0);
  });
});

describe("getBoardFor", () => {
  function trio(): { ids: string[]; viewer: SessionUser } {
    const a = newClient({ name: "Zeta Alfa" });
    const b = newClient({ name: "Zeta Beta" });
    const c = newClient({ name: "Zeta Gamma" });
    return { ids: [a.id, b.id, c.id], viewer: accountant({ clientIds: [a.id, b.id, c.id] }) };
  }

  it("lists visible active clients sorted by name with summary counts", () => {
    const { ids, viewer } = trio();
    setCellAs(admin(), ids[0]!, { ...valid, obligation: "DGII" }, NOW);
    setCellAs(admin(), ids[2]!, { period: "2026-09", obligation: "INFOTEP", status: "NO_APLICA" }, NOW);
    const board = getBoardFor(viewer, undefined, NOW);
    expect(board.period).toBe("2026-09");
    expect(board.today).toBe("2026-10-14");
    expect(board.obligations).toEqual([
      { id: "DGII", label: "DGII", dueDate: "2026-10-20" },
      { id: "TSS", label: "TSS", dueDate: "2026-10-03" },
      { id: "INFOTEP", label: "INFOTEP", dueDate: "2026-10-03" },
    ]);
    expect(board.rows.map((r) => r.name)).toEqual(["Zeta Alfa", "Zeta Beta", "Zeta Gamma"]);
    expect(board.rows[0]!.cells.DGII.status).toBe("ENVIADO");
    expect(board.rows[1]!.cells.DGII.status).toBe("PENDIENTE");
    expect(board.rows[1]!.cells.TSS.status).toBe("VENCIDO");
    expect(board.rows[2]!.cells.INFOTEP.status).toBe("NO_APLICA");
    expect(board.summary).toEqual({ clients: 3, done: 1, pending: 2, overdue: 5, notApplicable: 1 });
  });

  it("gives implicit pending cells with null details to clients without rows", () => {
    const { viewer } = trio();
    const cell = getBoardFor(viewer, "2026-09", NOW).rows[0]!.cells.DGII;
    expect(cell).toEqual({ status: "PENDIENTE", dueDate: "2026-10-20", sentAt: null, markedByEmail: null, reference: null, note: null, updatedAt: null });
  });

  it("counts all not applicable clients as neither pending nor overdue", () => {
    const solo = newClient({ name: "Solo NoAplica" });
    for (const obligation of ["DGII", "TSS", "INFOTEP"]) setCellAs(admin(), solo.id, { period: "2026-09", obligation, status: "NO_APLICA" }, NOW);
    const board = getBoardFor(accountant({ clientIds: [solo.id] }), "2026-09", NOW);
    expect(board.summary).toEqual({ clients: 1, done: 0, pending: 0, overdue: 0, notApplicable: 3 });
  });

  it("validates the period and shows only assigned clients", () => {
    const { viewer } = trio();
    for (const period of ["abc", "2026-13", "2026-09-01", "2100-01"])
      expect(
        statusOf(() => getBoardFor(viewer, period, NOW)),
        period,
      ).toBe(400);
    const none = accountant();
    expect(getBoardFor(none, "2026-09", NOW).rows).toEqual([]);
    expect(getBoardFor(admin(), "2026-09", NOW).rows.length).toBeGreaterThanOrEqual(3);
  });

  it("hides inactive clients and brings them back unchanged", () => {
    const live = newClient({ name: "Zeta Live" });
    const off = newClient({ name: "Zeta Off" });
    setCellAs(admin(), off.id, valid, NOW);
    const viewer = accountant({ clientIds: [live.id, off.id] });
    expect(getBoardFor(viewer, "2026-09", NOW).rows.map((r) => r.name)).toEqual(["Zeta Live", "Zeta Off"]);
    updateClient(off.id, { ...off.input, status: "INACTIVO" });
    const hidden = getBoardFor(viewer, "2026-09", NOW);
    expect(hidden.rows.map((r) => r.name)).toEqual(["Zeta Live"]);
    expect(hidden.summary.clients).toBe(1);
    updateClient(off.id, { ...off.input, status: "ACTIVO" });
    expect(getBoardFor(viewer, "2026-09", NOW).rows[1]!.cells.DGII.status).toBe("ENVIADO");
  });

  it("treats PENDIENTE_DGII clients as active", () => {
    const pending = newClient({ name: "Zeta Pend", status: "PENDIENTE_DGII" });
    expect(getBoardFor(accountant({ clientIds: [pending.id] }), "2026-09", NOW).rows).toHaveLength(1);
  });
});

describe("getHistoryFor", () => {
  it("returns the requested months newest first ending at the default period", () => {
    const { id } = newClient();
    setCellAs(admin(), id, { period: "2026-08", obligation: "TSS", status: "NO_APLICA" }, NOW);
    const history = getHistoryFor(admin(), id, "3", NOW);
    expect(history.today).toBe("2026-10-14");
    expect(history.periods.map((p) => p.period)).toEqual(["2026-09", "2026-08", "2026-07"]);
    expect(history.periods[1]!.cells.TSS.status).toBe("NO_APLICA");
    expect(history.periods[0]!.cells.TSS.status).toBe("VENCIDO");
  });

  it("crosses the year boundary and defaults to twelve months", () => {
    const { id } = newClient();
    expect(getHistoryFor(admin(), id, "3", new Date("2027-02-10T15:00:00Z")).periods.map((p) => p.period)).toEqual(["2027-01", "2026-12", "2026-11"]);
    expect(getHistoryFor(admin(), id, null, NOW).periods).toHaveLength(12);
    expect(getHistoryFor(admin(), id, "24", NOW).periods).toHaveLength(24);
  });

  it("rejects bad month counts", () => {
    const { id } = newClient();
    for (const months of ["0", "25", "1.5", "abc", "", "-1", "1e1"])
      expect(
        statusOf(() => getHistoryFor(admin(), id, months, NOW)),
        months,
      ).toBe(400);
  });

  it("is readable for inactive clients and hidden from unassigned accountants", () => {
    const off = newClient({ status: "INACTIVO" });
    expect(getHistoryFor(admin(), off.id, "1", NOW).periods).toHaveLength(1);
    expect(statusOf(() => getHistoryFor(accountant(), off.id, "1", NOW))).toBe(404);
    expect(statusOf(() => getHistoryFor(admin(), "ghost", "1", NOW))).toBe(404);
  });
});

describe("getMessageFor", () => {
  it("summarizes the month with overdue and pending items", () => {
    const { id } = newClient({ name: "Ejemplo S.R.L." });
    setCellAs(admin(), id, valid, NOW);
    expect(getMessageFor(admin(), id, "2026-09", NOW).message).toBe(
      "Hola Ejemplo S.R.L., en septiembre de 2026: DGII declarado el 12/10, TSS vencido (venció el 03/10), INFOTEP vencido (venció el 03/10).",
    );
    const early = new Date("2026-10-02T15:00:00Z");
    const fresh = newClient({ name: "Ejemplo S.R.L." });
    setCellAs(admin(), fresh.id, { ...valid, sentAt: "2026-10-01" }, early);
    expect(getMessageFor(admin(), fresh.id, "2026-09", early).message).toBe(
      "Hola Ejemplo S.R.L., en septiembre de 2026: DGII declarado el 01/10, TSS pendiente, INFOTEP pendiente.",
    );
  });

  it("never exposes credentials, rnc, references or notes anywhere in the result", () => {
    const { id, input } = newClient({ phones: ["(809) 555-0192"], emails: ["cliente@empresa.do"] });
    setCellAs(admin(), id, { ...valid, reference: "REF-998877", note: "nota interna secreta" }, NOW);
    const text = JSON.stringify(getMessageFor(admin(), id, "2026-09", NOW));
    for (const secret of [input.credentials.dgii.password, input.rnc, input.rnc.replace(/\D/g, ""), "REF-998877", "nota interna secreta"]) expect(text).not.toContain(secret);
  });

  it("builds whatsapp and email links from the contacts and filters bad ones", () => {
    const { id } = newClient({
      phones: ["(809) 555-0192", "809.555.0192", "829-555-0144", "555-0192", "abc"],
      emails: ["cliente@empresa.do", "a@b.do,evil@x.do", "a@b.do?bcc=x@y.do", "cliente@empresa.do"],
    });
    const result = getMessageFor(admin(), id, "2026-09", NOW);
    expect(result.whatsapp.map((w) => w.url.split("?")[0])).toEqual(["https://wa.me/18095550192", "https://wa.me/18295550144"]);
    expect(result.skippedPhones).toBe(2);
    expect(result.email).toHaveLength(1);
    expect(result.email[0]!.address).toBe("cliente@empresa.do");
    expect(result.email[0]!.url.startsWith("mailto:cliente@empresa.do?subject=Estado%20de%20obligaciones%20fiscales%20-%20septiembre%20de%202026&body=")).toBe(true);
    expect(new URL(result.whatsapp[0]!.url).searchParams.get("text")).toBe(result.message);
  });

  it("still returns the message when there are no contacts", () => {
    const { id } = newClient();
    const result = getMessageFor(admin(), id, "2026-09", NOW);
    expect(result.whatsapp).toEqual([]);
    expect(result.email).toEqual([]);
    expect(result.skippedPhones).toBe(0);
    expect(result.message).toContain("septiembre de 2026");
  });

  it("requires a valid period and a visible client", () => {
    const { id } = newClient();
    for (const period of [null, "", "abc", "2026-13"])
      expect(
        statusOf(() => getMessageFor(admin(), id, period, NOW)),
        String(period),
      ).toBe(400);
    expect(statusOf(() => getMessageFor(accountant(), id, "2026-09", NOW))).toBe(404);
    expect(statusOf(() => getMessageFor(admin(), "ghost", "2026-09", NOW))).toBe(404);
  });
});

describe("prepareSend", () => {
  it("accepts a valid body", () => {
    const { id } = newClient();
    expect(prepareSend(admin(), id, { period: "2026-09", channel: "whatsapp" })).toEqual({ period: "2026-09", channel: "whatsapp" });
    expect(prepareSend(admin(), id, { period: "2026-09", channel: "email" }).channel).toBe("email");
  });

  it("rejects bad channels, periods and bodies", () => {
    const { id } = newClient();
    const bad: unknown[] = [
      { period: "2026-09", channel: "sms" },
      { period: "2026-09", channel: "WHATSAPP" },
      { period: "2026-09", channel: "" },
      { period: "2026-09" },
      { period: "2026-09", channel: 1 },
      { period: "bad", channel: "email" },
      [],
      null,
      "x",
    ];
    for (const body of bad)
      expect(
        statusOf(() => prepareSend(admin(), id, body)),
        JSON.stringify(body),
      ).toBe(400);
  });

  it("enforces permission, visibility and active status", () => {
    const { id } = newClient();
    const off = newClient({ status: "INACTIVO" });
    const body = { period: "2026-09", channel: "email" };
    expect(statusOf(() => prepareSend(accountant({ allClients: true, permissions: { editClients: false } }), id, body))).toBe(403);
    expect(statusOf(() => prepareSend(accountant(), id, body))).toBe(404);
    expect(statusOf(() => prepareSend(admin(), off.id, body))).toBe(409);
  });
});

describe("client deletion", () => {
  it("removes the compliance rows with the client", () => {
    const { id } = newClient();
    setCellAs(admin(), id, valid, NOW);
    expect(rows(id)).toHaveLength(1);
    deleteClient(id);
    expect(rows(id)).toHaveLength(0);
  });
});
