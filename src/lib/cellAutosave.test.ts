import { describe, expect, it } from "vitest";
import { createCellAutosave, describeLoss, type CellState, type SaveFn } from "./cellAutosave";
import type { ComplianceWriteInput } from "./types";

const TODAY = "2026-10-16";
const PERIOD = "2026-09";

function pending(): CellState {
  return { status: "PENDIENTE", sentAt: null, reference: null, note: null };
}

function sent(extra: Partial<CellState> = {}): CellState {
  return { status: "ENVIADO", sentAt: "2026-10-02", reference: null, note: null, ...extra };
}

function setup(initial: CellState, save?: SaveFn) {
  const calls: ComplianceWriteInput[] = [];
  const fn: SaveFn =
    save ??
    (async (input) => {
      calls.push(input);
    });
  const wrapped: SaveFn = async (input) => {
    if (save) calls.push(input);
    return fn(input);
  };
  const autosave = createCellAutosave({ save: wrapped, initial, period: PERIOD, obligation: "TSS", today: TODAY });
  return { autosave, calls };
}

function deferred() {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("describeLoss", () => {
  it("names what the server would clear", () => {
    expect(describeLoss(sent({ reference: "ABC-1", note: "n" }), "PENDIENTE")).toBe("la referencia y la nota");
    expect(describeLoss(sent({ reference: "ABC-1" }), "PENDIENTE")).toBe("la referencia");
    expect(describeLoss(sent({ note: "n" }), "PENDIENTE")).toBe("la nota");
    expect(describeLoss(sent({ reference: "ABC-1", note: "n" }), "NO_APLICA")).toBe("la referencia");
  });
  it("returns nothing when nothing would be lost", () => {
    expect(describeLoss(sent(), "PENDIENTE")).toBeNull();
    expect(describeLoss(sent({ note: "n" }), "NO_APLICA")).toBeNull();
    expect(describeLoss(pending(), "ENVIADO")).toBeNull();
    expect(describeLoss(sent({ reference: "R", note: "n" }), "ENVIADO")).toBeNull();
  });
});

describe("createCellAutosave status changes", () => {
  it("sends Enviado with today's date and nothing else from a pending cell", async () => {
    const { autosave, calls } = setup(pending());
    const result = await autosave.setStatus("ENVIADO");
    expect(result).toEqual({ ok: true });
    expect(calls).toEqual([{ period: PERIOD, obligation: "TSS", status: "ENVIADO", sentAt: TODAY }]);
    expect(autosave.confirmed().status).toBe("ENVIADO");
    expect(autosave.confirmed().sentAt).toBe(TODAY);
  });

  it("keeps the stored date, reference and note when moving back to Enviado", async () => {
    const { autosave, calls } = setup({ status: "NO_APLICA", sentAt: null, reference: null, note: "nota" });
    await autosave.setStatus("ENVIADO");
    expect(calls[0]).toEqual({ period: PERIOD, obligation: "TSS", status: "ENVIADO", sentAt: TODAY, note: "nota" });
  });

  it("sends No aplica without date or reference and keeps the note", async () => {
    const { autosave, calls } = setup(sent({ reference: "R1", note: "n1" }));
    await autosave.setStatus("NO_APLICA");
    expect(calls).toEqual([{ period: PERIOD, obligation: "TSS", status: "NO_APLICA", note: "n1" }]);
    expect(autosave.confirmed()).toEqual({ status: "NO_APLICA", sentAt: null, reference: null, note: "n1" });
  });

  it("sends only the status for Pendiente and clears the local state", async () => {
    const { autosave, calls } = setup(sent({ reference: "R1", note: "n1" }));
    await autosave.setStatus("PENDIENTE");
    expect(calls).toEqual([{ period: PERIOD, obligation: "TSS", status: "PENDIENTE" }]);
    expect(autosave.confirmed()).toEqual(pending());
  });

  it("sends nothing when the status is already the confirmed one", async () => {
    const { autosave, calls } = setup(sent());
    expect(await autosave.setStatus("ENVIADO")).toEqual({ ok: true, unchanged: true });
    expect(calls).toHaveLength(0);
  });

  it("rolls back to the confirmed state and reports the server message on failure", async () => {
    const { autosave } = setup(pending(), async () => {
      throw new Error("X");
    });
    expect(await autosave.setStatus("ENVIADO")).toEqual({ ok: false, error: "X" });
    expect(autosave.confirmed()).toEqual(pending());
  });

  it("uses a generic message when the failure is not an Error", async () => {
    const { autosave } = setup(pending(), () => Promise.reject("boom"));
    expect(await autosave.setStatus("ENVIADO")).toEqual({ ok: false, error: "Servicio no disponible. Intente de nuevo." });
  });
});

describe("createCellAutosave field saves", () => {
  it("saves a reference on an Enviado cell with the full state", async () => {
    const { autosave, calls } = setup(sent());
    expect(await autosave.setField("reference", "ABC-1")).toEqual({ ok: true });
    expect(calls).toEqual([{ period: PERIOD, obligation: "TSS", status: "ENVIADO", sentAt: "2026-10-02", reference: "ABC-1" }]);
    expect(autosave.confirmed().reference).toBe("ABC-1");
  });

  it("saves a note on a No aplica cell", async () => {
    const { autosave, calls } = setup({ status: "NO_APLICA", sentAt: null, reference: null, note: null });
    await autosave.setField("note", "sin empleados");
    expect(calls).toEqual([{ period: PERIOD, obligation: "TSS", status: "NO_APLICA", note: "sin empleados" }]);
  });

  it("clears a field by sending the state without it", async () => {
    const { autosave, calls } = setup(sent({ reference: "R1", note: "n" }));
    await autosave.setField("reference", "  ");
    expect(calls[0]).toEqual({ period: PERIOD, obligation: "TSS", status: "ENVIADO", sentAt: "2026-10-02", note: "n" });
    expect(autosave.confirmed().reference).toBeNull();
  });

  it("sends nothing when the value did not change", async () => {
    const { autosave, calls } = setup(sent({ reference: "R1" }));
    expect(await autosave.setField("reference", "R1")).toEqual({ ok: true, unchanged: true });
    expect(await autosave.setField("note", "")).toEqual({ ok: true, unchanged: true });
    expect(calls).toHaveLength(0);
  });

  it("ignores a date outside the period start and today", async () => {
    const { autosave, calls } = setup(sent());
    expect(await autosave.setField("sentAt", "2026-08-31")).toEqual({ ok: true, unchanged: true });
    expect(await autosave.setField("sentAt", "2026-10-17")).toEqual({ ok: true, unchanged: true });
    expect(await autosave.setField("sentAt", "nope")).toEqual({ ok: true, unchanged: true });
    expect(calls).toHaveLength(0);
    expect(await autosave.setField("sentAt", "2026-09-30")).toEqual({ ok: true });
    expect(calls[0].sentAt).toBe("2026-09-30");
  });

  it("refuses fields that the current status does not have", async () => {
    const pendingSave = setup(pending());
    expect(await pendingSave.autosave.setField("reference", "R")).toEqual({ ok: true, unchanged: true });
    const notApplicable = setup({ status: "NO_APLICA", sentAt: null, reference: null, note: null });
    expect(await notApplicable.autosave.setField("reference", "R")).toEqual({ ok: true, unchanged: true });
    expect(await notApplicable.autosave.setField("sentAt", "2026-10-01")).toEqual({ ok: true, unchanged: true });
    expect(pendingSave.calls).toHaveLength(0);
    expect(notApplicable.calls).toHaveLength(0);
  });

  it("rolls back only the failed field", async () => {
    const { autosave } = setup(sent({ note: "n" }), async () => {
      throw new Error("Referencia inválida");
    });
    expect(await autosave.setField("reference", "bad")).toEqual({ ok: false, error: "Referencia inválida" });
    expect(autosave.confirmed()).toEqual(sent({ note: "n" }));
  });
});

describe("createCellAutosave ordering", () => {
  it("allows one request at a time and runs a status click after a field save with the latest state", async () => {
    const first = deferred();
    const seen: ComplianceWriteInput[] = [];
    let call = 0;
    const { autosave } = setup(sent(), async (input) => {
      seen.push(input);
      call += 1;
      if (call === 1) await first.promise;
    });
    const field = autosave.setField("reference", "ABC-1");
    const status = autosave.setStatus("NO_APLICA");
    await Promise.resolve();
    expect(seen).toHaveLength(1);
    expect(autosave.busy()).toBe(true);
    first.resolve();
    await field;
    await status;
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual({ period: PERIOD, obligation: "TSS", status: "NO_APLICA" });
    expect(autosave.confirmed().status).toBe("NO_APLICA");
    expect(autosave.busy()).toBe(false);
  });

  it("drops a queued status change that became the confirmed state by then", async () => {
    const gate = deferred();
    const seen: ComplianceWriteInput[] = [];
    const { autosave } = setup(pending(), async (input) => {
      seen.push(input);
      await gate.promise;
    });
    const a = autosave.setStatus("ENVIADO");
    const b = autosave.setStatus("ENVIADO");
    gate.resolve();
    await a;
    expect(await b).toEqual({ ok: true, unchanged: true });
    expect(seen).toHaveLength(1);
  });

  it("flush resolves after every queued request finished", async () => {
    const gate = deferred();
    const { autosave } = setup(sent(), async () => {
      await gate.promise;
    });
    void autosave.setField("note", "a");
    let flushed = false;
    const flush = autosave.flush().then(() => {
      flushed = true;
    });
    await Promise.resolve();
    expect(flushed).toBe(false);
    gate.resolve();
    await flush;
    expect(flushed).toBe(true);
  });

  it("reports whether anything was saved since the start", async () => {
    const { autosave } = setup(pending());
    expect(autosave.dirty()).toBe(false);
    await autosave.setStatus("PENDIENTE");
    expect(autosave.dirty()).toBe(false);
    await autosave.setStatus("ENVIADO");
    expect(autosave.dirty()).toBe(true);
  });

  it("ignores a response that is not the latest request", async () => {
    const slow = deferred();
    const calls: string[] = [];
    const autosave = createCellAutosave({
      save: async (input) => {
        calls.push(input.status);
        if (input.status === "ENVIADO") await slow.promise;
      },
      initial: pending(),
      period: PERIOD,
      obligation: "TSS",
      today: TODAY,
      serialize: false,
    });
    const first = autosave.setStatus("ENVIADO");
    const second = autosave.setStatus("NO_APLICA");
    await second;
    slow.resolve();
    expect(await first).toEqual({ ok: true, stale: true });
    expect(autosave.confirmed().status).toBe("NO_APLICA");
    expect(calls).toEqual(["ENVIADO", "NO_APLICA"]);
  });
});
