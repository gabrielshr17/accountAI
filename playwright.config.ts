import { defineConfig, devices } from "@playwright/test";

const PORT = 3210;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure", permissions: ["clipboard-read", "clipboard-write"] },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /responsive\.spec\.ts/ },
  ],
  webServer: {
    command: `node -e "require('fs').rmSync('.e2e-data',{recursive:true,force:true})" && npx next start -p ${PORT} -H 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 60000,
    env: {
      ACCOUNTAI_DATA_DIR: ".e2e-data",
      APP_USER: "e2e@accountai.test",
      APP_PASSWORD: "E2E-Password-2026",
      APP_USER_NAME: "Lic. E2E Tester",
      DATA_ENCRYPTION_KEY: "e2e-encryption-key-0123456789-abcdefghijk",
      SEED_DEMO_DATA: "true",
      COOKIE_SECURE: "false",
    },
  },
});
