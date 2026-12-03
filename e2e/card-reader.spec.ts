import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { createClientViaApi, signIn } from "./helpers";

const PIXEL = path.join(__dirname, "fixtures", "pixel.png");

const SERIAL = "0000001191458";

function codes(overrides: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 1; i <= 40; i += 1) out[String(i)] = String(10000 + i * 7);
  return { ...out, ...overrides };
}

interface Draft {
  serial: string | null;
  codes: Record<string, string>;
  flags: Record<string, string[]>;
  serialFlags: string[];
}

function draft(overrides: Partial<Draft> = {}): Draft {
  return { serial: SERIAL, codes: codes(), flags: {}, serialFlags: ["verify"], ...overrides };
}

let sequence = 0;

async function newClient(page: Page, prefix: string, photo = true): Promise<string> {
  sequence += 1;
  const digits = String((Date.now() + sequence * 3331) % 10_000_000).padStart(7, "0");
  const id = await createClientViaApi(page, `0095${digits}`, `E2E ${prefix} ${digits}`);
  if (photo) {
    const response = await page.request.post(`/api/clients/${id}/files`, {
      multipart: { kind: "tarjeta", file: { name: "tarjeta.png", mimeType: "image/png", buffer: fs.readFileSync(PIXEL) } },
    });
    expect(response.status()).toBe(201);
  }
  return id;
}

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function mockReader(
  page: Page,
  options: { available?: boolean; respond?: (route: Route, body: string | null) => Promise<void> } = {},
): Promise<{ posts: () => (string | null)[] }> {
  const posts: (string | null)[] = [];
  await page.route(/\/api\/clients\/[^/]+\/card$/, (route) => {
    if (route.request().method() === "GET") return json(route, { extractionAvailable: options.available ?? true });
    return route.continue();
  });
  await page.route(/\/api\/clients\/[^/]+\/card\/extract$/, (route) => {
    posts.push(route.request().postData());
    return options.respond ? options.respond(route, route.request().postData()) : json(route, draft());
  });
  return { posts: () => posts };
}

async function openAccess(page: Page, id: string): Promise<Locator> {
  await page.goto(`/clients/${id}`);
  await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
  return page.getByRole("heading", { name: "Códigos numerados de la tarjeta DGII" }).locator("xpath=ancestor::section[1]");
}

async function storedCard(page: Page, id: string): Promise<{ serial: string; codes: Record<string, string> }> {
  const response = (await (await page.request.get(`/api/clients/${id}`)).json()) as { credentials: { card: { serial: string; codes: Record<string, string> } } };
  return response.credentials.card;
}

test.describe("optional card reader", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("is hidden when the reader is not available", async ({ page }) => {
    const id = await newClient(page, "Off");
    await mockReader(page, { available: false });
    const panel = await openAccess(page, id);
    await expect(panel.getByRole("button", { name: "Escribir códigos" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Leer tarjeta" })).toHaveCount(0);
  });

  test("is hidden when there is no card image", async ({ page }) => {
    const id = await newClient(page, "NoPhoto", false);
    await mockReader(page);
    const panel = await openAccess(page, id);
    await expect(panel.getByRole("button", { name: "Escribir códigos" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Leer tarjeta" })).toHaveCount(0);
  });

  test("never reads on its own", async ({ page }) => {
    const id = await newClient(page, "Quiet");
    const reader = await mockReader(page);
    const panel = await openAccess(page, id);
    await expect(panel.getByRole("button", { name: "Leer tarjeta" })).toBeVisible();
    await page.getByRole("tab", { name: /IMÁGENES Y ANEXOS/ }).click();
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    await page.reload();
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    await page.waitForTimeout(500);
    expect(reader.posts()).toHaveLength(0);
  });

  test("shows the privacy notice and fills a draft that is only saved on request", async ({ page }) => {
    const id = await newClient(page, "Draft");
    const reader = await mockReader(page, {
      respond: async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        await json(
          route,
          draft({
            serial: "000001191458",
            codes: codes({ "40": "3682", "5": "08?40" }),
            flags: { "40": ["length"], "5": ["unreadable", "length"] },
            serialFlags: ["verify", "length"],
          }),
        );
      },
    });
    const panel = await openAccess(page, id);
    await expect(panel.getByText("La foto de la tarjeta y los códigos se envían al servicio de lectura con IA configurado para leerlos. Revise cada código contra la foto.")).toBeVisible();
    const button = panel.getByRole("button", { name: "Leer tarjeta" });
    await button.click();
    await expect(panel.getByRole("status").filter({ hasText: "Leyendo tarjeta..." })).toBeVisible();
    await expect(button).toBeDisabled();
    await expect(panel.getByLabel("Código 1", { exact: true })).toHaveValue("10007");
    expect(reader.posts()).toHaveLength(1);
    expect(reader.posts()[0]).toBeNull();

    await expect(panel.getByLabel("Serie", { exact: true })).toHaveValue("000001191458");
    await expect(panel.getByText("verificar (longitud distinta de 13)")).toBeVisible();
    await expect(panel.getByLabel("Código 40", { exact: true })).toHaveValue("3682");
    await expect(panel.getByText("longitud distinta de 5").first()).toBeVisible();
    await expect(panel.getByText("ilegible, longitud distinta de 5")).toBeVisible();
    expect((await storedCard(page, id)).codes).toEqual({});

    const save = panel.getByRole("button", { name: "Guardar tarjeta" });
    await expect(save).toBeDisabled();
    await panel.getByLabel("Código 5", { exact: true }).fill("08040");
    await expect(panel.getByText("ilegible")).toHaveCount(0);
    await panel.getByLabel("Es correcto").check();
    await expect(save).toBeEnabled();
    await expect(panel.getByText("verificar (longitud distinta de 13)")).toBeVisible();
    await panel.getByLabel("Serie", { exact: true }).fill(SERIAL);
    await expect(panel.getByText(/verificar/)).toHaveCount(0);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(panel.getByRole("button", { name: "Copiar código 5", exact: true })).toContainText("08040");
    expect((await storedCard(page, id)).serial).toBe(SERIAL);
    await expect(panel.getByRole("button", { name: "Leer tarjeta", exact: true })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Volver a leer tarjeta" })).toBeVisible();
  });

  test("blocks saving while a cell still has an unreadable digit", async ({ page }) => {
    const id = await newClient(page, "Unreadable");
    await mockReader(page, { respond: (route) => json(route, draft({ codes: codes({ "3": "1?345" }), flags: { "3": ["unreadable"] } })) });
    const panel = await openAccess(page, id);
    await panel.getByRole("button", { name: "Leer tarjeta" }).click();
    await expect(panel.getByLabel("Código 3", { exact: true })).toHaveValue("1?345");
    await expect(panel.getByRole("button", { name: "Guardar tarjeta" })).toBeDisabled();
    await expect(panel.getByText("Solo dígitos, de 3 a 8")).toBeVisible();
  });

  test("flags missing codes and leaves them empty", async ({ page }) => {
    const id = await newClient(page, "Missing");
    const partial = codes();
    delete partial["39"];
    delete partial["40"];
    await mockReader(page, { respond: (route) => json(route, draft({ codes: partial, flags: { "39": ["missing"], "40": ["missing"] } })) });
    const panel = await openAccess(page, id);
    await panel.getByRole("button", { name: "Leer tarjeta" }).click();
    await expect(panel.getByLabel("Código 38", { exact: true })).toHaveValue("10266");
    await expect(panel.getByLabel("Código 39", { exact: true })).toHaveValue("");
    await expect(panel.getByText("falta")).toHaveCount(2);
    await expect(panel.getByRole("button", { name: "Guardar tarjeta" })).toBeDisabled();
  });

  test("asks before overwriting codes that were already typed", async ({ page }) => {
    const id = await newClient(page, "Differ");
    await mockReader(page);
    const panel = await openAccess(page, id);
    await panel.getByRole("button", { name: "Escribir códigos" }).click();
    await panel.getByLabel("Código 1", { exact: true }).fill("99999");
    await panel.getByLabel("Código 2", { exact: true }).fill("10014");
    await panel.getByLabel("Serie", { exact: true }).fill("123456");
    await panel.getByRole("button", { name: "Leer tarjeta" }).click();
    await expect(panel.getByLabel("Código 3", { exact: true })).toHaveValue("10021");
    await expect(panel.getByLabel("Código 1", { exact: true })).toHaveValue("99999");
    await expect(panel.getByLabel("Serie", { exact: true })).toHaveValue("123456");
    await expect(panel.getByText("La lectura difiere en 1 códigos ya escritos y en la serie")).toBeVisible();
    await panel.getByRole("button", { name: "Mantener" }).click();
    await expect(panel.getByLabel("Código 1", { exact: true })).toHaveValue("99999");

    await panel.getByRole("button", { name: "Leer tarjeta" }).click();
    await panel.getByRole("button", { name: "Reemplazar", exact: true }).click();
    await expect(panel.getByLabel("Código 1", { exact: true })).toHaveValue("10007");
    await expect(panel.getByLabel("Serie", { exact: true })).toHaveValue(SERIAL);
  });

  test("offers a new reading only after confirming, and keeps the saved codes until saved", async ({ page }) => {
    const id = await newClient(page, "Reread");
    expect((await page.request.put(`/api/clients/${id}/card`, { data: { serial: SERIAL, codes: codes({ "1": "55555" }) } })).status()).toBe(200);
    const reader = await mockReader(page);
    const panel = await openAccess(page, id);
    await expect(panel.getByRole("button", { name: "Leer tarjeta", exact: true })).toHaveCount(0);
    await panel.getByRole("button", { name: "Volver a leer tarjeta" }).click();
    await expect(panel.getByText("Se leerá la foto de nuevo y se enviará otra vez al servicio de lectura con IA.")).toBeVisible();
    await panel.getByRole("button", { name: "Cancelar" }).click();
    expect(reader.posts()).toHaveLength(0);

    await panel.getByRole("button", { name: "Volver a leer tarjeta" }).click();
    await panel.getByRole("button", { name: "Reemplazar y leer" }).click();
    await expect(panel.getByText("La lectura difiere en 1 códigos ya escritos")).toBeVisible();
    expect(reader.posts()).toEqual(['{"replace":true}']);
    expect((await storedCard(page, id)).codes["1"]).toBe("55555");
    await panel.getByRole("button", { name: "Mantener" }).click();
    await panel.getByRole("button", { name: "Cancelar" }).last().click();
    await expect(panel.getByRole("button", { name: "Copiar código 1", exact: true })).toContainText("55555");
  });

  test("a failed reading leaves everything as it was and shows the message inline", async ({ page }) => {
    const id = await newClient(page, "Fail");
    await mockReader(page, { respond: (route) => json(route, { error: "No se pudo leer la tarjeta automáticamente. Puede escribir o pegar los códigos." }, 502) });
    const panel = await openAccess(page, id);
    await panel.getByRole("button", { name: "Leer tarjeta" }).click();
    await expect(panel.getByRole("status").filter({ hasText: "No se pudo leer la tarjeta automáticamente. Puede escribir o pegar los códigos." })).toBeVisible();
    await expect(panel.getByRole("img", { name: "Tarjeta de coordenadas DGII" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Escribir códigos" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Leer tarjeta" })).toBeEnabled();
    await panel.getByRole("button", { name: "Escribir códigos" }).click();
    await panel.getByLabel("Pegar texto").fill("1.08940 2.07226");
    await panel.getByRole("button", { name: "Rellenar" }).click();
    await expect(panel.getByLabel("Código 2", { exact: true })).toHaveValue("07226");
  });
});

test.describe("optional card reader review fixes", () => {
  test("keeps what was typed while the reading is in flight", async ({ page }) => {
    await signIn(page);
    const id = await newClient(page, "Typing");
    await mockReader(page, {
      respond: async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        await json(route, draft());
      },
    });
    const panel = await openAccess(page, id);
    await panel.getByRole("button", { name: "Escribir códigos" }).click();
    await panel.getByLabel("Código 1", { exact: true }).fill("99999");
    await panel.getByRole("button", { name: "Leer tarjeta" }).click();
    await expect(panel.getByRole("status").filter({ hasText: "Leyendo tarjeta..." })).toBeVisible();
    await panel.getByLabel("Código 2", { exact: true }).fill("11111");
    await expect(panel.getByLabel("Código 3", { exact: true })).toHaveValue("10021");
    await expect(panel.getByLabel("Código 1", { exact: true })).toHaveValue("99999");
    await expect(panel.getByLabel("Código 2", { exact: true })).toHaveValue("11111");
    await expect(panel.getByText("La lectura difiere en 2 códigos ya escritos")).toBeVisible();
  });
});
