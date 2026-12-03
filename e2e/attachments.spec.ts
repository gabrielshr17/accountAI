import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createClientViaApi, signIn } from "./helpers";

const PIXEL = path.join(__dirname, "fixtures", "pixel.png");

let sequence = 0;

function uniqueClient(prefix: string): { rnc: string; name: string } {
  sequence += 1;
  const digits = String((Date.now() + sequence * 6151) % 10_000_000).padStart(7, "0");
  return { rnc: `0070${digits}`, name: `E2E ${prefix} ${digits}` };
}

async function openGallery(page: Page, prefix: string): Promise<string> {
  const { rnc, name } = uniqueClient(prefix);
  const id = await createClientViaApi(page, rnc, name);
  await page.goto(`/clients/${id}`);
  await page.getByRole("tab", { name: /IMÁGENES Y ANEXOS/ }).click();
  return id;
}

test.describe("custom attachment names", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("asks for the name before uploading and shows it as the card title", async ({ page }) => {
    await openGallery(page, "Label");
    let uploads = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/files")) uploads += 1;
    });
    await page.getByLabel("Tipo de documento").selectOption("otro");
    const name = page.getByLabel("Nombre del documento");
    await expect(name).toBeVisible();
    await expect(name).toBeFocused();

    await page.locator('input[type="file"]').setInputFiles(PIXEL);
    await expect(page.getByRole("alert").filter({ hasText: "Escriba el nombre del documento" })).toBeVisible();
    await expect(name).toBeFocused();
    expect(uploads).toBe(0);

    await name.fill("Poder <b>notarial</b>");
    await page.locator('input[type="file"]').setInputFiles(PIXEL);
    const card = page.locator("article").filter({ has: page.getByRole("heading", { name: "Poder <b>notarial</b>" }) });
    await expect(card).toBeVisible();
    await expect(card.getByText("pixel.png")).toBeVisible();
    await expect(name).toHaveValue("");
    expect(uploads).toBe(1);
  });

  test("keeps standard kinds on their fixed title", async ({ page }) => {
    await openGallery(page, "Fixed");
    await page.getByLabel("Tipo de documento").selectOption("fachada");
    await expect(page.getByLabel("Nombre del documento")).toHaveCount(0);
    await page.locator('input[type="file"]').setInputFiles(PIXEL);
    await expect(page.getByRole("heading", { name: "Fachada del Local" })).toBeVisible();
  });

  test("loads only the first file when several are chosen with a custom name", async ({ page }) => {
    await openGallery(page, "Several");
    await page.getByLabel("Tipo de documento").selectOption("otro");
    await page.getByLabel("Nombre del documento").fill("Acta de asamblea");
    const base64 = fs.readFileSync(PIXEL).toString("base64");
    const dropzone = page.getByText("Arrastra y suelta imágenes o documentos anexos aquí").locator("xpath=ancestor::div[contains(@class,'rounded-[10px]')][1]");
    const dataTransfer = await page.evaluateHandle((data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], "uno.png", { type: "image/png" }));
      transfer.items.add(new File([bytes], "dos.png", { type: "image/png" }));
      return transfer;
    }, base64);
    await page.route("**/api/clients/*/files", async (route) => {
      if (route.request().method() === "POST") await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await dropzone.dispatchEvent("drop", { dataTransfer });
    await expect(page.getByText("Solo se carga un archivo a la vez con nombre personalizado")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Acta de asamblea" })).toHaveCount(1);
  });

  test("shows the name in the access list", async ({ page }) => {
    const id = await openGallery(page, "List");
    await page.getByLabel("Tipo de documento").selectOption("otro");
    await page.getByLabel("Nombre del documento").fill("Escritura 2020");
    await page.locator('input[type="file"]').setInputFiles(PIXEL);
    await expect(page.getByRole("heading", { name: "Escritura 2020" })).toBeVisible();
    await page.goto(`/clients/${id}`);
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    const list = page.getByText("Documentos e Imágenes Anexas").locator("xpath=ancestor::section");
    await expect(list.getByText("Escritura 2020", { exact: true })).toBeVisible();
    await expect(list.getByText("pixel.png", { exact: true })).toBeVisible();
  });
});

test.describe("rename attachments", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  async function uploadOne(page: Page): Promise<void> {
    await page.getByLabel("Tipo de documento").selectOption("fachada");
    await page.locator('input[type="file"]').setInputFiles(PIXEL);
    await expect(page.getByRole("heading", { name: "Fachada del Local" })).toBeVisible();
  }

  test("renames with the keyboard and returns focus to the pencil", async ({ page }) => {
    await openGallery(page, "Rename");
    await uploadOne(page);
    const pencil = page.getByRole("button", { name: "Renombrar Fachada del Local" });
    await pencil.focus();
    await page.keyboard.press("Enter");
    const input = page.getByLabel("Nombre del documento");
    await expect(input).toHaveValue("Fachada del Local");
    await input.fill("Frente del local");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Frente del local" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Renombrar Frente del local" })).toBeFocused();
    await expect(page.getByText("pixel.png", { exact: true })).toBeVisible();
  });

  test("cancels with Escape without sending a request", async ({ page }) => {
    await openGallery(page, "Cancel");
    await uploadOne(page);
    let puts = 0;
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().includes("/files")) puts += 1;
    });
    await page.getByRole("button", { name: "Renombrar Fachada del Local" }).click();
    await page.getByLabel("Nombre del documento").fill("No guardar");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Fachada del Local" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Renombrar Fachada del Local" })).toBeFocused();
    expect(puts).toBe(0);
  });

  test("shows a server error inline and keeps the editor open", async ({ page }) => {
    await openGallery(page, "Error");
    await uploadOne(page);
    await page.route("**/api/clients/*/files?*", async (route) => {
      if (route.request().method() === "PUT")
        await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "El nombre del documento es obligatorio" }) });
      else await route.continue();
    });
    await page.getByRole("button", { name: "Renombrar Fachada del Local" }).click();
    await page.getByLabel("Nombre del documento").fill("Algo");
    await page.getByRole("button", { name: "Guardar nombre" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "El nombre del documento es obligatorio" })).toBeVisible();
    await expect(page.getByLabel("Nombre del documento")).toBeVisible();
  });
});

test.describe("card image in the access tab", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  const cardPanel = (page: Page) => page.getByRole("heading", { name: "Códigos numerados de la tarjeta DGII" }).locator("xpath=ancestor::section[1]");

  async function openAccess(page: Page, id: string): Promise<void> {
    await page.goto(`/clients/${id}`);
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
  }

  test("explains how to add the card and links to the images tab", async ({ page }) => {
    const id = await openGallery(page, "NoCard");
    await openAccess(page, id);
    await expect(cardPanel(page).getByText("No hay imagen de la tarjeta.")).toBeVisible();
    await cardPanel(page).getByRole("button", { name: "Ir a Imágenes y anexos" }).click();
    await expect(page.getByLabel("Tipo de documento")).toBeVisible();
  });

  test("shows the newest card image and enlarges it", async ({ page }) => {
    const id = await openGallery(page, "Card");
    await page.getByLabel("Tipo de documento").selectOption("tarjeta");
    await page.locator('input[type="file"]').setInputFiles(PIXEL);
    await expect(page.getByRole("heading", { name: "Tarjeta Códigos DGII" })).toBeVisible();
    await openAccess(page, id);
    const image = cardPanel(page).getByRole("img", { name: "Tarjeta de coordenadas DGII" });
    await expect(image).toBeVisible();
    await expect(cardPanel(page).getByText("tarjetas anexas")).toHaveCount(0);
    await cardPanel(page).getByRole("button", { name: "Ampliar tarjeta" }).click();
    const dialog = page.getByRole("dialog", { name: "Tarjeta de coordenadas DGII" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("points to the images tab when there are several cards", async ({ page }) => {
    const id = await openGallery(page, "TwoCards");
    await page.getByLabel("Tipo de documento").selectOption("tarjeta");
    await page.locator('input[type="file"]').setInputFiles(PIXEL);
    await expect(page.getByRole("heading", { name: "Tarjeta Códigos DGII" })).toHaveCount(1);
    await page.locator('input[type="file"]').setInputFiles(PIXEL);
    await expect(page.getByRole("heading", { name: "Tarjeta Códigos DGII" })).toHaveCount(2);
    await openAccess(page, id);
    await expect(cardPanel(page).getByRole("button", { name: "2 tarjetas anexas" })).toBeVisible();
  });

  test("offers the pdf card when there is no image", async ({ page }) => {
    const id = await openGallery(page, "PdfCard");
    await page.getByLabel("Tipo de documento").selectOption("tarjeta");
    await page.locator('input[type="file"]').setInputFiles({ name: "tarjeta.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 card") });
    await expect(page.getByRole("heading", { name: "Tarjeta Códigos DGII" })).toBeVisible();
    await openAccess(page, id);
    await expect(cardPanel(page).getByRole("button", { name: "Ver tarjeta (PDF)" })).toBeVisible();
    await expect(cardPanel(page).getByRole("img", { name: "Tarjeta de coordenadas DGII" })).toHaveCount(0);
  });

  test("asks to save the client first when it does not exist yet", async ({ page }) => {
    await page.goto("/clients/new");
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    await expect(page.getByText("Guarde el cliente y suba la tarjeta para verla aquí.")).toBeVisible();
  });
});
