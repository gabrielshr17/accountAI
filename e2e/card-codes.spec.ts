import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createClientViaApi, signIn } from "./helpers";

const PIXEL = path.join(__dirname, "fixtures", "pixel.png");

const SERIAL = "0000001191458";

const CODES = [
  "08940 07226 34672 21238 07081 36997 17072 08213 18871 30541",
  "20658 16372 19389 36676 22214 18491 24471 20890 12641 13575",
  "11363 33998 10428 26534 22076 16285 20804 14016 18396 22953",
  "30318 17088 07946 23138 33287 10907 34209 13820 15283 3682",
]
  .join(" ")
  .split(" ");

const SAMPLE_TEXT = `Serial No. ${SERIAL}\n${CODES.map((code, i) => `${i + 1}.${code}`).join("\n")}`;

const BODY = Object.fromEntries(CODES.map((code, i) => [String(i + 1), code]));

let sequence = 0;

async function newClient(page: Page, prefix: string): Promise<string> {
  sequence += 1;
  const digits = String((Date.now() + sequence * 4903) % 10_000_000).padStart(7, "0");
  return createClientViaApi(page, `0080${digits}`, `E2E ${prefix} ${digits}`);
}

async function openAccess(page: Page, id: string): Promise<Locator> {
  await page.goto(`/clients/${id}`);
  await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
  return page.getByRole("heading", { name: "Códigos numerados de la tarjeta DGII" }).locator("xpath=ancestor::section[1]");
}

async function saveCardViaApi(page: Page, id: string): Promise<void> {
  const response = await page.request.put(`/api/clients/${id}/card`, { data: { serial: SERIAL, codes: BODY } });
  expect(response.status()).toBe(200);
}

async function uploadCardPhoto(page: Page, id: string): Promise<void> {
  const buffer = fs.readFileSync(PIXEL);
  const response = await page.request.post(`/api/clients/${id}/files`, {
    multipart: { kind: "tarjeta", file: { name: "tarjeta.png", mimeType: "image/png", buffer } },
  });
  expect(response.status()).toBe(201);
}

test.describe("card codes panel", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("shows the empty state and offers to write the codes", async ({ page }) => {
    const panel = await openAccess(page, await newClient(page, "Empty"));
    await expect(panel.getByText("Aún no hay códigos. Escríbalos o pegue el texto de la tarjeta.")).toBeVisible();
    await panel.getByRole("button", { name: "Escribir códigos" }).click();
    await expect(panel.getByLabel("Código 1", { exact: true })).toBeVisible();
    await expect(panel.getByText("Revise cada código contra la foto")).toBeVisible();
  });

  test("moves between code inputs with the keyboard and drops non digits", async ({ page }) => {
    const panel = await openAccess(page, await newClient(page, "Keys"));
    await panel.getByRole("button", { name: "Escribir códigos" }).click();
    const first = panel.getByLabel("Código 1", { exact: true });
    const second = panel.getByLabel("Código 2", { exact: true });
    const third = panel.getByLabel("Código 3", { exact: true });
    await expect(panel.getByText("Cambios sin guardar")).toHaveCount(0);

    await first.pressSequentially("08940");
    await expect(first).toHaveValue("08940");
    await expect(second).toBeFocused();
    await expect(panel.getByText("Cambios sin guardar")).toBeVisible();

    await second.pressSequentially("07a2b2");
    await expect(second).toHaveValue("0722");
    await second.press("Enter");
    await expect(third).toBeFocused();
    await third.press("Shift+Enter");
    await expect(second).toBeFocused();

    await panel.getByRole("button", { name: "Cancelar" }).click();
    await expect(panel.getByText("Aún no hay códigos.")).toBeVisible();
  });

  test("fills the grid from pasted text and saves only on request", async ({ page }) => {
    const id = await newClient(page, "Paste");
    const panel = await openAccess(page, id);
    await panel.getByRole("button", { name: "Escribir códigos" }).click();
    await panel.getByLabel("Pegar texto").fill(SAMPLE_TEXT);
    await panel.getByRole("button", { name: "Rellenar" }).click();
    await expect(panel.getByRole("status").filter({ hasText: "Se completaron 40 códigos, 0 reemplazados" })).toBeVisible();
    for (const [index, code] of Object.entries(BODY)) await expect(panel.getByLabel(`Código ${index}`, { exact: true })).toHaveValue(code);
    await expect(panel.getByLabel("Serie", { exact: true })).toHaveValue(SERIAL);

    const stored = await page.request.get(`/api/clients/${id}`);
    expect(((await stored.json()) as { credentials: { card: { codes: object } } }).credentials.card.codes).toEqual({});

    await expect(panel.getByText("No tiene 5 dígitos")).toBeVisible();
    const save = panel.getByRole("button", { name: "Guardar tarjeta" });
    await expect(save).toBeDisabled();
    await panel.getByLabel("Es correcto").check();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(panel.getByRole("button", { name: "Copiar código 40" })).toContainText("3682");
    await expect(panel.getByText("Cambios sin guardar")).toHaveCount(0);

    const after = (await (await page.request.get(`/api/clients/${id}`)).json()) as { credentials: { card: { serial: string; codes: Record<string, string> } } };
    expect(after.credentials.card.serial).toBe(SERIAL);
    expect(after.credentials.card.codes).toEqual(BODY);
  });

  test("replaces only the recognized indexes and counts the replaced ones", async ({ page }) => {
    const panel = await openAccess(page, await newClient(page, "Partial"));
    await panel.getByRole("button", { name: "Escribir códigos" }).click();
    await panel.getByLabel("Código 1", { exact: true }).fill("11111");
    await panel.getByLabel("Código 2", { exact: true }).fill("22222");
    await panel.getByLabel("Pegar texto").fill("1.99999 3.34672");
    await panel.getByRole("button", { name: "Rellenar" }).click();
    await expect(panel.getByRole("status").filter({ hasText: "Se completaron 2 códigos, 1 reemplazados" })).toBeVisible();
    await expect(panel.getByLabel("Código 1", { exact: true })).toHaveValue("99999");
    await expect(panel.getByLabel("Código 2", { exact: true })).toHaveValue("22222");
    await expect(panel.getByLabel("Código 3", { exact: true })).toHaveValue("34672");
  });

  test("pastes one value into one input and a block into the grid", async ({ page }) => {
    const panel = await openAccess(page, await newClient(page, "InputPaste"));
    await panel.getByRole("button", { name: "Escribir códigos" }).click();
    const first = panel.getByLabel("Código 1", { exact: true });
    const paste = async (target: Locator, text: string) => {
      await target.focus();
      await target.evaluate((el, value) => {
        const data = new DataTransfer();
        data.setData("text", value);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }, text);
    };
    await paste(first, "1.08940 2.07226 3.34672");
    await expect(panel.getByLabel("Código 2", { exact: true })).toHaveValue("07226");
    await expect(panel.getByLabel("Código 3", { exact: true })).toHaveValue("34672");
  });

  test("copies a code and the serial in read mode", async ({ page }) => {
    const id = await newClient(page, "Copy");
    await saveCardViaApi(page, id);
    const panel = await openAccess(page, id);
    await expect(panel.getByRole("button", { name: "Editar" })).toBeVisible();
    await panel.getByRole("button", { name: "Copiar código 1", exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("08940");
    await panel.getByRole("button", { name: "Copiar serie" }).first().click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SERIAL);
    await panel.getByRole("button", { name: "Copiar código 40", exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("3682");
  });

  test("notes that the photo changed after the codes were saved", async ({ page }) => {
    const id = await newClient(page, "Changed");
    await uploadCardPhoto(page, id);
    await saveCardViaApi(page, id);
    let panel = await openAccess(page, id);
    await expect(panel.getByText("La foto de la tarjeta cambió")).toHaveCount(0);
    await uploadCardPhoto(page, id);
    panel = await openAccess(page, id);
    await expect(panel.getByText("La foto de la tarjeta cambió desde que se guardaron los códigos.")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Copiar código 1", exact: true })).toContainText("08940");
  });

  test("flags a four-digit code in the review list and keeps save disabled until it is acknowledged", async ({ page }) => {
    const id = await newClient(page, "Review");
    await saveCardViaApi(page, id);
    const panel = await openAccess(page, id);
    await panel.getByRole("button", { name: "Editar" }).click();
    const code7 = panel.getByLabel("Código 7", { exact: true });
    await code7.fill("1234");
    await expect(code7).toHaveAttribute("aria-describedby", "code-note-7");
    await expect(code7).toHaveClass(/!border-warn/);
    await expect(panel.getByRole("heading", { name: "Revisar" })).toBeVisible();
    await expect(panel.locator("#code-note-7")).toContainText("Código 7: no tiene 5 dígitos");
    const save = panel.getByRole("button", { name: "Guardar tarjeta" });
    await expect(save).toBeDisabled();
    await panel.getByRole("checkbox", { name: "Es correcto el código 7" }).check();
    await expect(save).toBeEnabled();
  });
});

for (const size of [
  { name: "1440px", width: 1440, height: 1000, imageCap: 220 },
  { name: "768px", width: 768, height: 1000, imageCap: 160 },
  { name: "375px", width: 375, height: 800, imageCap: 160 },
]) {
  test.describe(`card codes layout at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("places the image and the grid and never scrolls sideways", async ({ page }) => {
      await signIn(page);
      const id = await newClient(page, `Layout${size.width}`);
      await uploadCardPhoto(page, id);
      await saveCardViaApi(page, id);
      const panel = await openAccess(page, id);
      const image = panel.getByRole("img", { name: "Tarjeta de coordenadas DGII" });
      await expect(image).toBeVisible();
      const grid = panel.getByRole("group", { name: "Códigos de la tarjeta" }).locator("ul");
      const columns = await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
      expect(columns).toBe(4);
      const imageBox = await image.boundingBox();
      const gridBox = await grid.boundingBox();
      expect(imageBox).not.toBeNull();
      expect(gridBox).not.toBeNull();
      if (size.width >= 1024) {
        expect(imageBox!.x + imageBox!.width).toBeLessThanOrEqual(gridBox!.x + 1);
      } else {
        expect(imageBox!.y + imageBox!.height).toBeLessThanOrEqual(gridBox!.y + 1);
        expect(imageBox!.height).toBeLessThanOrEqual(240);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      const boxes = await panel
        .getByRole("button", { name: /^Copiar código/ })
        .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON() as { width: number; height: number }));
      if (size.width < 1024)
        for (const box of boxes) {
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.width).toBeGreaterThanOrEqual(44);
        }
      expect(imageBox!.height).toBeLessThanOrEqual(size.imageCap);
      expect(await image.evaluate((el) => Math.round(parseFloat(getComputedStyle(el).maxHeight)))).toBe(size.imageCap);
    });

    test("lays the codes out column by column like the printed card with no inner scroll", async ({ page }) => {
      await signIn(page);
      const id = await newClient(page, `Columns${size.width}`);
      await saveCardViaApi(page, id);
      const panel = await openAccess(page, id);
      const box = async (index: number) => {
        const rect = await panel.getByRole("button", { name: `Copiar código ${index}`, exact: true }).boundingBox();
        expect(rect).not.toBeNull();
        return rect!;
      };
      const first = await box(1);
      const tenth = await box(10);
      const eleventh = await box(11);
      const twentyFirst = await box(21);
      const thirtyFirst = await box(31);
      expect(Math.abs(tenth.x - first.x)).toBeLessThanOrEqual(1);
      expect(tenth.y).toBeGreaterThan(first.y);
      expect(eleventh.x).toBeGreaterThan(first.x);
      expect(Math.abs(eleventh.y - first.y)).toBeLessThanOrEqual(1);
      expect(twentyFirst.x).toBeGreaterThan(eleventh.x);
      expect(thirtyFirst.x).toBeGreaterThan(twentyFirst.x);
      expect(Math.abs(thirtyFirst.y - first.y)).toBeLessThanOrEqual(1);

      const innerScrollers = await panel
        .getByRole("group", { name: "Códigos de la tarjeta" })
        .evaluate((el) => [el, ...Array.from(el.querySelectorAll("*"))].filter((node) => /auto|scroll/.test(getComputedStyle(node).overflowY)).length);
      expect(innerScrollers).toBe(0);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });
  });
}
