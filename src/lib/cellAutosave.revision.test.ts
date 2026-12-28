import { describe, expect, it } from "vitest";
import { createCellAutosave, type CellState, type SaveFn } from "./cellAutosave";
import type { ComplianceWriteInput } from "./types";

const TODAY = "2026-10-16";
const PERIOD = "2026-09";

function sent(extra: Partial<CellState> = {}): CellState {
  return { status: "ENVIADO", sentAt: "2026-10-02", reference: null, note: null, ...extra };
}

function setup(initial: CellState) {
  const calls: ComplianceWriteInput[] = [];
  const save: SaveFn = async (input) => {
    calls.push(input);
  };
  const autosave = createCellAutosave({ save, initial, period: PERIOD, obligation: "TSS", today: TODAY });
  return { autosave, calls };
}

describe("createCellAutosave sentAt calendar validation", () => {
  it("ignores dates that do not exist on the calendar", async () => {
    const { autosave, calls } = setup(sent());
    expect(await autosave.setField("sentAt", "2026-09-31")).toEqual({ ok: true, unchanged: true });
    expect(await autosave.setField("sentAt", "2026-10-00")).toEqual({ ok: true, unchanged: true });
    expect(await autosave.setField("sentAt", "2026-10-32")).toEqual({ ok: true, unchanged: true });
    expect(calls).toHaveLength(0);
    expect(autosave.confirmed().sentAt).toBe("2026-10-02");
  });

  it("still saves an existing date inside the allowed range", async () => {
    const { autosave, calls } = setup(sent());
    expect(await autosave.setField("sentAt", "2026-09-30")).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sentAt).toBe("2026-09-30");
  });
});
