import { describe, expect, it } from "vitest";
import { sampleClient } from "../../test/fixtures";
import { createClient } from "./clientService";
import { listUsers } from "./auth";
import { setCellAs } from "./complianceService";

const NOW = new Date("2026-10-14T15:00:00Z");

function admin() {
  const user = listUsers().find((u) => u.email === "admin@test.do");
  if (!user) throw new Error("seed admin missing");
  return user;
}

describe("setCellAs updatedAt", () => {
  it("stamps the row with the injected now instead of the wall clock", () => {
    const client = createClient(sampleClient({ rnc: "00300999999", name: "Updated At Co" }));
    const { cell } = setCellAs(admin(), client.id, { period: "2026-09", obligation: "DGII", status: "ENVIADO", sentAt: "2026-10-12" }, NOW);
    expect(cell.updatedAt).toBe(NOW.toISOString());
  });
});
