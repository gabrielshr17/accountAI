import { describe, expect, it } from "vitest";
import { consultaClient } from "./consultaClient";

const live = process.env.DGII_CANARY === "1";

describe.skipIf(!live)("dgii consulta canary", { retry: 3 }, () => {
  it("still reads the local administration of a known company", async () => {
    expect(await consultaClient("101010632")).toEqual({ state: "found", localAdmin: "ADM LOCAL GGC" });
  });

  it("still decodes accented names", async () => {
    expect(await consultaClient("131098193")).toEqual({ state: "found", localAdmin: "ADM LOCAL LOS PRÓCERES" });
  });

  it("still recognises an unregistered RNC", async () => {
    expect(await consultaClient("999999999")).toEqual({ state: "not_found" });
  });
});
