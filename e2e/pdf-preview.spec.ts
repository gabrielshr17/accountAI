import { expect, test, type Page } from "@playwright/test";
import { createClientViaApi, signIn } from "./helpers";

const PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R/Size 4>>\n%%EOF\n",
);

let sequence = 0;

async function openPdfPreview(page: Page): Promise<void> {
  sequence += 1;
  const digits = String((Date.now() + sequence * 7919) % 10_000_000).padStart(7, "0");
  const id = await createClientViaApi(page, `0071${digits}`, `E2E Pdf ${digits}`);
  await page.goto(`/clients/${id}`);
  await page.getByRole("tab", { name: /IMÁGENES Y ANEXOS/ }).click();
  await page.getByLabel("Tipo de documento").selectOption("otro");
  await page.getByLabel("Nombre del documento").fill("Contrato PDF");
  await page.locator('input[type="file"]').setInputFiles({ name: "contrato.pdf", mimeType: "application/pdf", buffer: PDF_BYTES });
  await expect(page.getByRole("heading", { name: "Contrato PDF" })).toBeVisible();
  await page.getByRole("button", { name: /Ver Grande/ }).click();
}

for (const viewport of [
  { label: "375px", width: 375, height: 800 },
  { label: "1440px", width: 1440, height: 1000 },
]) {
  test.describe(`pdf preview at ${viewport.label}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("keeps the frameable iframe and an always visible open-in-new-tab link", async ({ page }) => {
      await signIn(page);
      await openPdfPreview(page);
      const dialog = page.getByRole("dialog");
      const iframe = dialog.locator("iframe");
      await expect(iframe).toBeVisible();
      const src = await iframe.getAttribute("src");
      expect(src).toMatch(/^\/api\/files\//);

      const response = await page.request.get(src ?? "");
      expect(response.status()).toBe(200);
      expect(response.headers()["x-frame-options"]).toBe("SAMEORIGIN");

      const link = dialog.getByRole("link", { name: "Abrir en pestaña nueva" });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", src ?? "");
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", /noopener/);
      const box = await link.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    });
  });
}
