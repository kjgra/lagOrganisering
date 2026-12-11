import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("an account where Spond sends a code asks for it and then logs in", async ({ page }) => {
  await login(page, "kode@demo.no");
  await expect(page.getByRole("heading", { name: "Skriv inn koden" })).toBeVisible();
  await expect(page.getByText("til e-posten din")).toBeVisible();

  await page.getByLabel("Kode fra Spond").fill("000000");
  await page.getByRole("button", { name: "Logg inn" }).click();
  await expect(page.locator(".nm-alert")).toContainText("Koden stemmer ikke");

  await page.getByRole("button", { name: "Send ny kode" }).click();
  await expect(page.locator(".nm-note[role=status]")).toContainText("Ny kode er sendt");

  await page.getByLabel("Kode fra Spond").fill("123456");
  await page.getByRole("button", { name: "Logg inn" }).click();
  await expect(page).toHaveURL(/arrangementer|velg-gruppe/);
});

test("Avbryt on the code step goes back to e-mail and password", async ({ page }) => {
  await login(page, "kode@demo.no");
  await page.getByRole("button", { name: "Avbryt" }).click();
  await expect(page.getByLabel("Passord", { exact: true })).toBeVisible();
});
