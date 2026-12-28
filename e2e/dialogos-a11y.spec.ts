import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test.describe("modal dialog accessibility", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("traps focus and closes on Escape in the password dialog", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /menú de usuario/i }).click();
    await page.getByRole("button", { name: "Cambiar contraseña", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Cambiar contraseña" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog).toHaveAttribute("aria-labelledby", "password-dialog-title");

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press("Tab");
      const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
      expect(inside).toBe(true);
    }

    await page.keyboard.press("Shift+Tab");
    const stillInside = await dialog.evaluate((el) => el.contains(document.activeElement));
    expect(stillInside).toBe(true);

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("focuses first element, traps focus, closes on Escape and restores focus in the user dialog", async ({ page }) => {
    await page.goto("/admin");
    const trigger = page.getByRole("button", { name: "Nuevo usuario" });
    await trigger.focus();
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "Nuevo usuario" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog).toHaveAttribute("aria-labelledby", "user-dialog-title");

    const initiallyInside = await dialog.evaluate((el) => el.contains(document.activeElement));
    expect(initiallyInside).toBe(true);

    for (let i = 0; i < 16; i += 1) {
      await page.keyboard.press("Tab");
      const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
      expect(inside).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});
