import { expect, test, type Locator, type Page } from "@playwright/test";
import { emptyClientInput } from "../src/lib/types";
import { createClientViaApi, signIn, signInAs } from "./helpers";

const SISALRIL_ID = "builtin-sisalril";
const SISALRIL_URL = "https://virtual.sisalril.gob.do/ofv";
const ACCOUNTANT_TEMP_PASSWORD = "E2E-Temp-Acc-2026";
const ACCOUNTANT_PASSWORD = "E2E-Acc-Password-2026";

interface StoredClient {
  rnc: string;
  credentials: { dgii: { email: string }; sisalril: { user: string; password: string } };
}

async function setSisalrilActive(page: Page, active: boolean): Promise<void> {
  const response = await page.request.put(`/api/access-types/${SISALRIL_ID}`, { data: { active } });
  expect(response.status()).toBe(200);
}

async function readClient(page: Page, id: string): Promise<StoredClient> {
  const response = await page.request.get(`/api/clients/${id}`);
  expect(response.status()).toBe(200);
  return (await response.json()) as StoredClient;
}

async function createAccountant(page: Page, clientId: string): Promise<{ id: string; email: string }> {
  const email = `e2e-acc-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}@accountai.test`;
  const response = await page.request.post("/api/users", {
    data: { email, name: "Contador E2E", role: "accountant", password: ACCOUNTANT_TEMP_PASSWORD, clientIds: [clientId] },
  });
  expect(response.status()).toBe(201);
  const created = (await response.json()) as { id: string };
  return { id: created.id, email };
}

async function completeAccountantPasswordChange(accountantPage: Page, email: string): Promise<void> {
  expect((await accountantPage.request.post("/api/auth/login", { data: { user: email, password: ACCOUNTANT_TEMP_PASSWORD } })).status()).toBe(200);
  const changed = await accountantPage.request.post("/api/auth/password", { data: { current: ACCOUNTANT_TEMP_PASSWORD, next: ACCOUNTANT_PASSWORD } });
  expect(changed.status()).toBe(200);
}

async function openForm(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: /Nuevo tipo/ }).click();
  const form = page.getByRole("form", { name: "Nuevo tipo de acceso" });
  await expect(form).toBeVisible();
  return form;
}

async function restoreSisalril(page: Page): Promise<void> {
  const current = await page.request.get("/api/access-types");
  const types = ((await current.json()) as { accessTypes: { id: string; url: string }[] }).accessTypes;
  if (types.find((t) => t.id === SISALRIL_ID)?.url === SISALRIL_URL) return;
  const preview = await page.request.put(`/api/access-types/${SISALRIL_ID}`, { data: { url: SISALRIL_URL, dryRun: true } });
  const { confirmToken } = (await preview.json()) as { confirmToken: string };
  const applied = await page.request.put(`/api/access-types/${SISALRIL_ID}`, { data: { url: SISALRIL_URL, confirm: true, confirmToken } });
  expect(applied.status()).toBe(200);
}

test.describe("admin access types", () => {
  const createdClientIds: string[] = [];

  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test.afterEach(async ({ page }) => {
    for (const id of createdClientIds.splice(0)) {
      expect([200, 204]).toContain((await page.request.delete(`/api/clients/${id}`)).status());
    }
  });

  test("admin creates a type with every kind, sees it in a client tab and deactivates it", async ({ page }) => {
    const clientId = await createClientViaApi(page, "00698765432", "E2E Tipos Acceso");
    createdClientIds.push(clientId);
    await page.goto("/admin/access-types");
    await expect(page.getByRole("heading", { name: "Tipos de acceso" })).toBeVisible();
    await expect(page.getByTestId("access-type-dgii")).toContainText("Integrado");

    const form = await openForm(page);
    await form.getByLabel("Nombre", { exact: true }).fill("Portal Equis");
    await form.getByLabel("Nombre corto").fill("PEQ");
    await expect(form.getByLabel("Identificador (slug)")).toHaveValue("portal-equis");
    await form.getByLabel("URL del portal").fill("https://equis.example.do/login");

    const kinds = ["text", "secret", "email", "phone", "url"];
    const labels = ["Usuario Equis", "Clave Equis", "Correo Equis", "Telefono Equis", "Sitio Equis"];
    for (let i = 0; i < kinds.length; i++) {
      await form.getByRole("button", { name: "Agregar campo" }).click();
      await form.getByLabel(`Etiqueta del campo ${i + 1}`).fill(labels[i]!);
      await form.getByLabel(`Tipo del campo ${i + 1}`).selectOption(kinds[i]!);
    }
    await expect(form.getByLabel("Clave del campo 2")).toHaveValue("clave_equis");
    await form.getByRole("button", { name: "Subir campo 5" }).click();
    await expect(form.getByLabel("Etiqueta del campo 4")).toHaveValue("Sitio Equis");
    await form.getByRole("button", { name: "Bajar campo 4" }).click();
    await form.getByRole("button", { name: "Guardar" }).click();

    await expect(page.getByRole("status")).toContainText("Portal Equis creado");
    const row = page.getByTestId("access-type-portal-equis");
    await expect(row).toBeVisible();
    await expect(row).not.toContainText("Integrado");

    await page.goto(`/clients/${clientId}`);
    await expect(page.getByRole("region", { name: "Portal Equis" })).toBeVisible();

    await page.goto("/admin/access-types");
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Desactivar Portal Equis" }).click();
    await expect(page.getByTestId("access-type-portal-equis")).toContainText("Inactivo");

    await page.goto(`/clients/${clientId}`);
    await expect(page.getByRole("heading", { name: "E2E Tipos Acceso" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Portal Equis" })).toHaveCount(0);
  });

  test("shows server validation and duplicate messages", async ({ page }) => {
    await page.goto("/admin/access-types");
    const form = await openForm(page);
    await form.getByRole("button", { name: "Guardar" }).click();
    await expect(form.getByText("El nombre es obligatorio")).toBeVisible();
    await expect(form.getByText("Ingrese una URL válida")).toBeVisible();

    await form.getByLabel("Nombre", { exact: true }).fill("Duplicado");
    await form.getByLabel("Nombre corto").fill("DUP");
    await form.getByLabel("Identificador (slug)").fill("dgii");
    await form.getByLabel("URL del portal").fill("https://dup.example.do");
    await form.getByRole("button", { name: "Agregar campo" }).click();
    await form.getByLabel("Etiqueta del campo 1").fill("Usuario");
    await form.getByRole("button", { name: "Guardar" }).click();
    await expect(form.getByRole("alert").filter({ hasText: /identificador/i })).toBeVisible();
  });

  test("built-in edit shows old and new, Escape cancels, Confirmar applies (AC32)", async ({ page }) => {
    const newUrl = `${SISALRIL_URL}-e2e`;
    try {
      await page.goto("/admin/access-types");
      const trigger = page.getByRole("button", { name: "Editar SISALRIL" });
      await trigger.click();
      const form = page.getByRole("form", { name: "Editar tipo de acceso" });
      await expect(form.getByLabel("Identificador (slug)")).toBeDisabled();
      await form.getByLabel("URL del portal").fill(newUrl);
      await form.getByRole("button", { name: "Guardar" }).click();

      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("URL");
      await expect(dialog).toContainText(SISALRIL_URL);
      await expect(dialog).toContainText(newUrl);
      for (const name of ["Confirmar", "Cancelar"]) {
        const box = await dialog.getByRole("button", { name }).boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press("Tab");
        expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      const unchanged = await page.request.get("/api/access-types");
      const list = ((await unchanged.json()) as { accessTypes: { id: string; url: string }[] }).accessTypes;
      expect(list.find((t) => t.id === SISALRIL_ID)?.url).toBe(SISALRIL_URL);

      await form.getByRole("button", { name: "Guardar" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.getByRole("dialog").getByRole("button", { name: "Confirmar" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("status")).toContainText("SISALRIL actualizado");
      const applied = await page.request.get("/api/access-types");
      const after = ((await applied.json()) as { accessTypes: { id: string; url: string }[] }).accessTypes;
      expect(after.find((t) => t.id === SISALRIL_ID)?.url).toBe(newUrl);
    } finally {
      await restoreSisalril(page);
    }
  });

  test("admin deactivates a built-in, its card disappears from the client tab, and reactivating restores it", async ({ page }) => {
    const clientId = await createClientViaApi(page, "00698765433", "E2E Toggle Integrado");
    createdClientIds.push(clientId);
    const cardHeading = page.getByRole("heading", { name: /SISALRIL - Superintendencia/ });
    try {
      await page.goto("/admin/access-types");
      const row = page.getByTestId("access-type-sisalril");
      const toggle = page.getByRole("button", { name: "Desactivar SISALRIL" });
      const box = await toggle.boundingBox();
      if ((page.viewportSize()?.width ?? 1440) < 1024) expect(box!.height).toBeGreaterThanOrEqual(44);
      page.once("dialog", (dialog) => void dialog.accept());
      await toggle.click();
      await expect(row).toContainText("Inactivo");
      await expect(page.getByRole("status")).toContainText("SISALRIL desactivado");
      const activate = page.getByRole("button", { name: "Activar SISALRIL" });
      await expect(activate).toBeVisible();
      await expect(activate).toBeFocused();

      await page.goto(`/clients/${clientId}`);
      await expect(page.getByRole("heading", { name: /DGII - Oficina Virtual/ })).toBeVisible();
      await expect(cardHeading).toHaveCount(0);

      await page.goto("/admin/access-types");
      await page.getByRole("button", { name: "Activar SISALRIL" }).click();
      await expect(row).toContainText("Activo");
      await expect(page.getByRole("status")).toContainText("SISALRIL activado");
      await expect(page.getByRole("button", { name: "Desactivar SISALRIL" })).toBeFocused();

      await page.goto(`/clients/${clientId}`);
      await expect(cardHeading).toBeVisible();
    } finally {
      const reactivate = await page.request.put(`/api/access-types/${SISALRIL_ID}`, { data: { active: true } });
      expect(reactivate.status()).toBe(200);
    }
  });

  test("an accountant does not see the inactive SISALRIL card but keeps the DGII card", async ({ page, browser }) => {
    const clientId = await createClientViaApi(page, "00698765434", "E2E Acc Visibilidad");
    createdClientIds.push(clientId);
    const accountant = await createAccountant(page, clientId);
    const accountantContext = await browser.newContext();
    const accountantPage = await accountantContext.newPage();
    try {
      await completeAccountantPasswordChange(accountantPage, accountant.email);
      await setSisalrilActive(page, false);
      await signInAs(accountantPage, accountant.email, ACCOUNTANT_PASSWORD);

      await accountantPage.goto(`/clients/${clientId}`);
      await accountantPage.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
      await expect(accountantPage.getByRole("heading", { name: /DGII - Oficina Virtual/ })).toBeVisible();
      await expect(accountantPage.getByRole("heading", { name: /SISALRIL - Superintendencia/ })).toHaveCount(0);
    } finally {
      await setSisalrilActive(page, true);
      expect((await page.request.post(`/api/users/${accountant.id}/active`, { data: { active: false } })).status()).toBe(200);
      await accountantContext.close();
    }
  });

  test("when the access type catalog fails every built-in card still shows", async ({ page }) => {
    const clientId = await createClientViaApi(page, "00698765435", "E2E Catalogo Caido");
    createdClientIds.push(clientId);
    try {
      await setSisalrilActive(page, false);
      await page.route("**/api/access-types", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Error interno" }) }));
      await page.goto(`/clients/${clientId}`);
      await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
      await expect(page.getByRole("heading", { name: /SISALRIL - Superintendencia/ })).toBeVisible();
      await expect(page.getByText(/Catálogo no disponible/)).toBeVisible();
    } finally {
      await page.unroute("**/api/access-types");
      await setSisalrilActive(page, true);
    }
  });

  test("saving a client while SISALRIL is inactive keeps its stored credentials", async ({ page }) => {
    const input = emptyClientInput();
    input.rnc = "00698765436";
    input.name = "E2E Guardar Inactivo";
    input.credentials.certificado.password = "CertDigital#2026";
    input.credentials.sisalril = { user: "sisalril-keep", password: "Sisalril-Keep-2026" };
    const response = await page.request.post("/api/clients", { data: input });
    expect(response.status()).toBe(201);
    const clientId = ((await response.json()) as { id: string }).id;
    createdClientIds.push(clientId);
    const dgiiEmail = "dgii-cambiado@accountai.test";
    try {
      await setSisalrilActive(page, false);
      await page.goto(`/clients/${clientId}`);
      await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
      await page.getByLabel("DGII Correo Registrado", { exact: true }).fill(dgiiEmail);
      await page.getByRole("button", { name: "Guardar Cambios" }).click();

      await expect.poll(async () => (await readClient(page, clientId)).credentials.dgii.email).toBe(dgiiEmail);
      const stored = await readClient(page, clientId);
      expect(stored.credentials.sisalril.user).toBe("sisalril-keep");
      expect(stored.credentials.sisalril.password).toBe("Sisalril-Keep-2026");
    } finally {
      await setSisalrilActive(page, true);
    }
  });

  test("a new type without fields shows the error and creates nothing", async ({ page }) => {
    await page.goto("/admin/access-types");
    const form = await openForm(page);
    await form.getByLabel("Nombre", { exact: true }).fill("Portal Sin Campos");
    await form.getByLabel("Nombre corto").fill("PSC");
    await form.getByLabel("URL del portal").fill("https://sincampos.example.do/login");
    await form.getByRole("button", { name: "Guardar" }).click();
    await expect(form.getByRole("alert").filter({ hasText: "Agregue al menos un campo para que el acceso aparezca en las fichas" })).toBeVisible();
    await expect(page.getByTestId("access-type-portal-sin-campos")).toHaveCount(0);
    const list = await page.request.get("/api/access-types");
    const types = ((await list.json()) as { accessTypes: { slug: string }[] }).accessTypes;
    expect(types.some((t) => t.slug === "portal-sin-campos")).toBe(false);
  });

  test("the API refuses to empty the fields of a custom type", async ({ page }) => {
    const slug = `e2e-sin-vaciar-${Date.now()}`;
    const created = await page.request.post("/api/access-types", {
      data: {
        slug,
        name: "E2E Sin Vaciar",
        shortName: "ESV",
        url: "https://sinvaciar.example.do/login",
        group: "consulta",
        fields: [{ key: "usuario", label: "Usuario", kind: "text", required: true }],
      },
    });
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    try {
      const emptied = await page.request.put(`/api/access-types/${id}`, { data: { fields: [] } });
      expect(emptied.status()).toBe(400);
      expect(((await emptied.json()) as { error: string }).error).toBe("Agregue al menos un campo para que el acceso aparezca en las fichas");
      const renamed = await page.request.put(`/api/access-types/${id}`, { data: { name: "E2E Sin Vaciar 2" } });
      expect(renamed.status()).toBe(200);
    } finally {
      expect([200, 204]).toContain((await page.request.delete(`/api/access-types/${id}`)).status());
    }
  });
});
