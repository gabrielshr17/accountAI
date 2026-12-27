import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createClientViaApi, signIn, signInAs } from "./helpers";

const STAFF_TEMP_PASSWORD = "pdf-temp-password-1";
const STAFF_PASSWORD = "pdf-final-password-2";

async function openCompanyTab(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.getByRole("tab", { name: /DATOS DE LA EMPRESA/ }).click();
  await expect(page.getByText("Acciones de Expediente")).toBeVisible();
}

async function assertNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("server pdf export", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("disables the button for a new client and says why", async ({ page }) => {
    await page.goto("/clients/new");
    await page.getByRole("tab", { name: /DATOS DE LA EMPRESA/ }).click();
    await expect(page.getByRole("button", { name: "Exportar PDF Ficha" })).toBeDisabled();
    await expect(page.getByText("Guarde el cliente para exportar la ficha")).toBeVisible();
    await expect(page.getByLabel("Incluir accesos")).toHaveCount(0);
  });

  test("downloads a pdf for a saved client without access by default", async ({ page }) => {
    await openCompanyTab(page, "/clients/c-palmas");
    const checkbox = page.getByLabel("Incluir accesos");
    await expect(checkbox).not.toBeChecked();
    await expect(page.getByTestId("pdf-access-warning")).toHaveCount(0);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exportar PDF Ficha" }).click()]);
    expect(download.suggestedFilename()).toMatch(/^ficha-.*-\d{8}\.pdf$/);
    expect(download.suggestedFilename()).not.toContain("con-accesos");
    const bytes = fs.readFileSync(await download.path());
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    await expect(page.getByRole("alert").filter({ hasText: "No se pudo generar el PDF" })).toHaveCount(0);
  });

  test("warns before including access and requests accesos=1", async ({ page }) => {
    await openCompanyTab(page, "/clients/c-palmas");
    await page.getByLabel("Incluir accesos").check();
    await expect(page.getByTestId("pdf-access-warning")).toContainText("contendrá claves");
    const [request, download] = await Promise.all([
      page.waitForRequest((r) => r.url().includes("/api/clients/c-palmas/pdf")),
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Exportar PDF Ficha" }).click(),
    ]);
    expect(new URL(request.url()).searchParams.get("accesos")).toBe("1");
    expect(download.suggestedFilename()).toMatch(/-con-accesos\.pdf$/);
    await page.getByLabel("Incluir accesos").uncheck();
    await expect(page.getByTestId("pdf-access-warning")).toHaveCount(0);
  });

  test("hides the access checkbox from users without credential permission", async ({ page, browser }) => {
    const clientId = await createClientViaApi(page, "00698770001", "E2E Pdf Sin Permiso");
    const email = `e2e-pdf-${Date.now()}@accountai.test`;
    const created = await page.request.post("/api/users", {
      data: { email, name: "Contador Pdf", role: "accountant", password: STAFF_TEMP_PASSWORD, clientIds: [clientId], permissions: { viewCredentials: false } },
    });
    expect(created.status()).toBe(201);
    const { id: userId } = (await created.json()) as { id: string };
    const context = await browser.newContext();
    const staffPage = await context.newPage();
    try {
      expect((await staffPage.request.post("http://127.0.0.1:3210/api/auth/login", { data: { user: email, password: STAFF_TEMP_PASSWORD } })).status()).toBe(200);
      expect((await staffPage.request.post("http://127.0.0.1:3210/api/auth/password", { data: { current: STAFF_TEMP_PASSWORD, next: STAFF_PASSWORD } })).status()).toBe(200);
      await signInAs(staffPage, email, STAFF_PASSWORD);
      await staffPage.goto(`http://127.0.0.1:3210/clients/${clientId}`);
      await expect(staffPage.getByRole("button", { name: "Exportar PDF Ficha" })).toBeVisible();
      await expect(staffPage.getByLabel("Incluir accesos")).toHaveCount(0);
      const denied = await staffPage.request.get(`http://127.0.0.1:3210/api/clients/${clientId}/pdf?accesos=1`);
      expect(denied.status()).toBe(403);
      const [download] = await Promise.all([staffPage.waitForEvent("download"), staffPage.getByRole("button", { name: "Exportar PDF Ficha" }).click()]);
      expect(download.suggestedFilename()).toMatch(/\.pdf$/);
    } finally {
      await page.request.post(`/api/users/${userId}/active`, { data: { active: false } });
      await context.close();
    }
  });

  for (const status of [500, 403]) {
    test(`shows a Spanish error when the server answers ${status}`, async ({ page }) => {
      await openCompanyTab(page, "/clients/c-palmas");
      await page.route("**/api/clients/*/pdf*", (route) =>
        route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify({ error: status === 500 ? "Error interno del servidor" : "No tiene permiso para realizar esta acción" }),
        }),
      );
      await page.getByRole("button", { name: "Exportar PDF Ficha" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "No se pudo generar el PDF" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Exportar PDF Ficha" })).toBeEnabled();
      await expect(page.getByRole("heading", { name: "COMERCIAL LAS PALMAS, S.R.L." })).toBeVisible();
    });
  }

  test("notes that the pdf reflects the saved data when the draft has changes", async ({ page }) => {
    await openCompanyTab(page, "/clients/c-palmas");
    await expect(page.getByText("El PDF refleja los datos guardados")).toHaveCount(0);
    await page.getByLabel("Actividad Económica Principal").fill("Actividad modificada sin guardar");
    await expect(page.getByText("El PDF refleja los datos guardados")).toBeVisible();
  });

  for (const size of [
    { width: 375, height: 800, touch: true },
    { width: 768, height: 1000, touch: true },
    { width: 1440, height: 1000, touch: false },
  ]) {
    test(`keeps the controls usable at ${size.width}px`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await openCompanyTab(page, "/clients/c-palmas");
      await page.getByLabel("Incluir accesos").check();
      const button = page.getByRole("button", { name: "Exportar PDF Ficha" });
      const label = page.locator("label", { hasText: "Incluir accesos" });
      await button.scrollIntoViewIfNeeded();
      const buttonBox = await button.boundingBox();
      const labelBox = await label.boundingBox();
      expect(buttonBox).not.toBeNull();
      expect(labelBox).not.toBeNull();
      if (size.touch) {
        expect(buttonBox!.height).toBeGreaterThanOrEqual(44);
        expect(labelBox!.height).toBeGreaterThanOrEqual(44);
      }
      await expect(page.getByTestId("pdf-access-warning")).toBeVisible();
      await assertNoHorizontalScroll(page);
    });
  }
});
