import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..", "..");

function files(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files(full, found);
    else if (/\.(ts|tsx)$/.test(entry.name)) found.push(full);
  }
  return found;
}

describe("backup calls go through ApiClient", () => {
  it("keeps the backup url out of every component and page", () => {
    const offenders = [...files(path.join(root, "components")), ...files(path.join(root, "app")).filter((file) => !file.includes(`${path.sep}api${path.sep}`))].filter((file) =>
      fs.readFileSync(file, "utf8").includes("/api/admin/backup"),
    );
    expect(offenders).toEqual([]);
  });

  it("exposes the nine backup methods on ApiClient", () => {
    const source = fs.readFileSync(path.join(root, "lib", "apiClient.ts"), "utf8");
    for (const name of [
      "startBackupExport",
      "getBackupOperation",
      "backupExportFileUrl",
      "cancelBackupOperation",
      "startBackupImport",
      "uploadBackupChunk",
      "validateBackupImport",
      "applyBackupImport",
      "listSafetyBackups",
    ]) {
      expect(source, name).toContain(`${name}:`);
    }
  });
});
