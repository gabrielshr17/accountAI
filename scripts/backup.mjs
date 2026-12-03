import fs from "node:fs";
import path from "node:path";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

const dataDir = process.env.ACCOUNTAI_DATA_DIR ?? path.join(process.cwd(), "data");
const backupRoot = process.env.BACKUP_DIR ?? path.join(dataDir, "backups");
const keep = Number(process.env.BACKUP_KEEP ?? 14);

const dbPath = path.join(dataDir, "accountai.db");
if (!fs.existsSync(dbPath)) {
  console.error(`No database found at ${dbPath}`);
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const target = path.join(backupRoot, stamp);
fs.mkdirSync(target, { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec(`VACUUM INTO '${path.join(target, "accountai.db").replace(/'/g, "''")}'`);
db.close();

const uploads = path.join(dataDir, "uploads");
if (fs.existsSync(uploads)) fs.cpSync(uploads, path.join(target, "uploads"), { recursive: true });

const existing = fs
  .readdirSync(backupRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
for (const old of existing.slice(0, Math.max(0, existing.length - keep))) {
  fs.rmSync(path.join(backupRoot, old), { recursive: true, force: true });
}

console.log(`Backup written to ${target}`);
console.log("Remember: backups are encrypted with DATA_ENCRYPTION_KEY. Store that key separately and safely.");
