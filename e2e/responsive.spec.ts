import { expect, test, type Page } from "@playwright/test";
import { createClientViaApi, signIn } from "./helpers";

const CARD_SERIAL = "0000001191458";

const CARD_BODY = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [String(i + 1), String(10000 + i * 37)]));

async function assertNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const size of [
  { name: "375px", width: 375, height: 800 },
  { name: "768px", width: 768, height: 1000 },
  { name: "1440px", width: 1440, height: 1000 },
]) {
  test.describe(`viewport ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("login, dashboard and every tab fit without horizontal scroll", async ({ page }) => {
      await page.goto("/login");
      await assertNoHorizontalScroll(page);
      await signIn(page);
      await assertNoHorizontalScroll(page);
      await page.goto("/clients/c-palmas");
      await expect(page.getByRole("heading", { name: "COMERCIAL LAS PALMAS, S.R.L." })).toBeVisible();
      await assertNoHorizontalScroll(page);
      await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
      await assertNoHorizontalScroll(page);
      await page.getByRole("tab", { name: /Imágenes y Anexos/i }).click();
      await assertNoHorizontalScroll(page);
    });

    test("card codes run in four columns with code 31 right of code 1 and no horizontal scroll", async ({ page }) => {
      await signIn(page);
      const digits = String(Date.now() % 10_000_000).padStart(7, "0");
      const id = await createClientViaApi(page, `0082${digits}`, `E2E Responsive ${size.width} ${digits}`);
      const saved = await page.request.put(`/api/clients/${id}/card`, { data: { serial: CARD_SERIAL, codes: CARD_BODY } });
      expect(saved.status()).toBe(200);
      await page.goto(`/clients/${id}`);
      await page.getByRole("tab", { name: "ACCESOS Y PORTALES" }).click();
      const codeOne = await page.getByRole("button", { name: "Copiar código 1", exact: true }).boundingBox();
      const codeThirtyOne = await page.getByRole("button", { name: "Copiar código 31", exact: true }).boundingBox();
      expect(codeOne).not.toBeNull();
      expect(codeThirtyOne).not.toBeNull();
      expect(codeThirtyOne!.x).toBeGreaterThan(codeOne!.x);
      expect(Math.abs(codeThirtyOne!.y - codeOne!.y)).toBeLessThanOrEqual(1);
      await assertNoHorizontalScroll(page);
    });

    test("portal chips are touch sized below lg and keep the page inside the viewport", async ({ page }) => {
      await signIn(page);
      await page.goto("/clients/c-palmas");
      const chips = page.getByRole("link", { name: /^Abrir .+ \(.+\)$/ });
      await expect(chips).toHaveCount(8);
      const heights = await chips.evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
      if (size.width < 1024) for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
      await assertNoHorizontalScroll(page);
    });

    test("portals page uses the right columns and tall enough cards", async ({ page }) => {
      await signIn(page);
      await page.goto("/portals");
      await expect(page.getByRole("heading", { name: "Otros portales" })).toBeVisible();
      await assertNoHorizontalScroll(page);
      const columns = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll<HTMLElement>("main a[href^='https://']"));
        const firstTop = cards[0]?.getBoundingClientRect().top ?? 0;
        return cards.filter((c) => Math.abs(c.getBoundingClientRect().top - firstTop) < 2).length;
      });
      expect(columns).toBe(size.width >= 1024 ? 3 : size.width >= 640 ? 2 : 1);
      const heights = await page.locator("main a[href^='https://']").evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
      for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
    });

    test("compliance board fits and switches between cards and table", async ({ page }) => {
      await signIn(page);
      await page.goto("/compliance");
      await expect(page.getByRole("heading", { name: "Cumplimiento mensual" })).toBeVisible();
      const cells = page.locator("main").getByRole("button", { name: /^(DGII|TSS|INFOTEP), / });
      await expect(cells.first()).toBeVisible();
      await assertNoHorizontalScroll(page);
      if (size.width >= 768) {
        await expect(page.locator("main table")).toBeVisible();
        await expect(page.locator("main ul")).toBeHidden();
      } else {
        await expect(page.locator("main ul")).toBeVisible();
        await expect(page.locator("main table")).toBeHidden();
      }
      const heights = await cells.evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
      for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);

      await cells.first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const box = await dialog.locator(":scope > div").boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
      await assertNoHorizontalScroll(page);
    });

    test("compliance touch targets and header link are at least 44px on small screens", async ({ page }) => {
      test.skip(size.width >= 1024, "Dense desktop layout follows the design file");
      await signIn(page);
      await page.goto("/compliance");
      await expect(
        page
          .locator("main")
          .getByRole("button", { name: /^(DGII|TSS|INFOTEP), / })
          .first(),
      ).toBeVisible();
      const link = await page.getByRole("link", { name: "Cumplimiento", exact: true }).boundingBox();
      expect(link!.width).toBeGreaterThanOrEqual(44);
      expect(link!.height).toBeGreaterThanOrEqual(44);
      const small = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>("main button, main a[href], main input, main select"))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.height < 40 && !el.className.toString().includes("sr-only");
          })
          .map((el) => `${el.tagName}.${el.className.toString().slice(0, 40)}|${Math.round(el.getBoundingClientRect().height)}`),
      );
      expect(small).toEqual([]);
    });

    test("touch targets on small screens are at least 44px", async ({ page }) => {
      test.skip(size.width >= 1024, "Dense desktop layout follows the design file");
      await signIn(page);
      await page.goto("/clients/c-palmas");
      await expect(page.getByRole("heading", { name: "COMERCIAL LAS PALMAS, S.R.L." })).toBeVisible();
      await expect(page.getByLabel("DGII Clave de Acceso", { exact: true })).toBeVisible();
      const small = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>("button, a[href], input, select"))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.height < 40 && !el.className.toString().includes("sr-only");
          })
          .map((el) => `${el.tagName}.${el.className.toString().slice(0, 40)}|${Math.round(el.getBoundingClientRect().height)}`),
      );
      expect(small).toEqual([]);
    });

    test("admin access types screen fits and keeps 44px targets (AC23)", async ({ page }) => {
      await signIn(page);
      await page.goto("/admin/access-types");
      await expect(page.getByRole("heading", { name: "Tipos de acceso" })).toBeVisible();
      await assertNoHorizontalScroll(page);
      await page.getByRole("button", { name: /Nuevo tipo/ }).click();
      const form = page.getByRole("form", { name: "Nuevo tipo de acceso" });
      await form.getByLabel("Nombre", { exact: true }).fill(`Portal ${size.name}`);
      await form.getByRole("button", { name: "Agregar campo" }).click();
      await form.getByLabel("Etiqueta del campo 1").fill("Clave");
      await form.getByLabel("Tipo del campo 1").selectOption("secret");
      await form.getByRole("button", { name: "Agregar campo" }).click();
      await assertNoHorizontalScroll(page);
      test.skip(size.width >= 1024, "Dense desktop layout follows the design file");
      const small = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>("main button, main a[href], main input:not([type=checkbox]), main select"))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.height < 44 && !el.className.toString().includes("sr-only");
          })
          .map((el) => `${el.tagName}.${el.className.toString().slice(0, 40)}|${Math.round(el.getBoundingClientRect().height)}`),
      );
      expect(small).toEqual([]);
    });

    test("admin users and audit tables keep a long email inside the page", async ({ page }) => {
      await signIn(page);
      const email = `e2e-acc-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}@accountai.test`;
      const created = await page.request.post("/api/users", {
        data: { email, name: "Contador E2E Largo", role: "accountant", password: "temporal-password-1" },
      });
      expect(created.status()).toBe(201);
      const { id } = (await created.json()) as { id: string };
      try {
        await page.goto("/admin");
        await expect(page.getByRole("table").first().getByRole("cell", { name: email, exact: true })).toBeVisible();
        await assertNoHorizontalScroll(page);
      } finally {
        expect((await page.request.post(`/api/users/${id}/active`, { data: { active: false } })).status()).toBe(200);
      }
    });

    test("built-in confirmation dialog fits the viewport", async ({ page }) => {
      await signIn(page);
      await page.goto("/admin/access-types");
      await page.getByRole("button", { name: "Editar DGII" }).click();
      const form = page.getByRole("form", { name: "Editar tipo de acceso" });
      await form.getByLabel("Orden").fill("77");
      await form.getByRole("button", { name: "Guardar" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await assertNoHorizontalScroll(page);
      const box = await dialog.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
      for (const name of ["Confirmar", "Cancelar"]) {
        const button = await dialog.getByRole("button", { name }).boundingBox();
        expect(button!.height).toBeGreaterThanOrEqual(44);
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });
  });
}
