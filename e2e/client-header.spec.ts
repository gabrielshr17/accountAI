import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test.describe("client header", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("shows the rnc right next to the company name on every tab", async ({ page }) => {
    await page.goto("/clients/c-palmas");
    const title = page.getByRole("heading", { name: "COMERCIAL LAS PALMAS, S.R.L." });
    const chip = page.getByTestId("client-rnc");
    await expect(chip).toContainText("RNC:");
    await expect(chip).toContainText("40299887769");
    const titleBox = await title.boundingBox();
    const chipBox = await chip.boundingBox();
    expect(titleBox).not.toBeNull();
    expect(chipBox).not.toBeNull();
    expect(chipBox!.x).toBeGreaterThanOrEqual(titleBox!.x + titleBox!.width);
    expect(Math.abs(chipBox!.y + chipBox!.height / 2 - (titleBox!.y + titleBox!.height / 2))).toBeLessThan(titleBox!.height);
    for (const tab of [/DATOS DE LA EMPRESA/, /IMÁGENES Y ANEXOS/, /CUMPLIMIENTO/]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(chip).toContainText("40299887769");
    }
    await expect(page.getByText("RNC:", { exact: true })).toHaveCount(1);
  });

  test("shows nothing for a new client until an rnc is typed and follows the field", async ({ page }) => {
    await page.goto("/clients/new");
    await expect(page.getByRole("heading", { name: "Nuevo cliente" })).toBeVisible();
    await expect(page.getByTestId("client-rnc")).toHaveCount(0);
    await page.getByRole("tab", { name: /DATOS DE LA EMPRESA/ }).click();
    await page.getByLabel("RNC del Contribuyente").fill("101010632");
    await expect(page.getByTestId("client-rnc")).toContainText("101010632");
    await page.getByLabel("RNC del Contribuyente").fill("");
    await expect(page.getByTestId("client-rnc")).toHaveCount(0);
  });

  test("keeps the rnc visible at 375px without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto("/clients/c-palmas");
    await expect(page.getByTestId("client-rnc")).toBeVisible();
    const box = await page.getByTestId("client-rnc").boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
