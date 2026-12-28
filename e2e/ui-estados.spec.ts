import { expect, test } from "@playwright/test";
import { createClientViaApi, signIn } from "./helpers";

test.describe("interface states and labels", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("announces an error toast as an alert with a warning icon, not as a success", async ({ page }, testInfo) => {
    const suffix = String(Date.now()).slice(-6) + String(testInfo.retry);
    const id = await createClientViaApi(page, `0031${suffix.padStart(7, "0")}`, `E2E AVISO ${suffix}`);
    await page.goto(`/clients/${id}`);
    await page.getByLabel("Archivo del certificado").setInputFiles({ name: "mal.txt", mimeType: "text/plain", buffer: Buffer.from("no es un certificado") });
    const toast = page.getByRole("alert").filter({ hasText: "Use un archivo .p12 o .pfx" });
    await expect(toast).toBeVisible();
    await expect(toast.locator("svg.text-bad")).toHaveCount(1);
    await expect(toast.locator("svg.text-ok")).toHaveCount(0);
  });

  test("keeps a success toast as a status with the check icon", async ({ page }) => {
    await page.goto("/clients/c-palmas");
    await page.getByRole("tab", { name: /DATOS DE LA EMPRESA/ }).click();
    await page.getByRole("button", { name: "Guardar Cambios" }).click();
    const toast = page.getByRole("status").filter({ hasText: "Cambios guardados" });
    await expect(toast).toBeVisible();
    await expect(toast.locator("svg.text-ok")).toHaveCount(1);
  });

  test("gives the matrices filter an accessible name", async ({ page }) => {
    await page.goto("/matrices");
    await expect(page.getByPlaceholder("Filtrar por cliente o RNC")).toHaveAttribute("aria-label", "Filtrar por cliente o RNC");
  });

  test("blocks the save button while the client is being saved", async ({ page }, testInfo) => {
    const suffix = String(Date.now()).slice(-6) + String(testInfo.retry);
    const id = await createClientViaApi(page, `0032${suffix.padStart(7, "0")}`, `E2E GUARDAR ${suffix}`);
    let puts = 0;
    await page.route(`**/api/clients/${id}`, async (route) => {
      if (route.request().method() === "PUT") {
        puts += 1;
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
      await route.continue();
    });
    await page.goto(`/clients/${id}`);
    const save = page.getByRole("button", { name: "Guardar Cambios" });
    await save.click();
    const saving = page.getByRole("button", { name: "Guardando…" });
    await expect(saving).toBeDisabled();
    await saving.click({ force: true }).catch(() => undefined);
    await expect(page.getByRole("button", { name: "Guardar Cambios" })).toBeEnabled();
    expect(puts).toBe(1);
  });

  test("blocks the change password form while the request runs", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /menú de usuario/i }).click();
    await page.getByRole("button", { name: "Cambiar contraseña", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Cambiar contraseña" });
    await page.route("**/api/auth/password", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "La contraseña actual es incorrecta" }) });
    });
    await dialog.getByLabel(/actual/i).fill("wrong-current-password");
    await dialog.getByLabel(/nueva/i).fill("some-new-password-1");
    await dialog.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Guardando…" })).toBeDisabled();
    await expect(dialog.getByRole("alert")).toContainText("La contraseña actual es incorrecta");
    await expect(dialog.getByRole("button", { name: "Guardar", exact: true })).toBeEnabled();
  });
});
