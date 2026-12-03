import { describe, expect, it } from "vitest";
import { isDraftDirty } from "./draftState";
import { emptyClientInput, type ClientInput } from "./types";

function sample(): ClientInput {
  const input = emptyClientInput();
  input.rnc = "130000001";
  input.name = "Cliente Uno";
  input.company.phones = ["809-555-0100"];
  return input;
}

describe("isDraftDirty", () => {
  it("treats equal records as clean", () => {
    expect(isDraftDirty(sample(), sample())).toBe(false);
  });

  it("treats a changed nested credential as dirty", () => {
    const draft = sample();
    draft.credentials.tss.qa[1].answer = "cambiada";
    expect(isDraftDirty(sample(), draft)).toBe(true);
  });

  it("ignores card serial and codes saved separately by the card panel", () => {
    const draft = sample();
    draft.credentials.card.serial = "SER-0001";
    draft.credentials.card.codes = { A1: "1234", B2: "5678" };
    draft.credentials.card.sourceAttachmentId = "attachment-1";
    expect(isDraftDirty(sample(), draft)).toBe(false);
  });

  it("treats a changed card user as dirty", () => {
    const draft = sample();
    draft.credentials.card.user = "usuario";
    expect(isDraftDirty(sample(), draft)).toBe(true);
  });

  it("treats a changed top-level field as dirty", () => {
    const draft = sample();
    draft.name = "Cliente Dos";
    expect(isDraftDirty(sample(), draft)).toBe(true);
  });

  it("treats a key order difference alone as clean", () => {
    const saved = sample();
    const reordered = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(saved).reverse()))) as ClientInput;
    expect(Object.keys(reordered)).not.toEqual(Object.keys(saved));
    expect(isDraftDirty(saved, reordered)).toBe(false);
  });

  it("keeps array order significant", () => {
    const draft = sample();
    draft.company.phones = ["809-555-0100", "829-555-0101"];
    const saved = sample();
    saved.company.phones = ["829-555-0101", "809-555-0100"];
    expect(isDraftDirty(saved, draft)).toBe(true);
  });
});
