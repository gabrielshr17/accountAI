import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

const DEMO_RNC = "40299887769";

test.describe("copy actions", () => {
  test.beforeEach(async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await signIn(page);
  });

  test("copies the raw rnc digits from the client header and confirms", async ({ page }) => {
    await page.goto("/clients/c-palmas");
    const button = page.getByRole("button", { name: "Copiar RNC" });
    await button.click();
    await expect(page.getByRole("status")).toHaveText("¡Copiado!");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DEMO_RNC);
  });

  test("copies digits only when the typed rnc has dashes", async ({ page }) => {
    await page.goto("/clients/new");
    await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    await page.getByLabel("RNC del Contribuyente").fill("402-99887-769");
    await page.getByRole("button", { name: "Copiar RNC" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DEMO_RNC);
  });

  test("has no copy button before an rnc is typed", async ({ page }) => {
    await page.goto("/clients/new");
    await expect(page.getByRole("button", { name: "Copiar RNC" })).toHaveCount(0);
  });

  test("copies the rnc from a row of the clients list", async ({ page }) => {
    await page.goto("/clients");
    await page.getByRole("button", { name: /Copiar RNC de COMERCIAL LAS PALMAS/ }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DEMO_RNC);
  });

  test("falls back to selection copy when navigator.clipboard is unavailable", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      const copied: string[] = [];
      (window as unknown as { __copied: string[] }).__copied = copied;
      const original = document.execCommand.bind(document);
      document.execCommand = (command: string, ...rest: [boolean?, string?]) => {
        if (command === "copy") {
          const active = document.activeElement;
          if (active instanceof HTMLTextAreaElement) copied.push(active.value);
        }
        return original(command, ...rest);
      };
    });
    await page.goto("/clients/c-palmas");
    await page.getByRole("button", { name: "Copiar RNC" }).click();
    await expect(page.getByRole("status")).toHaveText("¡Copiado!");
    expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([DEMO_RNC]);
  });

  test("the copy button is at least 44px tall and wide at 375px without horizontal scroll", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/clients/c-palmas");
    const box = await page.getByRole("button", { name: "Copiar RNC" }).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
