import { describe, expect, it } from "vitest";
import { sampleClient } from "../../test/fixtures";
import { createClient, getClient, updateClient } from "./clientService";
import type { ClientInput } from "./types";

function malformedCompany(): ClientInput["company"] {
  return {
    activity: 42,
    localAdmin: null,
    address: "Calle 1",
    branches: "Sucursal A",
    phones: "809-555-1234",
    emails: ["a@b.do", 7, null],
    website: undefined,
    representativeCedula: "001-0000000-1",
    partners: [
      { name: "Ana", role: "51%", cedula: "001-0000000-1", phone: 8095551234 },
      "not-an-object",
      { name: "Luis" },
    ],
  } as unknown as ClientInput["company"];
}

describe("clientService company normalization", () => {
  it("stores a well-formed company when the payload carries malformed shapes", () => {
    const created = createClient(sampleClient({ rnc: "00111111111", name: "Malformed Company Co", company: malformedCompany() }));
    const loaded = getClient(created.id);
    expect(loaded.company.activity).toBe("42");
    expect(loaded.company.localAdmin).toBe("");
    expect(loaded.company.address).toBe("Calle 1");
    expect(loaded.company.branches).toEqual([]);
    expect(loaded.company.phones).toEqual([]);
    expect(loaded.company.emails).toEqual(["a@b.do"]);
    expect(loaded.company.website).toBe("");
    expect(loaded.company.partners).toEqual([
      { name: "Ana", role: "51%", cedula: "001-0000000-1", phone: "8095551234" },
      { name: "Luis", role: "", cedula: "", phone: "" },
    ]);
  });

  it("normalizes the company on update too", () => {
    const created = createClient(sampleClient({ rnc: "00122222222", name: "Update Company Co" }));
    const updated = updateClient(created.id, sampleClient({ rnc: "00122222222", name: "Update Company Co", company: malformedCompany() }));
    expect(updated.company.phones).toEqual([]);
    expect(updated.company.partners).toHaveLength(2);
    expect(updated.company.partners[0]?.phone).toBe("8095551234");
  });
});
