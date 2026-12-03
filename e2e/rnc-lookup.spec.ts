import { expect, test, type Page, type Route } from "@playwright/test";
import { signIn } from "./helpers";

let sequence = 0;

function uniqueRnc(): string {
  sequence += 1;
  return `0090${String((Date.now() + sequence * 7907) % 10_000_000).padStart(7, "0")}`;
}

interface Found {
  id: string;
  name: string;
  activity: string;
  estado: string;
}

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function track(page: Page): Promise<{ requests: () => string[] }> {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/rnc/") && !request.url().includes("/local-admin")) seen.push(request.url());
  });
  return { requests: () => seen };
}

async function openNewClient(page: Page): Promise<void> {
  await signIn(page);
  await page.goto("/clients/new");
  await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
}

test.describe("rnc autocomplete", () => {
  test("fills an empty form from the padron and still saves", async ({ page }) => {
    const rnc = uniqueRnc();
    const record: Found = { id: rnc, name: "EMPRESA E2E DGII SRL", activity: "SERVICIOS DE PRUEBA", estado: "ACTIVO" };
    await page.route("**/api/rnc/*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await json(route, { state: "found", record });
    });
    await openNewClient(page);
    const seen = await track(page);
    await page.getByLabel("RNC del Contribuyente").fill("1234");
    await page.waitForTimeout(500);
    expect(seen.requests()).toHaveLength(0);

    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByRole("status").filter({ hasText: "Consultando padrón DGII..." })).toBeVisible();
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue(record.name);
    await expect(page.getByLabel("Actividad Económica Principal")).toHaveValue(record.activity);
    await expect(page.getByText("Completado desde DGII")).toHaveCount(2);
    await expect(page.getByText("DGII Verificado")).toBeVisible();

    await page.getByRole("button", { name: "Crear Cliente" }).click();
    await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  });

  test("keeps what the user typed and offers the DGII value", async ({ page }) => {
    const rnc = uniqueRnc();
    const record: Found = { id: rnc, name: "NOMBRE OFICIAL DGII", activity: "COMERCIO AL POR MENOR", estado: "ACTIVO" };
    await page.route("**/api/rnc/*", (route) => json(route, { state: "found", record }));
    await openNewClient(page);
    await page.getByLabel("Razón Social Oficial").fill("MI NOMBRE");
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByLabel("Actividad Económica Principal")).toHaveValue(record.activity);
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("MI NOMBRE");
    await page.getByRole("button", { name: "Usar el de DGII: NOMBRE OFICIAL DGII" }).click();
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("NOMBRE OFICIAL DGII");
    await expect(page.getByText("Completado desde DGII")).toHaveCount(2);

    await page.getByLabel("Actividad Económica Principal").fill("OTRA ACTIVIDAD");
    await expect(page.getByText("Completado desde DGII")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /Usar el de DGII: COMERCIO/ })).toBeVisible();
  });

  test("warns about a suspended taxpayer without blocking the save", async ({ page }) => {
    const rnc = uniqueRnc();
    await page.route("**/api/rnc/*", (route) => json(route, { state: "found", record: { id: rnc, name: "EMPRESA SUSPENDIDA SRL", activity: "X", estado: "SUSPENDIDO" } }));
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByText("DGII indica estado: SUSPENDIDO")).toBeVisible();
    await page.getByRole("button", { name: "Crear Cliente" }).click();
    await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  });

  test("shows a neutral text when the id is not in the padron and saves", async ({ page }) => {
    const rnc = uniqueRnc();
    await page.route("**/api/rnc/*", (route) => json(route, { state: "not_found" }));
    await openNewClient(page);
    await page.getByLabel("Razón Social Oficial").fill("EMPRESA NUEVA E2E");
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByText("No encontrado en el padrón de DGII. Puede continuar y guardar.")).toBeVisible();
    await expect(page.getByText("DGII Verificado")).toHaveCount(0);
    await page.getByRole("button", { name: "Crear Cliente" }).click();
    await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  });

  test("explains that the padron is still loading and offers a retry", async ({ page }) => {
    const rnc = uniqueRnc();
    let calls = 0;
    await page.route("**/api/rnc/*", (route) => {
      calls += 1;
      return calls === 1
        ? json(route, { state: "unavailable", reason: "not_loaded" })
        : json(route, { state: "found", record: { id: rnc, name: "CARGO DESPUES SRL", activity: "", estado: "ACTIVO" } });
    });
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByText("Padrón DGII no disponible aún. Puede completar los datos manualmente.")).toBeVisible();
    await expect(page.getByText("Se está cargando, vuelva a intentar en unos minutos.")).toBeVisible();
    await page.getByRole("button", { name: "Reintentar" }).click();
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("CARGO DESPUES SRL");
  });

  test("a failed or limited request shows no toast and never blocks saving", async ({ page }) => {
    const rnc = uniqueRnc();
    await page.route("**/api/rnc/*", (route) => json(route, { error: "Error interno del servidor" }, 500));
    await openNewClient(page);
    await page.getByLabel("Razón Social Oficial").fill("EMPRESA SIN PADRON");
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByText("Padrón DGII no disponible aún.")).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "¡Copiado!" })).toHaveCount(0);

    await page.unroute("**/api/rnc/*");
    await page.route("**/api/rnc/*", (route) => json(route, { error: "Demasiadas consultas. Espere un momento." }, 429));
    await page.getByLabel("RNC del Contribuyente").fill(uniqueRnc());
    await expect(page.getByText("Demasiadas consultas. Espere un momento.")).toBeVisible();
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await page.getByRole("button", { name: "Crear Cliente" }).click();
    await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  });

  test("fast typing makes one request", async ({ page }) => {
    const rnc = uniqueRnc();
    await page.route("**/api/rnc/*", (route) => json(route, { state: "not_found" }));
    await openNewClient(page);
    const seen = await track(page);
    await page.getByLabel("RNC del Contribuyente").pressSequentially(rnc, { delay: 40 });
    await expect(page.getByText("No encontrado en el padrón de DGII.")).toBeVisible();
    expect(seen.requests()).toHaveLength(1);
  });

  test("an older response never overwrites a newer one", async ({ page }) => {
    const first = uniqueRnc();
    const second = uniqueRnc();
    await page.route("**/api/rnc/*", async (route) => {
      const id = decodeURIComponent(route.request().url().split("/").pop() ?? "");
      if (id === first) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await json(route, { state: "found", record: { id: first, name: "RESPUESTA VIEJA", activity: "", estado: "ACTIVO" } }).catch(() => undefined);
      } else await json(route, { state: "found", record: { id: second, name: "RESPUESTA NUEVA", activity: "", estado: "ACTIVO" } });
    });
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(first);
    await page.waitForTimeout(450);
    await page.getByLabel("RNC del Contribuyente").fill(second);
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("RESPUESTA NUEVA");
    await page.waitForTimeout(1800);
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("RESPUESTA NUEVA");
  });

  test("opening an existing client does not look anything up", async ({ page }) => {
    await signIn(page);
    const seen = await track(page);
    await page.goto("/clients/c-palmas");
    await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    await expect(page.getByLabel("RNC del Contribuyente")).toHaveValue("40299887769");
    await page.waitForTimeout(600);
    expect(seen.requests()).toHaveLength(0);
    await expect(page.getByText("DGII Verificado")).toHaveCount(0);
  });
});

test.describe("rnc autocomplete review fixes", () => {
  test("clears the autofilled values when the id keeps being typed", async ({ page }) => {
    const prefix = "101010632";
    const full = `${prefix}77`;
    await page.route("**/api/rnc/*", (route) => {
      const id = decodeURIComponent(route.request().url().split("/").pop() ?? "");
      return id === prefix
        ? json(route, { state: "found", record: { id: prefix, name: "EMPRESA DEL PREFIJO SRL", activity: "COMERCIO", estado: "ACTIVO" } })
        : json(route, { state: "not_found" });
    });
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(prefix);
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("EMPRESA DEL PREFIJO SRL");
    await page.getByLabel("RNC del Contribuyente").fill(full);
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("");
    await expect(page.getByLabel("Actividad Económica Principal")).toHaveValue("");
    await expect(page.getByText("No encontrado en el padrón de DGII.")).toBeVisible();
    await expect(page.getByText("Completado desde DGII")).toHaveCount(0);
  });

  test("keeps a name the user typed when the id keeps being typed", async ({ page }) => {
    const prefix = "101010632";
    await page.route("**/api/rnc/*", (route) => json(route, { state: "found", record: { id: prefix, name: "OTRO NOMBRE", activity: "X", estado: "ACTIVO" } }));
    await openNewClient(page);
    await page.getByLabel("Razón Social Oficial").fill("MI NOMBRE");
    await page.getByLabel("RNC del Contribuyente").fill(prefix);
    await expect(page.getByRole("button", { name: "Usar el de DGII: OTRO NOMBRE" })).toBeVisible();
    await page.getByLabel("RNC del Contribuyente").fill(`${prefix}77`);
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("MI NOMBRE");
  });

  test("offers a retry while the padron is still loading", async ({ page }) => {
    const rnc = uniqueRnc();
    let calls = 0;
    await page.route("**/api/rnc/*", (route) => {
      calls += 1;
      return calls === 1
        ? json(route, { state: "unavailable", reason: "loading" })
        : json(route, { state: "found", record: { id: rnc, name: "YA CARGO SRL", activity: "", estado: "ACTIVO" } });
    });
    await openNewClient(page);
    await page.getByLabel("RNC del Contribuyente").fill(rnc);
    await expect(page.getByText("Se está cargando, vuelva a intentar en unos minutos.")).toBeVisible();
    await page.getByRole("button", { name: "Reintentar" }).click();
    await expect(page.getByLabel("Razón Social Oficial")).toHaveValue("YA CARGO SRL");
  });
});
