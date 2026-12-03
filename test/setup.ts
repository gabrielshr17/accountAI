import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.ACCOUNTAI_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "accountai-test-"));
process.env.DATA_ENCRYPTION_KEY = "test-encryption-key-0123456789-abcdefghij";
process.env.APP_USER = "admin@test.do";
process.env.APP_PASSWORD = "Admin-Password-2026";
process.env.SEED_DEMO_DATA = "false";
process.env.COOKIE_SECURE = "false";
