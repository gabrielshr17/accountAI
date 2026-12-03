import path from "node:path";
import { expect, test, type Locator } from "@playwright/test";
import { createClientViaApi, signIn } from "./helpers";

test.describe("authentication", () => {
  test("redirects anonymous visitors to the login page", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("rejects wrong credentials and accepts the right ones", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Usuario o Correo Electrónico").fill("e2e@accountai.test");
    await page.getByLabel("Contraseña", { exact: true }).fill("wrong-password");
    await page.getByRole("button", { name: /Ingresar al Sistema/ }).click();
    await expect(page.locator('p[role="alert"]')).toContainText("Credenciales inválidas");
    await signIn(page);
    await expect(page.getByText("Lic. E2E Tester")).toBeVisible();
  });

  test("logs out and blocks the session afterwards", async ({ page }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Menú de usuario" }).click();
    await page.getByRole("button", { name: /Cerrar sesión/ }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe("dashboard and search", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("shows metrics and recent expedientes", async ({ page }) => {
    await expect(page.getByText("COMERCIAL LAS PALMAS, S.R.L.").first()).toBeVisible();
    await page.getByRole("button", { name: /Pendientes DGII/ }).click();
    await expect(page.getByText("DISTRIBUIDORA CARIBE, S.R.L.")).toBeVisible();
    await expect(page.getByText("COMERCIAL LAS PALMAS, S.R.L.")).toHaveCount(0);
  });

  test("filters instantly by RNC digits", async ({ page }) => {
    await page.getByPlaceholder(/Buscar cliente/).fill("9988776");
    await expect(page.getByRole("option", { name: /COMERCIAL LAS PALMAS/ })).toBeVisible();
    await page.getByPlaceholder(/Buscar cliente/).fill("zzzz");
    await expect(page.getByText("Sin resultados")).toBeVisible();
  });

  test("shows pending clients in the notification bell", async ({ page }) => {
    await page.getByRole("button", { name: "Notificaciones" }).click();
    await expect(page.getByText("Declaración pendiente")).toBeVisible();
  });

  test("opens credentials dialog and masks passwords", async ({ page }) => {
    await page.getByRole("button", { name: "Credenciales" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Credenciales" });
    await expect(dialog.getByText("Credenciales — COMERCIAL LAS PALMAS, S.R.L.")).toBeVisible();
    await expect(dialog.locator('input[type="password"]').first()).toBeVisible();
  });
});

test.describe("expediente", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page
      .getByRole("link", { name: /Abrir Expediente/ })
      .first()
      .click();
    await expect(page.getByRole("heading", { name: "COMERCIAL LAS PALMAS, S.R.L." })).toBeVisible();
  });

  test("passwords are masked and can be revealed and copied", async ({ page }) => {
    const dgiiField = page.getByLabel("DGII Clave de Acceso", { exact: true });
    await expect(dgiiField).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Revelar" }).first().click();
    await expect(dgiiField).toHaveAttribute("type", "text");
    await expect(dgiiField).toHaveValue("PALMAS2026");
    await page.getByRole("button", { name: "Copiar DGII Clave de Acceso" }).click();
    await expect(page.getByText("¡Copiado!")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("PALMAS2026");
  });

  test("shows every required portal including SISALRIL and TSS questions", async ({ page }) => {
    for (const title of [
      "DGII - Oficina Virtual (OFV)",
      "TSS - Tesorería de la Seguridad Social",
      "SISALRIL",
      "SIRLA (Min. Trabajo)",
      "IDOPPRIL",
      "ERP Facturación",
      "Libro de Ventas",
    ]) {
      await expect(page.getByRole("heading", { name: new RegExp(title.replace(/[()]/g, "\\$&")) })).toBeVisible();
    }
    await expect(page.getByText("PREGUNTAS Y RESPUESTAS SECRETAS")).toBeVisible();
    await expect(page.getByLabel("Pregunta 3", { exact: true })).toHaveValue("¿Color de su primer vehículo?");
  });

  test("access cards fill both columns without a tall empty gap", async ({ page }) => {
    const cards = page.getByTestId("access-cards");
    await expect(cards.getByRole("heading", { name: "Documentos e Imágenes Anexas" })).toBeVisible();
    const columnBottoms = await cards.evaluate((grid) => {
      const bottoms = new Map<number, number>();
      for (const card of Array.from(grid.children)) {
        const rect = card.getBoundingClientRect();
        const left = Math.round(rect.left);
        bottoms.set(left, Math.max(bottoms.get(left) ?? 0, rect.bottom));
      }
      return Array.from(bottoms.values());
    });
    expect(columnBottoms).toHaveLength(2);
    expect(Math.abs(columnBottoms[0] - columnBottoms[1])).toBeLessThan(200);
  });

  test("shows the digital certificate and free invoicer fields, masked", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Certificado Digital" })).toBeVisible();
    await expect(page.getByText("Recepción")).toHaveCount(0);
    await expect(page.getByTestId("certificate-row")).toContainText("CERTIFICADO_DE_PRUEBA.p12");
    await expect(page.getByLabel("Clave del Certificado Digital", { exact: true })).toHaveAttribute("type", "password");
    await expect(page.getByLabel("Clave Facturador Electrónico Gratuito", { exact: true })).toHaveAttribute("type", "password");
    await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    await expect(page.getByLabel("Cédula Representante")).toHaveValue("402-9988776-9");
  });

  test("there is no Fechas tab", async ({ page }) => {
    await expect(page.getByRole("tab")).toHaveCount(4);
    await expect(page.getByRole("tab", { name: /Fechas/i })).toHaveCount(0);
  });

  test("company tab validates the RNC and copies the file", async ({ page }) => {
    await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    const rnc = page.getByLabel("RNC del Contribuyente");
    await rnc.fill("1234");
    await expect(page.getByRole("alert").filter({ hasText: "RNC inválido: debe tener 9 dígitos (empresa) u 11 (cédula)" })).toBeVisible();
    await rnc.fill("1-01-01063-2");
    await expect(rnc).toHaveValue("101010632");
    await expect(page.getByText("101010632", { exact: true })).toBeVisible();
    await expect(page.getByText("RNC inválido")).toHaveCount(0);
    await rnc.fill("101010633");
    await expect(page.getByText("RNC inválido")).toHaveCount(0);
    await page.getByRole("button", { name: /Enlace de Consulta/ }).click();
    await expect(page.getByText("¡Copiado!")).toBeVisible();
  });

  test("saving with a duplicate RNC shows the server error", async ({ page }) => {
    await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    await page.getByLabel("RNC del Contribuyente").fill("101010632");
    await page.getByRole("button", { name: "Guardar Cambios" }).click();
    await expect(page.locator('p[role="alert"]')).toContainText("Ya existe un cliente con ese RNC");
  });

  test("uploads, previews, downloads and deletes an attachment", async ({ page }) => {
    await page.getByRole("tab", { name: /Imágenes y Anexos/i }).click();
    await expect(page.getByRole("heading", { name: "Contrato de Servicios" })).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles(path.join(__dirname, "fixtures", "pixel.png"));
    await expect(page.getByText("pixel.png cargado")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Anexo Adicional" })).toBeVisible();

    await page.getByRole("button", { name: "Ver Grande" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Cerrar" }).click();

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Descargar" }).first().click()]);
    expect(download.suggestedFilename()).toBe("Contrato_Firmado_AccountAI.pdf");

    await page.getByRole("button", { name: "Eliminar" }).last().click();
    await expect(page.getByRole("heading", { name: "Anexo Adicional" })).toHaveCount(0);
  });
});

test.describe("certificate file", () => {
  let row: Locator;

  test.beforeEach(async ({ page }, testInfo) => {
    await signIn(page);
    const suffix = String(Date.now()).slice(-6) + String(testInfo.retry);
    const id = await createClientViaApi(page, `0021${suffix.padStart(7, "0")}`, `E2E CERTIFICADO ${suffix}`);
    await page.goto(`/clients/${id}`);
    row = page.getByTestId("certificate-row");
    await expect(row).toContainText("Sin certificado cargado");
  });

  test("uploads, replaces, downloads, validates and deletes the file", async ({ page }) => {
    const first = Buffer.concat([Buffer.from([0x30, 0x10]), Buffer.from("e2e first file!")]);
    const second = Buffer.concat([Buffer.from([0x30, 0x10]), Buffer.from("e2e second file")]);
    const input = page.getByLabel("Archivo del certificado");

    await input.setInputFiles({ name: "primero.p12", mimeType: "application/x-pkcs12", buffer: first });
    await expect(page.getByText("Certificado cargado")).toBeVisible();
    await expect(row).toContainText("primero.p12");

    await input.setInputFiles({ name: "reemplazo.pfx", mimeType: "", buffer: second });
    await expect(row).toContainText("reemplazo.pfx");
    await expect(row).not.toContainText("primero.p12");

    const [download] = await Promise.all([page.waitForEvent("download"), row.getByRole("link", { name: "Descargar" }).click()]);
    expect(download.suggestedFilename()).toBe("reemplazo.pfx");

    await input.setInputFiles({ name: "notas.txt", mimeType: "text/plain", buffer: Buffer.from("hola") });
    await expect(page.getByText("Use un archivo .p12 o .pfx")).toBeVisible();
    await input.setInputFiles({ name: "falso.p12", mimeType: "application/x-pkcs12", buffer: Buffer.from("%PDF-1.4 not a certificate") });
    await expect(page.getByText("El contenido no es un certificado PKCS#12 válido")).toBeVisible();
    await expect(row).toContainText("reemplazo.pfx");

    await page.getByRole("tab", { name: /Imágenes y Anexos/i }).click();
    await expect(page.getByText("Aún no hay archivos adjuntos.")).toBeVisible();
    await page.getByRole("tab", { name: /Accesos y Portales/i }).click();

    page.once("dialog", (dialog) => void dialog.accept());
    await row.getByRole("button", { name: "Eliminar" }).click();
    await expect(row).toContainText("Sin certificado cargado");
    await expect(page.getByRole("button", { name: "Cargar certificado" })).toBeVisible();
  });

  test("copies the file with the certificate name only", async ({ page }) => {
    const bytes = Buffer.concat([Buffer.from([0x30, 0x08]), Buffer.from("ficha p12")]);
    await page.getByLabel("Archivo del certificado").setInputFiles({ name: "ficha.p12", mimeType: "application/x-pkcs12", buffer: bytes });
    await expect(row).toContainText("ficha.p12");
    await page.getByRole("button", { name: "Copiar Ficha" }).click();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain("Certificado digital: archivo ficha.p12 | clave CertDigital#2026");
    expect(text.toLowerCase()).not.toContain("recepción");
  });

  test("shows the file name in the credentials dialog", async ({ page }) => {
    await page.getByLabel("Archivo del certificado").setInputFiles({ name: "dialogo.p12", mimeType: "application/x-pkcs12", buffer: Buffer.from([0x30, 0x02, 0x01, 0x01]) });
    await expect(row).toContainText("dialogo.p12");
    await page.goto("/clients");
    await page.getByRole("button", { name: "Credenciales" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Credenciales" });
    await expect(dialog.getByRole("textbox", { name: "Certificado Digital (archivo)" })).toHaveValue("dialogo.p12");
  });
});

test.describe("portals", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("lists every portal in two groups with safe links", async ({ page }) => {
    await page.goto("/portals");
    await expect(page.getByRole("heading", { name: "Con credenciales en el expediente" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Otros portales" })).toBeVisible();
    for (const name of [
      "DGII - Oficina Virtual (OFV)",
      "TSS - Tesorería de la Seguridad Social",
      "SISALRIL",
      "SIRLA - Ministerio de Trabajo",
      "IDOPPRIL",
      "Facturador Electrónico Gratuito",
      "ONAPI",
      "MIPyME",
      "Ministerio de Trabajo - Oficina Virtual",
      "Cámara de Comercio",
      "Proveedores del Estado",
      "Plan piloto",
      "UAF - GoAML",
    ]) {
      await expect(page.getByRole("link", { name })).toBeVisible();
    }
    const links = page.locator("main a[href^='https://']");
    await expect(links).toHaveCount(13);
    for (const link of await links.all()) {
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", /noopener/);
      await expect(link).toHaveAttribute("rel", /noreferrer/);
    }
  });

  test("shows the portal count on the dashboard card", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/12 portales: DGII, TSS, SISALRIL, SIRLA, IDOPPRIL, MIPyME y Facturador/)).toBeVisible();
  });

  test("turns the host chip of each access card into the portal link", async ({ page }) => {
    await page.goto("/clients/c-palmas");
    await expect(page.getByRole("heading", { name: "Certificado Digital" })).toBeVisible();
    const chips = page.getByRole("link", { name: /^Abrir .+ \(.+\)$/ });
    await expect(chips).toHaveCount(8);
    const expected: Record<string, string> = {
      "Abrir DGII (dgii.gov.do)": "https://www.dgii.gov.do/OFV/login.aspx",
      "Abrir TSS (suir.gob.do)": "https://suir.gob.do/Login.aspx?log=r",
      "Abrir SISALRIL (virtual.sisalril.gob.do)": "https://virtual.sisalril.gob.do/ofv",
      "Abrir SIRLA (sirla.mt.gob.do)": "https://sirla.mt.gob.do",
      "Abrir IDOPPRIL (apps.idoppril.gob.do)": "https://apps.idoppril.gob.do/notificaciones/",
      "Abrir MIPyME (ventanillavirtual.micm.gob.do)": "https://ventanillavirtual.micm.gob.do/Login/Acceso",
      "Abrir Facturador (fg.dgii.gov.do)": "https://fg.dgii.gov.do/ecf/PortalFG/login?redirectUrl=%2Fecf%2Fportalfg",
      "Abrir UAF (goaml.uaf.gob.do)": "https://goaml.uaf.gob.do/Account/LogOn",
    };
    for (const [name, href] of Object.entries(expected)) {
      const chip = page.getByRole("link", { name, exact: true });
      await expect(chip).toHaveAttribute("href", href);
      await expect(chip).toHaveAttribute("target", "_blank");
      await expect(chip).toHaveAttribute("rel", /noopener/);
    }
    await expect(page.getByRole("link", { name: "Abrir portal" })).toHaveCount(0);
    await expect(page.getByText("NUEVO", { exact: true })).toHaveCount(0);
  });
});

test.describe("credentials dialog links", () => {
  test("uses the registry urls for the open-portal links", async ({ page }) => {
    await signIn(page);
    await page.goto("/clients");
    await page.getByRole("button", { name: "Credenciales" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Credenciales" });
    await expect(dialog.getByRole("textbox", { name: "DGII Clave" })).toBeVisible();
    const hrefs = await dialog.getByRole("link", { name: "Abrir portal" }).evaluateAll((nodes) => nodes.map((n) => (n as HTMLAnchorElement).href));
    expect(hrefs).toEqual(
      expect.arrayContaining([
        "https://www.dgii.gov.do/OFV/login.aspx",
        "https://suir.gob.do/Login.aspx?log=r",
        "https://virtual.sisalril.gob.do/ofv",
        "https://sirla.mt.gob.do/",
        "https://apps.idoppril.gob.do/notificaciones/",
        "https://ventanillavirtual.micm.gob.do/Login/Acceso",
        "https://fg.dgii.gov.do/ecf/PortalFG/login?redirectUrl=%2Fecf%2Fportalfg",
      ]),
    );
    expect(hrefs).toHaveLength(7);
  });
});

test.describe("client lifecycle", () => {
  test("creates, edits, and deletes a client", async ({ page }) => {
    await signIn(page);
    await page.getByRole("link", { name: "+ Comenzar Registro" }).click();
    await page.getByLabel("RNC del Contribuyente").fill("00112345678");
    await page.getByLabel("Razón Social Oficial").fill("E2E NUEVA EMPRESA, S.R.L.");
    await page.getByRole("button", { name: "Crear Cliente" }).click();
    await expect(page.getByRole("heading", { name: "E2E NUEVA EMPRESA, S.R.L." })).toBeVisible();
    await expect(page).toHaveURL(/\/clients\/.+/);

    await page.getByLabel("SISALRIL Usuario", { exact: true }).fill("E2E_USER");
    await page.getByRole("button", { name: "Guardar Cambios" }).click();
    await expect(page.getByText("Cambios guardados")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("SISALRIL Usuario", { exact: true })).toHaveValue("E2E_USER");

    await page.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: /Eliminar/ }).click();
    await expect(page).toHaveURL(/\/clients$/);
    await expect(page.getByText("E2E NUEVA EMPRESA, S.R.L.")).toHaveCount(0);
  });
});

test.describe("admin", () => {
  test("lists users and the audit log", async ({ page }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Menú de usuario" }).click();
    await page.getByRole("link", { name: /Usuarios y auditoría/ }).click();
    await expect(page.getByRole("cell", { name: "e2e@accountai.test" }).first()).toBeVisible();
    await expect(page.getByRole("cell", { name: "login", exact: true }).first()).toBeVisible();
  });

  test("manages a staff member end to end", async ({ page, browser }) => {
    await signIn(page);
    await page.goto("/admin");
    await page.getByRole("button", { name: "Nuevo usuario" }).click();
    const dialog = page.getByRole("dialog", { name: "Nuevo usuario" });
    await dialog.getByLabel("Nombre").fill("Contadora Prueba");
    await dialog.getByLabel("Correo").fill("prueba@accountai.test");
    await dialog.getByLabel(/Contraseña temporal/).fill("temporal-password-1");
    await dialog.getByLabel("COMERCIAL LAS PALMAS, S.R.L. 40299887769").check();
    await dialog.getByLabel("Eliminar clientes").uncheck();
    await dialog.getByRole("button", { name: "Guardar" }).click();
    const row = page.getByRole("row", { name: /Contadora Prueba/ });
    await expect(row).toContainText("cambio pendiente");
    await expect(row).toContainText("Nunca");

    const staff = await browser.newContext();
    const staffPage = await staff.newPage();
    await staffPage.goto("http://127.0.0.1:3210/login");
    await staffPage.getByLabel("Usuario o Correo Electrónico").fill("prueba@accountai.test");
    await staffPage.getByLabel("Contraseña", { exact: true }).fill("temporal-password-1");
    await staffPage.getByRole("button", { name: /Ingresar al Sistema/ }).click();
    await expect(staffPage).toHaveURL(/\/change-password$/);
    await staffPage.getByLabel("Contraseña actual o temporal").fill("temporal-password-1");
    await staffPage.getByLabel("Nueva contraseña", { exact: true }).fill("definitiva-password-2");
    await staffPage.getByLabel("Repetir nueva contraseña").fill("definitiva-password-2");
    await staffPage.getByRole("button", { name: "Guardar y continuar" }).click();
    await expect(staffPage).toHaveURL(/\/login$/);
    await staffPage.getByLabel("Usuario o Correo Electrónico").fill("prueba@accountai.test");
    await staffPage.getByLabel("Contraseña", { exact: true }).fill("definitiva-password-2");
    await staffPage.getByRole("button", { name: /Ingresar al Sistema/ }).click();
    await expect(staffPage.getByText("ACCIONES PRINCIPALES DEL SISTEMA")).toBeVisible();
    await expect(staffPage.getByText("COMERCIAL LAS PALMAS, S.R.L.").first()).toBeVisible();
    await expect(staffPage.getByText("DISTRIBUIDORA CARIBE, S.R.L.")).toHaveCount(0);
    await staffPage
      .getByRole("link", { name: /Abrir Expediente/ })
      .first()
      .click();
    await expect(staffPage.getByRole("heading", { name: "COMERCIAL LAS PALMAS, S.R.L." })).toBeVisible();
    await staffPage.getByRole("tab", { name: /Datos de la Empresa/i }).click();
    await expect(staffPage.getByRole("button", { name: /Eliminar/ })).toHaveCount(0);

    await page.getByRole("button", { name: "Editar Contadora Prueba" }).click();
    const edit = page.getByRole("dialog", { name: "Editar usuario" });
    await edit.getByLabel("Ver credenciales y matrices").uncheck();
    await edit.getByRole("button", { name: "Guardar" }).click();
    await staffPage.reload();
    await expect(staffPage.getByRole("tab", { name: /Accesos y Portales/i })).toHaveCount(0);

    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Desactivar Contadora Prueba" }).click();
    await expect(row).toContainText("Inactivo");
    await staffPage.goto("http://127.0.0.1:3210/clients");
    await expect(staffPage).toHaveURL(/\/login$/);
    await staff.close();

    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Restablecer contraseña de Contadora Prueba" }).click();
    await expect(page.getByRole("status")).toContainText("Contraseña temporal de prueba@accountai.test");
  });

  test("an administrator cannot deactivate themselves", async ({ page }) => {
    await signIn(page);
    await page.goto("/admin");
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Desactivar Lic. E2E Tester" }).click();
    await expect(page.locator('p[role="alert"]')).toContainText("a sí mismo");
  });
});
