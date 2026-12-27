import { expect, test, type Locator, type Page } from "@playwright/test";
import { defaultPeriod, monthLabel, monthPickerLabel, previousPeriods } from "../src/lib/compliance";
import { createClientViaApi, signIn } from "./helpers";

const DEFAULT_PERIOD = defaultPeriod();
const OLD_PERIOD = previousPeriods(DEFAULT_PERIOD, 3)[2]!;

let sequence = 0;

function uniqueClient(prefix: string): { rnc: string; name: string } {
  sequence += 1;
  const digits = String((Date.now() + sequence * 7919) % 10_000_000).padStart(7, "0");
  return { rnc: `0060${digits}`, name: `E2E ${prefix} ${digits}` };
}

function cell(page: Page, label: string, name: string, state: string): Locator {
  return page.getByRole("button", { name: new RegExp(`^${label}, ${name}, ${state}`) });
}

async function chooseStatus(dialog: Locator, label: string): Promise<void> {
  await dialog.getByRole("radiogroup", { name: "Estado" }).getByText(label, { exact: true }).click();
}

async function doneCount(page: Page): Promise<number> {
  const text = (await page.getByLabel("Resumen del mes").textContent()) ?? "";
  return Number(/(\d+) completadas/.exec(text)?.[1]);
}

async function markNotApplicable(page: Page, clientId: string, period: string): Promise<void> {
  for (const obligation of ["DGII", "TSS", "INFOTEP"]) {
    const response = await page.request.put(`/api/clients/${clientId}/compliance`, { data: { period, obligation, status: "NO_APLICA" } });
    expect(response.status()).toBe(200);
  }
}

test.describe("compliance board", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("marks a filing as sent and updates the summary", async ({ page }) => {
    const { rnc, name } = uniqueClient("Board");
    await createClientViaApi(page, rnc, name);
    await page.goto("/compliance");
    await expect(page.getByRole("heading", { name: "Cumplimiento mensual" })).toBeVisible();
    await expect(cell(page, "DGII", name, "(pendiente|vencido)")).toBeVisible();
    const before = await doneCount(page);

    await cell(page, "DGII", name, "(pendiente|vencido)").click();
    const dialog = page.getByRole("dialog", { name: new RegExp(`DGII ${name}`) });
    await expect(dialog.getByRole("button", { name: "Guardar" })).toHaveCount(0);
    await chooseStatus(dialog, "Enviado");

    await expect(dialog).toBeHidden();
    await expect(cell(page, "DGII", name, "enviado")).toBeVisible();
    expect(await doneCount(page)).toBe(before + 1);
  });

  test("saves the reference and note of a sent filing when leaving each field", async ({ page }) => {
    const { rnc, name } = uniqueClient("Fields");
    const id = await createClientViaApi(page, rnc, name);
    await page.goto("/compliance");
    await cell(page, "TSS", name, "(pendiente|vencido)").click();
    await chooseStatus(page.getByRole("dialog", { name: new RegExp(`TSS ${name}`) }), "Enviado");
    await expect(cell(page, "TSS", name, "enviado")).toBeVisible();

    await cell(page, "TSS", name, "enviado").click();
    const dialog = page.getByRole("dialog", { name: new RegExp(`TSS ${name}`) });
    const reference = dialog.getByLabel("Número de referencia");
    await reference.fill("REF-E2E-1");
    const savedReference = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes(`/api/clients/${id}/compliance`));
    await reference.press("Enter");
    expect((await savedReference).status()).toBe(200);
    await expect(dialog).toBeVisible();

    const note = dialog.getByLabel("Nota");
    await note.fill("Enviado por e2e");
    const savedNote = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes(`/api/clients/${id}/compliance`));
    await note.blur();
    expect((await savedNote).status()).toBe(200);

    const history = (await (await page.request.get(`/api/clients/${id}/compliance`)).json()) as {
      periods: { period: string; cells: Record<string, { reference: string | null; note: string | null }> }[];
    };
    const saved = history.periods.find((p) => p.period === DEFAULT_PERIOD)!.cells.TSS;
    expect(saved.reference).toBe("REF-E2E-1");
    expect(saved.note).toBe("Enviado por e2e");
  });

  test("asks before deleting a saved reference and keeps it when cancelled", async ({ page }) => {
    const { rnc, name } = uniqueClient("Guard");
    const id = await createClientViaApi(page, rnc, name);
    const seeded = await page.request.put(`/api/clients/${id}/compliance`, { data: { period: DEFAULT_PERIOD, obligation: "INFOTEP", status: "ENVIADO", reference: "KEEP-ME" } });
    expect(seeded.status()).toBe(200);
    await page.goto("/compliance");
    await cell(page, "INFOTEP", name, "enviado").click();
    const dialog = page.getByRole("dialog", { name: new RegExp(`INFOTEP ${name}`) });
    let puts = 0;
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().includes("/compliance")) puts += 1;
    });
    await chooseStatus(dialog, "Pendiente");
    await expect(dialog.getByRole("alertdialog")).toContainText("Se borrarán la referencia");
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog.getByRole("radio", { name: "Enviado" })).toBeChecked();
    expect(puts).toBe(0);

    await chooseStatus(dialog, "Pendiente");
    await dialog.getByRole("button", { name: "Borrar y cambiar" }).click();
    await expect(dialog).toBeHidden();
    await expect(cell(page, "INFOTEP", name, "(pendiente|vencido)")).toBeVisible();
    expect(puts).toBe(1);
  });

  test("keeps the dialog open and shows the server error when saving fails", async ({ page }) => {
    const { rnc, name } = uniqueClient("Fail");
    await createClientViaApi(page, rnc, name);
    await page.route("**/api/clients/*/compliance", async (route) => {
      if (route.request().method() === "PUT") await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Referencia inválida" }) });
      else await route.continue();
    });
    await page.goto("/compliance");
    await cell(page, "TSS", name, "(pendiente|vencido)").click();
    const dialog = page.getByRole("dialog", { name: new RegExp(`TSS ${name}`) });
    await chooseStatus(dialog, "Enviado");
    await expect(dialog.getByRole("alert")).toContainText("Referencia inválida");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "Pendiente" })).toBeChecked();
  });

  test("shows overdue cells for a period two months before the default", async ({ page }) => {
    const { rnc, name } = uniqueClient("Overdue");
    await createClientViaApi(page, rnc, name);
    await page.goto("/compliance");
    await page.getByLabel("Mes", { exact: true }).selectOption({ label: monthPickerLabel(OLD_PERIOD) });
    await expect(cell(page, "TSS", name, "vencido")).toBeVisible();
    await expect(cell(page, "DGII", name, "vencido")).toBeVisible();
    await expect(cell(page, "INFOTEP", name, "vencido")).toBeVisible();
  });

  test("hides clients with nothing left to do when only pending is on", async ({ page }) => {
    const done = uniqueClient("Done");
    const open = uniqueClient("Open");
    const doneId = await createClientViaApi(page, done.rnc, done.name);
    await createClientViaApi(page, open.rnc, open.name);
    await markNotApplicable(page, doneId, DEFAULT_PERIOD);
    await page.goto("/compliance");
    await expect(cell(page, "DGII", done.name, "no aplica")).toBeVisible();
    await page.getByRole("switch", { name: "Solo pendientes" }).click();
    await expect(cell(page, "DGII", done.name, "no aplica")).toHaveCount(0);
    await expect(cell(page, "DGII", open.name, "(pendiente|vencido)")).toBeVisible();
  });
});

test.describe("send summary", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("offers whatsapp and email links and logs the send", async ({ page }) => {
    const { rnc, name } = uniqueClient("Send");
    const id = await createClientViaApi(page, rnc, name, { phones: ["(809) 555-0192"], emails: ["cliente@e2e.do"] });
    await page.goto("/compliance");
    await page.getByRole("button", { name: `Enviar resumen a ${name}`, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `Enviar resumen a ${name}` });
    await expect(dialog.getByTestId("compliance-message")).toContainText(`Hola ${name}, en ${monthLabel(DEFAULT_PERIOD)}`);
    const whatsapp = dialog.getByRole("link", { name: /WhatsApp/ });
    const mail = dialog.getByRole("link", { name: /Correo/ });
    await expect(whatsapp).toHaveAttribute("href", /^https:\/\/wa\.me\/18095550192\?text=/);
    await expect(mail).toHaveAttribute("href", /^mailto:cliente@e2e\.do\?subject=/);
    await expect(dialog.getByRole("button", { name: "Copiar mensaje" })).toBeVisible();

    await whatsapp.evaluate((el) => el.addEventListener("click", (event) => event.preventDefault(), true));
    const logged = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes(`/api/clients/${id}/compliance/send`));
    await whatsapp.click();
    expect((await logged).status()).toBe(200);

    const audit = (await (await page.request.get("/api/audit")).json()) as { action: string; entityId: string | null; detail: string | null }[];
    expect(audit.some((a) => a.action === "compliance.send" && a.entityId === id && a.detail === `${DEFAULT_PERIOD} whatsapp`)).toBe(true);
  });

  test("falls back to copying when the client has no contacts", async ({ page }) => {
    const { rnc, name } = uniqueClient("NoContact");
    await createClientViaApi(page, rnc, name);
    await page.goto("/compliance");
    await page.getByRole("button", { name: `Enviar resumen a ${name}`, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `Enviar resumen a ${name}` });
    await expect(dialog.getByText("Este cliente no tiene teléfono ni correo válidos. Puede copiar el mensaje.")).toBeVisible();
    await expect(dialog.getByRole("link")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Copiar mensaje" })).toBeVisible();
  });

  test("warns when the send cannot be logged but keeps the link", async ({ page }) => {
    const { rnc, name } = uniqueClient("LogFail");
    await createClientViaApi(page, rnc, name, { phones: ["829-555-0144"] });
    await page.route("**/compliance/send", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Error interno del servidor" }) }),
    );
    await page.goto("/compliance");
    await page.getByRole("button", { name: `Enviar resumen a ${name}`, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `Enviar resumen a ${name}` });
    const whatsapp = dialog.getByRole("link", { name: /WhatsApp/ });
    await whatsapp.evaluate((el) => el.addEventListener("click", (event) => event.preventDefault(), true));
    await whatsapp.click();
    await expect(page.getByRole("alert").filter({ hasText: "No se pudo registrar el envío" })).toBeVisible();
    await expect(whatsapp).toHaveAttribute("href", /^https:\/\/wa\.me\/18295550144\?text=/);
  });
});

test.describe("client workspace tab", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("lists twelve periods and reuses the cell dialog", async ({ page }) => {
    const { rnc, name } = uniqueClient("Tab");
    const id = await createClientViaApi(page, rnc, name);
    await page.goto(`/clients/${id}`);
    await page.getByRole("tab", { name: "CUMPLIMIENTO" }).click();
    await expect(page.getByTestId("compliance-period")).toHaveCount(12);
    await expect(page.getByRole("heading", { name: monthLabel(DEFAULT_PERIOD) })).toBeVisible();

    await cell(page, "DGII", name, "(pendiente|vencido)").first().click();
    const dialog = page.getByRole("dialog", { name: new RegExp(`DGII ${name}`) });
    await chooseStatus(dialog, "No aplica");
    await expect(dialog).toBeHidden();
    await expect(cell(page, "DGII", name, "no aplica")).toHaveCount(1);
  });

  test("asks to save the client first when it does not exist yet", async ({ page }) => {
    await page.goto("/clients/new");
    await page.getByRole("tab", { name: "CUMPLIMIENTO" }).click();
    await expect(page.getByText("Guarde el cliente para ver el cumplimiento.")).toBeVisible();
  });
});

test.describe("dashboard card and header link", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("counts the real missing obligations and links to the board", async ({ page }) => {
    const board = (await (await page.request.get("/api/compliance")).json()) as { summary: { pending: number; overdue: number } };
    await page.goto("/");
    const card = page.getByRole("link", { name: /OBLIGACIONES PENDIENTES/ });
    await expect(card.getByTestId("metric-value")).toHaveText(String(board.summary.pending + board.summary.overdue));
    await expect(card).toContainText(`${board.summary.overdue} vencidas · ${board.summary.pending} por vencer`);
    await card.click();
    await expect(page).toHaveURL(/\/compliance$/);
  });

  test("degrades only the card when the compliance service fails", async ({ page }) => {
    await page.route(/\/api\/compliance(\?.*)?$/, (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Error interno del servidor" }) }),
    );
    await page.goto("/");
    const card = page.getByRole("link", { name: /OBLIGACIONES PENDIENTES/ });
    await expect(card.getByTestId("metric-value")).toHaveText("—");
    await expect(card).toContainText("Servicio no disponible");
    await expect(page.getByText("CLIENTES ACTIVOS")).toBeVisible();
    await expect(page.getByText("COMERCIAL LAS PALMAS, S.R.L.").first()).toBeVisible();
  });

  test("shows the header link on every main page and navigates to the board", async ({ page }) => {
    for (const path of ["/", "/clients", "/compliance"]) {
      await page.goto(path);
      await expect(page.getByRole("link", { name: "Cumplimiento", exact: true })).toBeVisible();
    }
    await page.goto("/clients");
    await page.getByRole("link", { name: "Cumplimiento", exact: true }).click();
    await expect(page).toHaveURL(/\/compliance$/);
    await expect(page.getByRole("heading", { name: "Cumplimiento mensual" })).toBeVisible();
  });
});

test.describe("compliance dialog review fixes", () => {
  test("stays open with the error when the pending reference cannot be saved on close", async ({ page }) => {
    await signIn(page);
    const { rnc, name } = uniqueClient("CloseFail");
    const id = await createClientViaApi(page, rnc, name);
    expect((await page.request.put(`/api/clients/${id}/compliance`, { data: { period: DEFAULT_PERIOD, obligation: "DGII", status: "ENVIADO" } })).status()).toBe(200);
    await page.goto("/compliance");
    await cell(page, "DGII", name, "enviado").click();
    const dialog = page.getByRole("dialog", { name: new RegExp(`DGII ${name}`) });
    await page.route("**/api/clients/*/compliance", async (route) => {
      if (route.request().method() === "PUT") await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Referencia inválida" }) });
      else await route.continue();
    });
    await dialog.getByLabel("Número de referencia").fill("NO-SE-GUARDA");
    await page.keyboard.press("Escape");
    await expect(dialog.getByRole("alert").filter({ hasText: "Referencia inválida" }).first()).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Número de referencia")).toHaveValue("NO-SE-GUARDA");
    await page.unroute("**/api/clients/*/compliance");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
