import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Locator, type Page, request as playwrightRequest } from "@playwright/test";
import { createClientViaApi, E2E_PASSWORD, E2E_USER, signIn } from "./helpers";

const BASE = "http://127.0.0.1:3210";

const PASSPHRASE = "una frase larga y segura 2026";

let sequence = 0;

function uniqueClient(prefix: string): { rnc: string; name: string } {
  sequence += 1;
  const digits = String((Date.now() + sequence * 5503) % 10_000_000).padStart(7, "0");
  return { rnc: `0094${digits}`, name: `E2E ${prefix} ${digits}` };
}

async function openBackup(page: Page): Promise<{ exportCard: Locator; importCard: Locator }> {
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Descargar respaldo" })).toBeVisible();
  return {
    exportCard: page.getByRole("region", { name: "Descargar respaldo" }),
    importCard: page.getByRole("region", { name: "Restaurar desde un respaldo" }),
  };
}

async function download(page: Page, exportCard: Locator, passphrase?: string): Promise<string> {
  await exportCard.getByLabel("Su contraseña actual").fill(E2E_PASSWORD);
  const protect = exportCard.getByLabel("Proteger con frase de contraseña (recomendado)");
  if (passphrase) {
    await exportCard.getByLabel("Frase de contraseña", { exact: true }).fill(passphrase);
    await exportCard.getByLabel("Repita la frase").fill(passphrase);
  } else {
    await protect.uncheck();
  }
  const waiting = page.waitForEvent("download");
  await exportCard.getByRole("button", { name: "Descargar respaldo" }).click();
  const file = await waiting;
  const target = path.join(os.tmpdir(), `${Date.now()}-${file.suggestedFilename()}`);
  await file.saveAs(target);
  await expect(exportCard.getByText("La descarga empezó en su navegador")).toBeVisible();
  return target;
}

async function restore(page: Page, importCard: Locator, archive: string, passphrase?: string): Promise<void> {
  await importCard.getByLabel("Archivo de respaldo").setInputFiles(archive);
  await importCard.getByLabel("Su contraseña actual", { exact: true }).fill(E2E_PASSWORD);
  if (passphrase) await importCard.getByLabel("Frase de contraseña del respaldo").fill(passphrase);
  await importCard.getByRole("button", { name: "Validar archivo" }).click();
  await expect(importCard.getByLabel("Resumen del respaldo")).toBeVisible({ timeout: 30_000 });
  const apply = importCard.getByRole("button", { name: "Restaurar y reemplazar" });
  await expect(apply).toBeDisabled();
  await importCard.getByLabel("Escriba RESTAURAR para confirmar").fill("RESTAURAR");
  await expect(apply).toBeDisabled();
  await importCard.getByLabel("Su contraseña actual para restaurar").fill(E2E_PASSWORD);
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(importCard.getByText("Restauración completa")).toBeVisible({ timeout: 30_000 });
}

test.describe("backup panel", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("shows both cards and keeps the export button disabled until the form is valid", async ({ page }) => {
    const { exportCard } = await openBackup(page);
    await expect(page.getByRole("heading", { name: "Restaurar desde un respaldo" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Copias de seguridad previas a una restauración" })).toBeVisible();
    const button = exportCard.getByRole("button", { name: "Descargar respaldo" });
    await expect(exportCard.getByLabel("Proteger con frase de contraseña (recomendado)")).toBeChecked();
    await expect(button).toBeDisabled();
    await exportCard.getByLabel("Su contraseña actual").fill(E2E_PASSWORD);
    await expect(button).toBeDisabled();
    await exportCard.getByLabel("Frase de contraseña", { exact: true }).fill("corta");
    await exportCard.getByLabel("Repita la frase").fill("corta");
    await expect(exportCard.getByText("La frase debe tener al menos 12 caracteres")).toBeVisible();
    await expect(button).toBeDisabled();
    await exportCard.getByLabel("Frase de contraseña", { exact: true }).fill(PASSPHRASE);
    await expect(exportCard.getByText("Las frases no coinciden")).toBeVisible();
    await expect(button).toBeDisabled();
    await exportCard.getByLabel("Repita la frase").fill(PASSPHRASE);
    await expect(button).toBeEnabled();
    await expect(exportCard.getByText("Si pierde la frase, el respaldo no se puede abrir.")).toBeVisible();
    await exportCard.getByLabel("Proteger con frase de contraseña (recomendado)").uncheck();
    await expect(exportCard.getByText("se pueden leer dentro del archivo")).toBeVisible();
    await expect(button).toBeEnabled();
  });

  test("shows the server message when the password is wrong", async ({ page }) => {
    const { exportCard } = await openBackup(page);
    await exportCard.getByLabel("Proteger con frase de contraseña (recomendado)").uncheck();
    await exportCard.getByLabel("Su contraseña actual").fill("una contraseña que no es");
    await exportCard.getByRole("button", { name: "Descargar respaldo" }).click();
    await expect(exportCard.getByRole("alert")).toContainText("Contraseña incorrecta");
    await expect(page).toHaveURL(/\/admin$/);
  });

  test("round trips through a real downloaded file protected by a passphrase", async ({ page }) => {
    const keep = uniqueClient("Keep");
    await createClientViaApi(page, keep.rnc, keep.name);
    const { exportCard, importCard } = await openBackup(page);
    const archive = await download(page, exportCard, PASSPHRASE);
    expect(fs.readFileSync(archive).subarray(0, 4).toString("latin1")).toBe("AIBK");

    const lost = uniqueClient("Lost");
    await createClientViaApi(page, lost.rnc, lost.name);
    const before = (await (await page.request.get("/api/clients")).json()) as { name: string }[];
    expect(before.some((c) => c.name === lost.name)).toBe(true);

    await importCard.getByLabel("Archivo de respaldo").setInputFiles(archive);
    await expect(importCard.getByLabel("Frase de contraseña del respaldo")).toBeVisible();
    await importCard.getByLabel("Su contraseña actual", { exact: true }).fill(E2E_PASSWORD);
    await importCard.getByLabel("Frase de contraseña del respaldo").fill("una frase larga pero equivocada");
    await importCard.getByRole("button", { name: "Validar archivo" }).click();
    await expect(importCard.getByRole("alert")).toContainText("Frase de contraseña incorrecta o archivo dañado");
    await importCard.getByLabel("Frase de contraseña del respaldo").fill(PASSPHRASE);
    await importCard.getByRole("button", { name: "Validar de nuevo" }).click();
    await expect(importCard.getByLabel("Resumen del respaldo")).toBeVisible({ timeout: 30_000 });
    await expect(importCard.getByText("Se reemplazarán", { exact: false })).toHaveCount(0);
    await expect(importCard.getByText(E2E_USER)).toBeVisible();
    await importCard.getByLabel("Escriba RESTAURAR para confirmar").fill("RESTAURAR");
    await importCard.getByLabel("Su contraseña actual para restaurar").fill(E2E_PASSWORD);
    await importCard.getByRole("button", { name: "Restaurar y reemplazar" }).click();
    await expect(importCard.getByText("Restauración completa")).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/admin$/);

    await importCard.getByRole("link", { name: "Iniciar sesión" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await signIn(page);
    const after = (await (await page.request.get("/api/clients")).json()) as { name: string }[];
    expect(after.some((c) => c.name === keep.name)).toBe(true);
    expect(after.some((c) => c.name === lost.name)).toBe(false);
    const copies = (await (await page.request.get("/api/admin/backup/safety")).json()) as { name: string }[];
    expect(copies.length).toBeGreaterThan(0);
    fs.rmSync(archive, { force: true });
  });

  test("round trips without a passphrase", async ({ page }) => {
    const keep = uniqueClient("Plain");
    await createClientViaApi(page, keep.rnc, keep.name);
    const { exportCard, importCard } = await openBackup(page);
    const archive = await download(page, exportCard);
    expect(fs.readFileSync(archive).subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004");
    const lost = uniqueClient("PlainLost");
    await createClientViaApi(page, lost.rnc, lost.name);
    await restore(page, importCard, archive);
    await importCard.getByRole("link", { name: "Iniciar sesión" }).click();
    await signIn(page);
    const names = ((await (await page.request.get("/api/clients")).json()) as { name: string }[]).map((c) => c.name);
    expect(names).toContain(keep.name);
    expect(names).not.toContain(lost.name);
    fs.rmSync(archive, { force: true });
  });

  test("uploads an archive larger than several chunks through the proxy without losing a byte", async ({ page }) => {
    const owner = uniqueClient("Big");
    const id = await createClientViaApi(page, owner.rnc, owner.name);
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), randomBytes(9 * 1024 * 1024)]);
    const uploaded = await page.request.post(`/api/clients/${id}/files`, { multipart: { kind: "anexo", file: { name: "grande.png", mimeType: "image/png", buffer: png } } });
    expect(uploaded.status()).toBe(201);
    const { exportCard, importCard } = await openBackup(page);
    const archive = await download(page, exportCard);
    expect(fs.statSync(archive).size).toBeGreaterThan(9 * 1024 * 1024);
    let chunks = 0;
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().includes("/import/chunk")) chunks += 1;
    });
    await importCard.getByLabel("Archivo de respaldo").setInputFiles(archive);
    await importCard.getByLabel("Su contraseña actual", { exact: true }).fill(E2E_PASSWORD);
    await importCard.getByRole("button", { name: "Validar archivo" }).click();
    await expect(importCard.getByLabel("Resumen del respaldo")).toBeVisible({ timeout: 60_000 });
    const expectedChunks = Math.ceil(fs.statSync(archive).size / (4 * 1024 * 1024));
    expect(chunks).toBe(expectedChunks);
    expect(expectedChunks).toBeGreaterThanOrEqual(3);
    await expect(importCard.getByLabel("Resumen del respaldo")).toContainText("documentos");
    await importCard.getByRole("button", { name: "Cancelar" }).click();
    fs.rmSync(archive, { force: true });
  });

  test("refuses a file that is not a backup with a clear message and lets the admin try again", async ({ page }) => {
    const { importCard } = await openBackup(page);
    const junk = path.join(os.tmpdir(), `${Date.now()}-no-es-respaldo.zip`);
    fs.writeFileSync(junk, Buffer.from("esto no es un zip de respaldo ".repeat(40)));
    await importCard.getByLabel("Archivo de respaldo").setInputFiles(junk);
    await importCard.getByLabel("Su contraseña actual", { exact: true }).fill(E2E_PASSWORD);
    await importCard.getByRole("button", { name: "Validar archivo" }).click();
    await expect(importCard.getByRole("alert")).toContainText("El archivo no es un respaldo de AccountAI");
    await expect(importCard.getByRole("button", { name: "Validar archivo" })).toBeVisible();
    fs.rmSync(junk, { force: true });
  });

  test("retries a chunk that failed once and cancels without leaving an operation", async ({ page }) => {
    const { exportCard, importCard } = await openBackup(page);
    const archive = await download(page, exportCard);
    let failed = false;
    await page.route("**/api/admin/backup/import/chunk*", async (route) => {
      if (!failed) {
        failed = true;
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await importCard.getByLabel("Archivo de respaldo").setInputFiles(archive);
    await importCard.getByLabel("Su contraseña actual", { exact: true }).fill(E2E_PASSWORD);
    await importCard.getByRole("button", { name: "Validar archivo" }).click();
    await expect(importCard.getByLabel("Resumen del respaldo")).toBeVisible({ timeout: 30_000 });
    expect(failed).toBe(true);
    const cancelled = page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes("/api/admin/backup/operation"));
    await importCard.getByRole("button", { name: "Cancelar" }).click();
    expect((await cancelled).status()).toBe(200);
    await expect(importCard.getByLabel("Resumen del respaldo")).toHaveCount(0);
    const again = await page.request.post("/api/admin/backup/import/start", { data: { password: E2E_PASSWORD, size: 10 }, headers: { origin: BASE } });
    expect(again.status()).toBe(201);
    fs.rmSync(archive, { force: true });
  });
});

test.describe("backup access", () => {
  test("an accountant does not see the section and every route says forbidden", async ({ page, browser }) => {
    await signIn(page);
    const email = `contador-${Date.now()}@accountai.test`;
    const created = await page.request.post("/api/users", { data: { email, name: "Contador Respaldo", role: "accountant", password: "temporal-password-1", allClients: true } });
    expect(created.status()).toBe(201);
    const api = await playwrightRequest.newContext({ baseURL: BASE });
    expect((await api.post("/api/auth/login", { data: { user: email, password: "temporal-password-1", remember: false } })).status()).toBe(200);
    expect((await api.post("/api/auth/password", { data: { current: "temporal-password-1", next: "definitiva-password-2" } })).status()).toBe(200);
    expect((await api.post("/api/auth/login", { data: { user: email, password: "definitiva-password-2", remember: false } })).status()).toBe(200);

    const headers = { origin: BASE };
    expect((await api.get("/api/admin/backup/safety")).status()).toBe(403);
    expect((await api.post("/api/admin/backup/export", { data: { password: "definitiva-password-2" }, headers })).status()).toBe(403);
    expect((await api.post("/api/admin/backup/import/start", { data: { password: "definitiva-password-2", size: 10 }, headers })).status()).toBe(403);
    expect((await api.get(`/api/admin/backup/operation?id=${"0".repeat(32)}`)).status()).toBe(403);

    const context = await browser.newContext({ storageState: await api.storageState(), baseURL: BASE });
    const staff = await context.newPage();
    await staff.goto("/admin");
    await expect(staff.getByRole("heading", { name: "Usuarios" })).toBeVisible();
    await expect(staff.getByRole("heading", { name: "Descargar respaldo" })).toHaveCount(0);
    await context.close();
    await api.dispose();
  });

  test("the routes answer 401 without a session", async ({ request }) => {
    expect((await request.get("/api/admin/backup/safety")).status()).toBe(401);
  });
});

for (const size of [
  { name: "375px", width: 375, height: 900 },
  { name: "768px", width: 768, height: 1000 },
  { name: "1440px", width: 1440, height: 1000 },
]) {
  test.describe(`backup layout at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("fits without sideways scroll, with touch sized controls and the right columns", async ({ page }) => {
      await signIn(page);
      const { exportCard, importCard } = await openBackup(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      const exportBox = await exportCard.boundingBox();
      const importBox = await importCard.boundingBox();
      expect(exportBox).not.toBeNull();
      expect(importBox).not.toBeNull();
      if (size.width >= 1024) {
        expect(Math.abs(exportBox!.y - importBox!.y)).toBeLessThan(2);
        expect(exportBox!.x + exportBox!.width).toBeLessThanOrEqual(importBox!.x + 1);
      } else {
        expect(importBox!.y).toBeGreaterThanOrEqual(exportBox!.y + exportBox!.height - 1);
      }
      if (size.width < 1024) {
        const heights = await page
          .locator(
            "section[aria-labelledby^='backup-'] button, section[aria-labelledby^='backup-'] input:not([type='checkbox']):not(.sr-only), section[aria-labelledby^='backup-'] label.cursor-pointer",
          )
          .evaluateAll((nodes) => nodes.filter((n) => n.getBoundingClientRect().width > 0).map((n) => n.getBoundingClientRect().height));
        for (const height of heights) expect(height).toBeGreaterThanOrEqual(40);
      }
    });
  });
}
