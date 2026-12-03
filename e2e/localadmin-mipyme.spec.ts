import { expect, test, type Page, type Route } from "@playwright/test";
import { signIn } from "./helpers";

let sequence = 0;

function uniqueRnc(): string {
  sequence += 1;
  return `0091${String((Date.now() + sequence * 7919) % 10_000_000).padStart(7, "0")}`;
}

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

function idOf(route: Route): string {
  const parts = new URL(route.request().url()).pathname.split("/");
  const index = parts.indexOf("rnc");
  return decodeURIComponent(parts[index + 1] ?? "");
}

async function mockPadron(page: Page, name = "EMPRESA E2E LOCAL SRL"): Promise<void> {
  await page.route("**/api/rnc/*", (route) => json(route, { state: "found", record: { id: idOf(route), name, activity: "SERVICIOS DE PRUEBA", estado: "ACTIVO" } }));
}

async function openNewClient(page: Page): Promise<void> {
  await signIn(page);
  await page.goto("/clients/new");
  await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
}

const localAdminField = (page: Page) => page.getByLabel("Administración Local DGII");

test.describe("administracion local autofill", () => {
  test("fills an empty field with the DGII value, marks it and saves", async ({ page }) => {
    const rnc = uniqueRnc();
    await mockPadron(page);
    await page.route("**/api/rnc/*/local-admin*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await json(route, { state: "found", localAdmin: "ADM LOCAL GGC" });
    });
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByRole("status").filter({ hasText: "Consultando Administración Local..." })).toBeVisible();
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL GGC");
    await expect(page.getByText("Completado desde DGII")).toHaveCount(3);

    await page.getByRole("button", { name: "Crear Cliente" }).click();
    await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
    await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL GGC");
  });

  test("keeps a typed value and offers the DGII one", async ({ page }) => {
    const rnc = uniqueRnc();
    await mockPadron(page);
    await page.route("**/api/rnc/*/local-admin*", (route) => json(route, { state: "found", localAdmin: "ADM LOCAL GGC" }));
    await openNewClient(page);
    await localAdminField(page).fill("ADM LOCAL MIA");
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    const offer = page.getByRole("button", { name: "Usar el de DGII: ADM LOCAL GGC" });
    await expect(offer).toBeVisible();
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL MIA");
    await offer.click();
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL GGC");
    await expect(offer).toHaveCount(0);
    await expect(page.getByText("Completado desde DGII")).toHaveCount(3);
  });

  test("offers nothing when the typed value equals the DGII one", async ({ page }) => {
    const rnc = uniqueRnc();
    await mockPadron(page);
    await page.route("**/api/rnc/*/local-admin*", (route) => json(route, { state: "found", localAdmin: "ADM LOCAL GGC" }));
    await openNewClient(page);
    await localAdminField(page).fill("ADM LOCAL GGC");
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("EMPRESA E2E LOCAL SRL");
    await page.waitForTimeout(500);
    await expect(page.getByRole("button", { name: /Usar el de DGII: ADM LOCAL/ })).toHaveCount(0);
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL GGC");
  });

  test("shows a note and retry when DGII is unavailable, padron still fills, retry succeeds", async ({ page }) => {
    const rnc = uniqueRnc();
    let calls = 0;
    const urls: string[] = [];
    await mockPadron(page);
    await page.route("**/api/rnc/*/local-admin*", (route) => {
      calls += 1;
      urls.push(route.request().url());
      return calls === 1 ? json(route, { state: "unavailable" }) : json(route, { state: "found", localAdmin: "ADM LOCAL GGC" });
    });
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByText("No se pudo consultar la Administración Local en DGII. Puede escribirla a mano.")).toBeVisible();
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("EMPRESA E2E LOCAL SRL");
    await expect(page.getByLabel("Actividad Económica Principal")).toHaveValue("SERVICIOS DE PRUEBA");
    await expect(page.getByText("Padrón DGII no disponible aún.")).toHaveCount(0);
    await expect(localAdminField(page)).toHaveValue("");

    await page.getByRole("button", { name: "Reintentar Administración Local" }).click();
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL GGC");
    await expect(page.getByText("No se pudo consultar la Administración Local en DGII.")).toHaveCount(0);
    expect(urls).toHaveLength(2);
    expect(urls[0].endsWith("?refresh=1")).toBe(false);
    expect(urls[1].endsWith("?refresh=1")).toBe(true);
  });

  test("a retry refresh is consumed once: A, B, A is not a refresh", async ({ page }) => {
    const rncA = uniqueRnc();
    const rncB = uniqueRnc();
    const urls: string[] = [];
    await mockPadron(page);
    await page.route("**/api/rnc/*/local-admin*", (route) => {
      urls.push(route.request().url());
      return urls.length === 1 ? json(route, { state: "unavailable" }) : json(route, { state: "not_found" });
    });
    await openNewClient(page);
    const rncField = page.getByLabel("RNC del Contribuyente");
    await rncField.fill(rncA);
    await page.getByRole("button", { name: "Reintentar Administración Local" }).click();
    await expect.poll(() => urls.length).toBe(2);
    expect(urls[1].endsWith("?refresh=1")).toBe(true);
    await rncField.fill(rncB);
    await expect.poll(() => urls.length).toBe(3);
    await rncField.fill(rncA);
    await expect.poll(() => urls.length).toBe(4);
    expect(urls[2].endsWith("?refresh=1")).toBe(false);
    expect(urls[3].endsWith("?refresh=1")).toBe(false);
  });

  test("a rate limited lookup keeps the field editable and the form saves", async ({ page }) => {
    const rnc = uniqueRnc();
    await mockPadron(page);
    await page.route("**/api/rnc/*/local-admin*", (route) => json(route, { error: "Demasiadas consultas. Espere un momento." }, 429));
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByText("No se pudo consultar la Administración Local en DGII. Puede escribirla a mano.")).toBeVisible();
    await localAdminField(page).fill("ADM LOCAL A MANO");
    await page.getByRole("button", { name: "Crear Cliente" }).click();
    await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  });

  test("not found and no local admin show no note", async ({ page }) => {
    await mockPadron(page);
    await page.route("**/api/rnc/*/local-admin*", (route) => json(route, { state: "no_local_admin" }));
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(uniqueRnc());
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("EMPRESA E2E LOCAL SRL");
    await page.waitForTimeout(500);
    await expect(page.getByText("No se pudo consultar la Administración Local en DGII.")).toHaveCount(0);
    await expect(localAdminField(page)).toHaveValue("");
  });

  test("a response for a previous RNC is ignored after the RNC changes", async ({ page }) => {
    const first = uniqueRnc();
    const second = uniqueRnc();
    await mockPadron(page);
    await page.route("**/api/rnc/*/local-admin*", async (route) => {
      if (idOf(route) === first) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await json(route, { state: "found", localAdmin: "ADM LOCAL VIEJA" }).catch(() => undefined);
      } else await json(route, { state: "found", localAdmin: "ADM LOCAL NUEVA" });
    });
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(first);
    await page.waitForTimeout(450);
    await page.getByLabel("RNC del Contribuyente").fill(second);
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL NUEVA");
    await page.waitForTimeout(1800);
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL NUEVA");
    await expect(page.getByText("ADM LOCAL VIEJA")).toHaveCount(0);
  });

  test("editing the RNC clears an untouched autofill but keeps an edited value", async ({ page }) => {
    const prefix = "101010632";
    await mockPadron(page);
    await page.route("**/api/rnc/*/local-admin*", (route) =>
      idOf(route) === prefix ? json(route, { state: "found", localAdmin: "ADM LOCAL GGC" }) : json(route, { state: "not_found" }),
    );
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(prefix);
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL GGC");
    await page.getByLabel("RNC del Contribuyente").fill(`${prefix}77`);
    await expect(localAdminField(page)).toHaveValue("");

    await page.getByLabel("RNC del Contribuyente").fill(prefix);
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL GGC");
    await localAdminField(page).fill("ADM LOCAL GGC EDITADA");
    await page.getByLabel("RNC del Contribuyente").fill(`${prefix}77`);
    await expect(localAdminField(page)).toHaveValue("ADM LOCAL GGC EDITADA");
  });
});

test.describe("mipyme credentials", () => {
  test("prefills the user with the RNC, keeps values after saving and shows them in the quick view", async ({ page }) => {
    const rnc = uniqueRnc();
    await page.route("**/api/rnc/*/local-admin*", (route) => json(route, { state: "not_found" }));
    await page.route("**/api/rnc/*", (route) => json(route, { state: "not_found" }));
    await openNewClient(page);
    await page.getByLabel("Razón Social Oficial").fill(`EMPRESA MIPYME ${rnc}`);
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await page.getByRole("tab", { name: /Accesos y Portales/i }).click();

    await expect(page.getByRole("heading", { name: "MIPyME - Ventanilla Virtual" })).toBeVisible();
    await expect(page.getByLabel("MIPyME Usuario", { exact: true })).toHaveValue(rnc);
    await expect(page.getByLabel("MIPyME Contraseña", { exact: true })).toHaveValue("");

    await page.getByLabel("MIPyME Contraseña", { exact: true }).fill("Mipyme#2026");
    await page.getByRole("button", { name: "Crear Cliente" }).click();
    await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);

    await page.reload();
    await page.getByRole("tab", { name: /Accesos y Portales/i }).click();
    await expect(page.getByLabel("MIPyME Usuario", { exact: true })).toHaveValue(rnc);
    await expect(page.getByLabel("MIPyME Contraseña", { exact: true })).toHaveValue("Mipyme#2026");

    await page.goto("/clients");
    await page.getByRole("listitem").filter({ hasText: rnc }).getByRole("button", { name: "Credenciales" }).click();
    const dialog = page.getByRole("dialog", { name: "Credenciales" });
    await expect(dialog.getByRole("textbox", { name: "MIPyME Usuario" })).toHaveValue(rnc);
    await expect(dialog.getByRole("textbox", { name: "MIPyME Contraseña" })).toHaveValue("Mipyme#2026");
  });

  test("never overwrites a typed user and does not refill after clearing it", async ({ page }) => {
    const rnc = uniqueRnc();
    await page.route("**/api/rnc/*/local-admin*", (route) => json(route, { state: "not_found" }));
    await page.route("**/api/rnc/*", (route) => json(route, { state: "not_found" }));
    await openNewClient(page);
    await page.getByRole("tab", { name: /Accesos y Portales/i }).click();
    await page.getByLabel("MIPyME Usuario", { exact: true }).fill("usuario-manual");
    await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await page.getByRole("tab", { name: /Accesos y Portales/i }).click();
    await expect(page.getByLabel("MIPyME Usuario", { exact: true })).toHaveValue("usuario-manual");

    await page.getByLabel("MIPyME Usuario", { exact: true }).fill("");
    await page.waitForTimeout(300);
    await expect(page.getByLabel("MIPyME Usuario", { exact: true })).toHaveValue("");

    await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    await page.getByRole("tab", { name: /Accesos y Portales/i }).click();
    await page.waitForTimeout(300);
    await expect(page.getByLabel("MIPyME Usuario", { exact: true })).toHaveValue("");
  });
});
