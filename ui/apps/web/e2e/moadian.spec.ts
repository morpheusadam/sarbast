import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";
test("a sale is sent to the fake Moadian portal and comes back accepted", async ({ page }) => {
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
  await expect(settings.getByTestId("einvoice-mode")).toHaveValue("test");
  await settings.getByRole("button", { name: "Save" }).click();
  const waiting = page.getByTestId("einvoice-waiting").getByTestId("einvoice-waiting-row");
  const number = await waiting.first().locator("bdi").innerText();
  await waiting.first().getByRole("button", { name: "Add to queue" }).click();
  const row = page.getByTestId("einvoice-sent").getByTestId("einvoice-row").filter({ hasText: number });
  await row.getByTestId("einvoice-send").click();
  await expect(row).toContainText("Accepted");
  // the filter hides rows of other statuses
  await page.getByTestId("einvoice-filter").selectOption("rejected");
  await expect(page.getByTestId("einvoice-row")).toHaveCount(0);
  await page.getByTestId("einvoice-filter").selectOption("accepted");
  await expect(row).toBeVisible();
  // the invoice itself shows the badge
  await row.getByRole("link", { name: number }).click();
  await expect(page.getByTestId("moadian-status")).toContainText("Accepted");
});
test("an invoice without a submission offers Send to Moadian", async ({ page }) => {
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
  await go("/sales");
  await page.getByText(number, { exact: true }).first().click();
  await page.getByTestId("moadian-send").click();
  await expect(page.getByTestId("moadian-status")).toContainText("Accepted");
  await expect(page.getByTestId("moadian-send")).toHaveCount(0);
});
test("an accepted invoice can be cancelled from its page", async ({ page }) => {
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
  await go("/sales");
  await page.getByText(number, { exact: true }).first().click();
  await page.getByTestId("moadian-send").click();
  await expect(page.getByTestId("moadian-status")).toContainText("Accepted");
  await expect(page.getByTestId("moadian-correct")).toBeVisible();
  await page.getByTestId("moadian-cancel").click();
  await expect(page.getByTestId("moadian-status")).toContainText("Cancellation: Accepted");
  await expect(page.getByTestId("moadian-cancel")).toHaveCount(0);
});
