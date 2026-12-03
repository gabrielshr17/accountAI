import { expect, type Page } from "@playwright/test";
import { emptyClientInput } from "../src/lib/types";

export const E2E_USER = "e2e@accountai.test";
export const E2E_PASSWORD = "E2E-Password-2026";

export async function signIn(page: Page): Promise<void> {
  await signInAs(page, E2E_USER, E2E_PASSWORD);
}

export async function signInAs(page: Page, user: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Usuario o Correo Electrónico").fill(user);
  await page.getByLabel("Contraseña", { exact: true }).fill(password);
  await page.getByRole("button", { name: /Ingresar al Sistema/ }).click();
  await expect(page.getByText("ACCIONES PRINCIPALES DEL SISTEMA")).toBeVisible();
}

export async function createClientViaApi(page: Page, rnc: string, name: string, contacts: { phones?: string[]; emails?: string[] } = {}): Promise<string> {
  const input = emptyClientInput();
  input.rnc = rnc;
  input.name = name;
  input.company.phones = contacts.phones ?? [];
  input.company.emails = contacts.emails ?? [];
  input.credentials.certificado.password = "CertDigital#2026";
  const response = await page.request.post("/api/clients", { data: input });
  expect(response.status()).toBe(201);
  const created = (await response.json()) as { id: string };
  return created.id;
}
