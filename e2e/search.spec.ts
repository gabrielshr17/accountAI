import { expect, test, type Locator, type Page } from "@playwright/test";
import { createClientViaApi, signIn } from "./helpers";

function searchInput(page: Page): Locator {
  return page.getByRole("combobox", { name: "Buscar cliente" });
}

async function optionTexts(page: Page): Promise<string[]> {
  return page.getByRole("option").allInnerTexts();
}

test.describe("keyboard search", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("navigates the suggestions with the keyboard and opens a client with Enter (AC9)", async ({ page }) => {
    const digits = String(Date.now()).slice(-6);
    await createClientViaApi(page, `0093${digits}0`, `E2E Alfa ${digits}`);
    await createClientViaApi(page, `0094${digits}0`, `E2E Beta ${digits}`);
    await page.reload();
    const input = searchInput(page);
    await input.click();
    await input.fill("a");
    const options = page.getByRole("option");
    await expect(options.nth(2)).toBeVisible();
    await expect(input).toHaveAttribute("aria-expanded", "true");
    await expect(input).toHaveAttribute("aria-autocomplete", "list");
    await expect(page.getByRole("listbox")).toBeVisible();

    await input.press("ArrowDown");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
    const firstId = await options.nth(0).getAttribute("id");
    await expect(input).toHaveAttribute("aria-activedescendant", firstId ?? "");

    await input.press("ArrowDown");
    await input.press("ArrowDown");
    await expect(options.nth(2)).toHaveAttribute("aria-selected", "true");

    await input.press("ArrowUp");
    await input.press("ArrowUp");
    await input.press("ArrowUp");
    const last = (await options.count()) - 1;
    await expect(options.nth(last)).toHaveAttribute("aria-selected", "true");

    await input.press("Home");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
    await input.press("End");
    await expect(options.nth(last)).toHaveAttribute("aria-selected", "true");

    await input.press("Home");
    await input.press("ArrowDown");
    await input.press("ArrowDown");
    const target = options.nth(2);
    const targetName = (await target.locator("span").first().innerText()).trim();
    await input.press("Enter");
    await expect(page).toHaveURL(/\/clients\/[^/]+$/);
    await expect(page.getByRole("heading", { level: 1, name: targetName })).toBeVisible();
  });

  test("Escape closes the list first and clears the query second (AC9)", async ({ page }) => {
    const input = searchInput(page);
    await input.click();
    await input.fill("a");
    await expect(page.getByRole("listbox")).toBeVisible();
    await input.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(input).toHaveValue("a");
    await input.press("Escape");
    await expect(input).toHaveValue("");
  });

  test("opens the first result with Enter when nothing is highlighted", async ({ page }) => {
    const input = searchInput(page);
    await input.click();
    await input.fill("9988776");
    await expect(page.getByRole("option", { name: /COMERCIAL LAS PALMAS/ })).toBeVisible();
    await input.press("Enter");
    await expect(page).toHaveURL(/\/clients\/[^/]+$/);
    await expect(page.getByRole("heading", { name: "COMERCIAL LAS PALMAS, S.R.L." })).toBeVisible();
  });

  test("a click on an option still opens the client and hover highlights it", async ({ page }) => {
    const input = searchInput(page);
    await input.click();
    await input.fill("9988776");
    const option = page.getByRole("option", { name: /COMERCIAL LAS PALMAS/ });
    await option.hover();
    await expect(option).toHaveAttribute("aria-selected", "true");
    await option.click();
    await expect(page).toHaveURL(/\/clients\/[^/]+$/);
  });

  test("shows a non-option message when nothing matches", async ({ page }) => {
    const input = searchInput(page);
    await input.click();
    await input.fill("zzzzqqqq");
    await expect(page.getByText("Sin resultados")).toBeVisible();
    await expect(page.getByRole("option")).toHaveCount(0);
  });

  test("lists recently opened clients first when the empty search gains focus (AC10)", async ({ page }) => {
    const digits = String(Date.now()).slice(-7);
    const name = `E2E Reciente ${digits}`;
    const id = await createClientViaApi(page, `0092${digits}`, name);
    await page.goto(`/clients/${id}`);
    await expect(page.getByRole("heading", { name })).toBeVisible();

    await page.goto("/");
    await expect(page.getByText("ACCIONES PRINCIPALES DEL SISTEMA")).toBeVisible();
    const input = searchInput(page);
    await input.focus();
    await expect(page.getByText("Recientes", { exact: true })).toBeVisible();
    await expect(page.getByRole("option").first()).toContainText(name);
  });

  test("falls back to Clientes without errors when storage throws (AC10)", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      Storage.prototype.getItem = () => {
        throw new Error("storage blocked");
      };
      Storage.prototype.setItem = () => {
        throw new Error("storage blocked");
      };
    });
    await page.goto("/");
    await expect(page.getByText("ACCIONES PRINCIPALES DEL SISTEMA")).toBeVisible();
    await searchInput(page).focus();
    await expect(page.getByText("Clientes", { exact: true })).toBeVisible();
    expect((await optionTexts(page)).length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("slash focuses the search and Ctrl+K works from anywhere (AC11)", async ({ page }) => {
    const input = searchInput(page);
    await expect(input).not.toBeFocused();
    await page.keyboard.press("/");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");

    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await input.blur();
    await expect(input).not.toBeFocused();
    await page.keyboard.press("Control+k");
    await expect(input).toBeFocused();
  });

  test("slash typed inside another input is a normal character (AC11)", async ({ page }) => {
    await page.getByRole("button", { name: "Menú de usuario" }).click();
    await page.getByRole("button", { name: "Cambiar contraseña" }).click();
    const other = page.getByLabel("Contraseña actual");
    await other.click();
    await page.keyboard.type("a/b");
    await expect(other).toHaveValue("a/b");
    await expect(searchInput(page)).not.toBeFocused();
  });

  test("slash typed inside the search goes into the query", async ({ page }) => {
    const input = searchInput(page);
    await input.click();
    await page.keyboard.type("a/b");
    await expect(input).toHaveValue("a/b");
  });

  test("ignores the slash shortcut while a modal is open", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("ACCIONES PRINCIPALES DEL SISTEMA")).toBeVisible();
    await page.getByRole("button", { name: "Menú de usuario" }).click();
    await page.getByRole("button", { name: "Cambiar contraseña" }).click();
    const dialog = page.getByRole("dialog", { name: "Cambiar contraseña" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cerrar" }).focus();
    await page.keyboard.press("/");
    await expect(searchInput(page)).not.toBeFocused();
    await page.keyboard.press("Control+k");
    await expect(searchInput(page)).not.toBeFocused();
  });
});

test.describe("search in the client file", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  async function twoClients(page: Page): Promise<{ currentId: string; currentName: string; otherId: string; otherName: string }> {
    const digits = String(Date.now()).slice(-6);
    const currentName = `E2E Actual ${digits}`;
    const currentId = await createClientViaApi(page, `0095${digits}0`, currentName);
    const otherName = `E2E Destino ${digits}`;
    const otherId = await createClientViaApi(page, `0096${digits}0`, otherName);
    return { currentId, currentName, otherId, otherName };
  }

  test("slash focuses the search and Enter jumps to another client (AC2)", async ({ page }) => {
    const { currentId, otherId, otherName } = await twoClients(page);
    await page.goto(`/clients/${currentId}`);
    await expect(page.getByRole("combobox", { name: "Buscar cliente" })).toHaveCount(1);
    await page.keyboard.press("/");
    const input = searchInput(page);
    await expect(input).toBeFocused();
    await input.fill(otherName);
    await expect(page.getByRole("option", { name: new RegExp(otherName) })).toBeVisible();
    await input.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/clients/${otherId}$`));
    await expect(page.getByRole("heading", { level: 1, name: otherName })).toBeVisible();
  });

  test("asks before leaving with unsaved changes and honors the answer (AC3)", async ({ page }) => {
    const { currentId, otherId, otherName } = await twoClients(page);
    await page.goto(`/clients/${currentId}`);
    await page.getByRole("tab", { name: /DATOS DE LA EMPRESA/ }).click();
    const activity = page.getByLabel("Actividad Económica Principal");
    await activity.fill("Cambio sin guardar");

    const messages: string[] = [];
    let accept = false;
    page.on("dialog", (dialog) => {
      messages.push(dialog.message());
      void (accept ? dialog.accept() : dialog.dismiss());
    });

    const input = searchInput(page);
    await input.click();
    await input.fill(otherName);
    await input.press("Enter");
    await expect.poll(() => messages.length).toBe(1);
    expect(messages[0]).toBe("Hay cambios sin guardar en este expediente. ¿Salir sin guardar?");
    await expect(page).toHaveURL(new RegExp(`/clients/${currentId}$`));
    await expect(activity).toHaveValue("Cambio sin guardar");
    await expect(input).toHaveValue(otherName);
    await expect(page.getByRole("option", { name: new RegExp(otherName) })).toBeVisible();

    accept = true;
    await input.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/clients/${otherId}$`));
    expect(messages).toHaveLength(2);
  });

  test("choosing the current client keeps the URL and shows no dialog (AC5)", async ({ page }) => {
    const { currentId, currentName } = await twoClients(page);
    await page.goto(`/clients/${currentId}`);
    await page.getByRole("tab", { name: /DATOS DE LA EMPRESA/ }).click();
    await page.getByLabel("Actividad Económica Principal").fill("Cambio sin guardar");

    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });

    const input = searchInput(page);
    await input.click();
    await input.fill(currentName);
    await expect(page.getByRole("option", { name: new RegExp(currentName) })).toBeVisible();
    await input.press("Enter");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/clients/${currentId}$`));
    expect(dialogs).toEqual([]);
  });
});
