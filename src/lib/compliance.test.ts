import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildMessage,
  defaultPeriod,
  displayStatus,
  dueDate,
  formatDate,
  formatDayMonth,
  isValidPeriod,
  monthLabel,
  monthPickerLabel,
  previousPeriods,
  todayIn,
} from "./compliance";
import type { ComplianceCell, ComplianceCells } from "./types";

function cell(overrides: Partial<ComplianceCell>): ComplianceCell {
  return { status: "PENDIENTE", dueDate: "2026-10-20", sentAt: null, markedByEmail: null, reference: null, note: null, updatedAt: null, ...overrides };
}

function cells(overrides: Partial<ComplianceCells> = {}): ComplianceCells {
  return {
    DGII: cell({ dueDate: "2026-10-20" }),
    TSS: cell({ dueDate: "2026-10-03" }),
    INFOTEP: cell({ dueDate: "2026-10-03" }),
    ...overrides,
  };
}

describe("due dates", () => {
  it("falls in the month after the period", () => {
    expect(dueDate("2026-09", "DGII")).toBe("2026-10-20");
    expect(dueDate("2026-09", "TSS")).toBe("2026-10-03");
    expect(dueDate("2026-09", "INFOTEP")).toBe("2026-10-03");
  });

  it("rolls the year in december", () => {
    expect(dueDate("2026-12", "DGII")).toBe("2027-01-20");
    expect(dueDate("2026-12", "TSS")).toBe("2027-01-03");
  });
});

describe("display status", () => {
  it("is pending on the due date and overdue the day after", () => {
    expect(displayStatus("PENDIENTE", "2026-10-20", "2026-10-20")).toBe("PENDIENTE");
    expect(displayStatus("PENDIENTE", "2026-10-20", "2026-10-21")).toBe("VENCIDO");
  });

  it("never marks sent or not applicable cells as overdue", () => {
    expect(displayStatus("ENVIADO", "2026-10-20", "2026-12-01")).toBe("ENVIADO");
    expect(displayStatus("NO_APLICA", "2026-10-20", "2026-12-01")).toBe("NO_APLICA");
  });
});

describe("today in Santo Domingo", () => {
  it("flips at 04:00 UTC, not at UTC midnight", () => {
    expect(todayIn(new Date("2026-10-21T03:59:59Z"))).toBe("2026-10-20");
    expect(todayIn(new Date("2026-10-21T04:00:00Z"))).toBe("2026-10-21");
    expect(todayIn(new Date("2026-10-20T12:00:00Z"))).toBe("2026-10-20");
  });

  it("derives the overdue boundary from the pinned clock", () => {
    const due = dueDate("2026-09", "DGII");
    expect(displayStatus("PENDIENTE", due, todayIn(new Date("2026-10-21T03:59:59Z")))).toBe("PENDIENTE");
    expect(displayStatus("PENDIENTE", due, todayIn(new Date("2026-10-21T04:00:00Z")))).toBe("VENCIDO");
  });
});

describe("default period", () => {
  it("is the previous calendar month in Santo Domingo", () => {
    expect(defaultPeriod(new Date("2026-10-14T15:00:00Z"))).toBe("2026-09");
    expect(defaultPeriod(new Date("2026-11-01T03:00:00Z"))).toBe("2026-09");
    expect(defaultPeriod(new Date("2026-11-01T04:00:00Z"))).toBe("2026-10");
    expect(defaultPeriod(new Date("2027-01-15T15:00:00Z"))).toBe("2026-12");
  });
});

describe("period validation", () => {
  it("accepts well formed periods in range", () => {
    for (const ok of ["2020-01", "2026-09", "2026-12", "2099-12"]) expect(isValidPeriod(ok)).toBe(true);
  });

  it("rejects everything else", () => {
    for (const bad of ["2026-00", "2026-13", "2026-1", "26-10", "2026-10-01", " 2026-10", "2026-10\n", "2019-12", "2100-01", "", "abc"]) {
      expect(isValidPeriod(bad)).toBe(false);
    }
    expect(isValidPeriod(202610 as unknown as string)).toBe(false);
  });
});

describe("previous periods", () => {
  it("lists newest first and crosses the year boundary", () => {
    expect(previousPeriods("2026-01", 3)).toEqual(["2026-01", "2025-12", "2025-11"]);
    expect(previousPeriods("2026-09", 1)).toEqual(["2026-09"]);
  });
});

describe("labels", () => {
  it("names the month in spanish without Intl", () => {
    expect(monthLabel("2026-09")).toBe("septiembre de 2026");
    expect(monthLabel("2026-01")).toBe("enero de 2026");
  });

  it("formats dd/mm from the iso string", () => {
    expect(formatDayMonth("2026-10-03")).toBe("03/10");
    expect(formatDayMonth("2026-10-12")).toBe("12/10");
  });

  it("formats the full date and the picker label", () => {
    expect(formatDate("2026-10-20")).toBe("20/10/2026");
    expect(monthPickerLabel("2026-09")).toBe("septiembre 2026");
  });
});

describe("message builder", () => {
  it("builds the status summary", () => {
    const message = buildMessage({
      name: "Ejemplo S.R.L.",
      period: "2026-09",
      today: "2026-10-14",
      cells: cells({ DGII: cell({ status: "ENVIADO", sentAt: "2026-10-12" }), TSS: cell({ status: "VENCIDO", dueDate: "2026-10-03" }) }),
    });
    expect(message).toBe("Hola Ejemplo S.R.L., en septiembre de 2026: DGII declarado el 12/10, TSS vencido (venció el 03/10), INFOTEP pendiente.");
  });

  it("covers pending, not applicable and sent TSS", () => {
    const message = buildMessage({
      name: "Ejemplo S.R.L.",
      period: "2026-09",
      today: "2026-10-02",
      cells: cells({ INFOTEP: cell({ status: "NO_APLICA" }), TSS: cell({ status: "ENVIADO", sentAt: "2026-10-01" }) }),
    });
    expect(message).toBe("Hola Ejemplo S.R.L., en septiembre de 2026: DGII pendiente, TSS enviado el 01/10, INFOTEP no aplica.");
  });

  it("never leaks the reference, note or marker email", () => {
    const message = buildMessage({
      name: "Ejemplo S.R.L.",
      period: "2026-09",
      today: "2026-10-14",
      cells: cells({ DGII: cell({ status: "ENVIADO", sentAt: "2026-10-12", reference: "REF-998877", note: "nota interna secreta", markedByEmail: "contador@accountai.test" }) }),
    });
    for (const secret of ["REF-998877", "nota interna secreta", "contador@accountai.test"]) expect(message).not.toContain(secret);
  });

  it("collapses control characters and truncates long names", () => {
    const message = buildMessage({ name: `Acme\n\tHijos\u0000   ${"x".repeat(200)}`, period: "2026-09", today: "2026-10-14", cells: cells() });
    const name = message.slice("Hola ".length, message.indexOf(", en "));
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.startsWith("Acme Hijos x")).toBe(true);
    expect(name).not.toMatch(/[\u0000-\u001f]/);
  });
});

describe("config containment", () => {
  function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(full);
      return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [full] : [];
    });
  }

  const files = sourceFiles(path.resolve(__dirname, ".."));

  it("keeps due days only in complianceConfig", () => {
    const offenders = files.filter((file) => {
      if (file.endsWith("complianceConfig.ts")) return false;
      const text = fs.readFileSync(file, "utf8");
      return /(INFOTEP_DUE_DAY|DGII_DUE_DAY|TSS_DUE_DAY)/.test(text) || /(DGII|TSS|INFOTEP)\W{0,12}\b(3|20)\b/.test(text);
    });
    expect(offenders).toEqual([]);
  });

  it("keeps compliance modules free of network, env and foreign hosts", () => {
    const modules = ["complianceConfig.ts", "compliance.ts", "contactLinks.ts", "complianceService.ts"]
      .map((name) => path.resolve(__dirname, name))
      .filter((file) => fs.existsSync(file));
    for (const file of modules) {
      const text = fs.readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/fetch\(/);
      expect(text, file).not.toMatch(/process\.env/);
      expect(text.replaceAll("https://wa.me/", ""), file).not.toMatch(/https?:\/\//);
    }
  });
});
