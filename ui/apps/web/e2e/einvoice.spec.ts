import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("with the Iran profile a sale gets a tax id and moves through the portal statuses", async ({ page }) => {
  // the mock keeps its data in memory, so move inside the app instead of reloading
  const go = (path: string) =>
    page.evaluate((p) => {
      window.history.pushState({}, "", p);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  await openApp(page, "en", "/settings/country");
  await page.getByTestId("country-preset").selectOption("iran");
  await page.getByTestId("settings-save").first().click();

  await go("/sales");
  await page.getByTestId("tax-portal-open").click();
  const settings = page.getByTestId("einvoice-settings");
  await settings.getByLabel("Fiscal memory ID").fill("a1b2c3");
  await settings.getByLabel("Economic code").fill("14001234567");
  await settings.getByRole("button", { name: "Save" }).click();

  const waiting = page.getByTestId("einvoice-waiting").getByTestId("einvoice-waiting-row");
  const number = await waiting.first().locator("bdi").innerText();
  await waiting.first().getByRole("button", { name: "Add to queue" }).click();
  const row = page.getByTestId("einvoice-sent").getByTestId("einvoice-row").filter({ hasText: number });
  await expect(row.getByTestId("einvoice-tax-id")).toHaveText(/^A1B2C3/);
  const file = page.waitForEvent("download");
  await row.getByRole("button", { name: "Download file" }).click();
  expect((await file).suggestedFilename()).toMatch(/^moadian-A1B2C3.*\.json$/);
  await row.getByRole("button", { name: "Mark as sent" }).click();
  await row.getByRole("button", { name: "Mark as accepted" }).click();
  await expect(row).toContainText("Accepted");
});
