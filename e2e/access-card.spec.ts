import { expect, test, type Page } from "@playwright/test";
import { createClientViaApi, signIn } from "./helpers";

interface StoredCard {
  type: string;
  user: string;
  password: string;
  matrix: Record<string, string>;
  serial: string;
  codes: Record<string, string>;
}

interface StoredClient {
  credentials: { card: StoredCard; sisalril: { user: string } };
}

const OLD_CARD = { type: "Matriz 5x5", user: "card-user", password: "card-pass-1", matrix: { A1: "45" } };
const CODES: Record<string, string> = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [String(i + 1), String(10000 + i * 137).slice(0, 5)]));
const SERIAL = "0000001191458";

async function readClient(page: Page, id: string): Promise<StoredClient> {
  const response = await page.request.get(`/api/clients/${id}`);
  expect(response.status()).toBe(200);
  return (await response.json()) as StoredClient;
}

const createdIds: string[] = [];

async function seedClientWithOldCard(page: Page): Promise<string> {
  const digits = String(Date.now() % 10_000_000).padStart(7, "0");
  const id = await createClientViaApi(page, `0090${digits}`, `E2E AccessCard ${digits}`);
  createdIds.push(id);
  const current = (await readClient(page, id)) as unknown as { credentials: Record<string, unknown> } & Record<string, unknown>;
  const updated = {
    ...current,
    credentials: { ...current.credentials, card: { ...(current.credentials.card as object), ...OLD_CARD } },
  };
  expect((await page.request.put(`/api/clients/${id}`, { data: updated })).status()).toBe(200);
  expect((await page.request.put(`/api/clients/${id}/card`, { data: { serial: SERIAL, codes: CODES } })).status()).toBe(200);
  return id;
}

async function expectPanelShowsCodes(page: Page): Promise<void> {
  const panel = page.getByRole("heading", { name: "Códigos numerados de la tarjeta DGII" }).locator("xpath=ancestor::section[1]");
  await expect(panel.getByRole("button", { name: "Editar" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Copiar código 1", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Copiar serie" }).first()).toBeVisible();
}

test.describe("access tab without the old DGII card", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test.afterEach(async ({ page }) => {
    for (const id of createdIds.splice(0)) {
      expect([200, 204]).toContain((await page.request.delete(`/api/clients/${id}`)).status());
    }
  });

  test("does not render the old card block but keeps the numbered codes panel", async ({ page }) => {
    const id = await seedClientWithOldCard(page);
    await page.goto(`/clients/${id}`);
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    await expect(page.getByRole("heading", { name: "Códigos numerados de la tarjeta DGII" })).toBeVisible();
    await expect(page.getByText("Tarjeta de Códigos DGII", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Matriz Activa")).toHaveCount(0);
    await expect(page.getByLabel("Tarjeta Tipo", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Coordenadas rápidas para autorización DGII")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Copiar A1" })).toHaveCount(0);
    await expectPanelShowsCodes(page);
  });

  test("keeps old card fields and saved codes after saving another credential", async ({ page }) => {
    const id = await seedClientWithOldCard(page);
    await page.goto(`/clients/${id}`);
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    await page.getByLabel("SISALRIL Usuario", { exact: true }).fill("sisalril-edited");
    await page.getByRole("button", { name: "Guardar Cambios" }).click();
    await expect.poll(async () => (await readClient(page, id)).credentials.sisalril.user).toBe("sisalril-edited");
    const { card } = (await readClient(page, id)).credentials;
    expect(card).toMatchObject({ ...OLD_CARD, serial: SERIAL, codes: CODES });
    await page.reload();
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    await expectPanelShowsCodes(page);
  });
});

interface CustomClient {
  credentials: { custom?: Record<string, Record<string, string>> };
}

test.describe("access tab dynamic catalog", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test.afterEach(async ({ page }) => {
    for (const id of createdIds.splice(0)) {
      expect([200, 204]).toContain((await page.request.delete(`/api/clients/${id}`)).status());
    }
  });

  async function newClientId(page: Page): Promise<string> {
    const digits = String(Date.now() % 10_000_000).padStart(7, "0");
    const id = await createClientViaApi(page, `0091${digits}`, `E2E Uaf ${digits}`);
    createdIds.push(id);
    return id;
  }

  test("shows the UAF card with its link and persists the saved values", async ({ page }) => {
    const id = await newClientId(page);
    await page.goto(`/clients/${id}`);
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    const card = page.getByRole("region", { name: "UAF - GoAML" });
    await expect(card).toBeVisible();
    await expect(card.getByRole("link", { name: /goaml\.uaf\.gob\.do/ })).toHaveAttribute("href", "https://goaml.uaf.gob.do/Account/LogOn");
    await card.getByLabel("Usuario", { exact: true }).fill("uaf-user");
    await card.getByLabel("Clave", { exact: true }).fill("uaf-secret-1");
    await page.getByRole("button", { name: "Guardar Cambios" }).click();
    await expect
      .poll(async () => Object.values(((await (await page.request.get(`/api/clients/${id}`)).json()) as CustomClient).credentials.custom ?? {}).flatMap((v) => Object.values(v)))
      .toEqual(expect.arrayContaining(["uaf-user", "uaf-secret-1"]));
    await page.reload();
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    const reloaded = page.getByRole("region", { name: "UAF - GoAML" });
    await expect(reloaded.getByLabel("Usuario", { exact: true })).toHaveValue("uaf-user");
  });

  test("degrades only the catalog area when the catalog request fails", async ({ page }) => {
    const id = await newClientId(page);
    await page.route("**/api/access-types", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "fallo" }) }));
    await page.goto(`/clients/${id}`);
    await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
    await expect(page.getByText("Catálogo no disponible")).toBeVisible();
    await expect(page.getByRole("region", { name: "UAF - GoAML" })).toHaveCount(0);
    await page.getByLabel("SISALRIL Usuario", { exact: true }).fill("still-works");
    await expect(page.getByLabel("SISALRIL Usuario", { exact: true })).toHaveValue("still-works");
  });

  test("portals page falls back to the static list with a notice", async ({ page }) => {
    await page.route("**/api/access-types", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "fallo" }) }));
    await page.goto("/portals");
    await expect(page.getByText("Catálogo no disponible")).toBeVisible();
    await expect(page.getByRole("link", { name: /DGII - Oficina Virtual/ })).toBeVisible();
  });

  test("portals page lists UAF from the catalog", async ({ page }) => {
    await page.goto("/portals");
    await expect(page.getByRole("link", { name: /goaml\.uaf\.gob\.do/ })).toBeVisible();
    await expect(page.getByText("Catálogo no disponible")).toHaveCount(0);
  });
});
