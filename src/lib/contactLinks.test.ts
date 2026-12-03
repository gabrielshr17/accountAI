import { describe, expect, it } from "vitest";
import { buildMessage } from "./compliance";
import { isValidEmail, mailtoUrl, normalizePhone, normalizePhones, whatsappUrl } from "./contactLinks";
import type { ComplianceCell, ComplianceCells } from "./types";

describe("phone normalization", () => {
  it("turns dominican formats into whatsapp digits", () => {
    const cases: [string, string][] = [
      ["(809) 555-0192", "18095550192"],
      ["829-555-0144", "18295550144"],
      ["+1 849 555 0100", "18495550100"],
      ["1-809-555-0192", "18095550192"],
      ["809.555.0192", "18095550192"],
      ["8095550192", "18095550192"],
      ["809 555 0192 ext. 22", "18095550192"],
      ["809-555-0192 x5", "18095550192"],
      ["809-555-0192 #7", "18095550192"],
      ["809-555-0192 EXT 3", "18095550192"],
      ["Fax 809-555-1234", "18095551234"],
      ["Tel. ext 809-555-0192", "18095550192"],
    ];
    for (const [raw, digits] of cases) expect(normalizePhone(raw), raw).toBe(digits);
  });

  it("passes international numbers that start with a plus", () => {
    expect(normalizePhone("+34 600 123 456")).toBe("34600123456");
    expect(normalizePhone("+1 787 555 0192")).toBe("17875550192");
    expect(normalizePhone("+12345678")).toBe("12345678");
  });

  it("skips anything else", () => {
    for (const raw of ["555-0192", "(787) 555-0192", "abc", "", "   ", "+1234567", "+1234567890123456", "809-555", "1-787-555-0192"]) {
      expect(normalizePhone(raw), raw).toBeNull();
    }
  });

  it("dedupes while keeping order and counts the skipped ones", () => {
    const result = normalizePhones(["(809) 555-0192", "809.555.0192", "555-0192", "829-555-0144", "abc"]);
    expect(result.digits).toEqual(["18095550192", "18295550144"]);
    expect(result.skipped).toBe(2);
  });
});

describe("whatsapp and mailto urls", () => {
  const message = "Hola Ñandú & Hijos #1, 100% listo?\n";

  it("encodes the whatsapp text and round trips it", () => {
    const url = whatsappUrl("18095550192", message);
    expect(url.startsWith("https://wa.me/18095550192?text=")).toBe(true);
    const raw = url.slice(url.indexOf("?text=") + 6);
    expect(raw).not.toMatch(/[ &#?\n+]/);
    expect(raw).toContain("%20");
    expect(new URL(url).searchParams.get("text")).toBe(message);
  });

  it("builds a mailto with only subject and body", () => {
    const url = mailtoUrl("cliente@empresa.do", "Estado de obligaciones fiscales - septiembre de 2026", message);
    expect(url.startsWith("mailto:cliente@empresa.do?subject=")).toBe(true);
    const params = new URL(url).searchParams;
    expect([...params.keys()]).toEqual(["subject", "body"]);
    expect(params.get("subject")).toBe("Estado de obligaciones fiscales - septiembre de 2026");
    expect(params.get("body")).toBe(message);
    expect(url).not.toContain("+");
  });

  it("keeps the url short for the longest company name", () => {
    const overdue: ComplianceCell = { status: "VENCIDO", dueDate: "2026-10-03", sentAt: null, markedByEmail: null, reference: null, note: null, updatedAt: null };
    const cells: ComplianceCells = { DGII: overdue, TSS: overdue, INFOTEP: overdue };
    const long = buildMessage({ name: "Ñ".repeat(200), period: "2026-09", today: "2026-10-14", cells });
    expect(whatsappUrl("18095550192", long).length).toBeLessThan(2000);
    expect(mailtoUrl("a@b.do", "Estado de obligaciones fiscales - septiembre de 2026", long).length).toBeLessThan(2000);
  });

  it("keeps emoji and accents through the round trip", () => {
    const text = "Hola Café Ñoño 🚀, en septiembre de 2026: DGII pendiente.";
    expect(new URL(whatsappUrl("18095550192", text)).searchParams.get("text")).toBe(text);
  });
});

describe("email filter", () => {
  it("keeps plain addresses only", () => {
    expect(isValidEmail("a@b.do")).toBe(true);
    for (const bad of ["a@b.do,evil@x.do", "a@b.do?bcc=x@y.do", "a b@c.do", "a@b", "a@b.do;c@d.do", "<a@b.do>", 'a"@b.do', "a&b@c.do", ""]) {
      expect(isValidEmail(bad), bad).toBe(false);
    }
  });
});
