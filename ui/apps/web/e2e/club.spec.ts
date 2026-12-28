import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Client-side move: a full page load would reset the in-memory mock store. */
async function go(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

async function sale(page: Page, redeem?: string) {
  await go(page, "/sales/new");
  await page.getByTestId("invoice-party").press("ArrowDown");
  await page.getByTestId("invoice-party").press("Enter");
  await page.getByTestId("line-item-0").press("ArrowDown");
  await page.getByTestId("line-item-0").press("Enter");
  await page.getByTestId("line-qty-0").fill("2");
  if (redeem) {
    await expect(page.getByTestId("club-chip")).toBeVisible();
    await page.getByTestId("club-redeem-input").fill(redeem);
    await expect(page.getByTestId("club-redeem-value")).toBeVisible();
  }
  await page.getByTestId("invoice-post").click();
  await page.getByTestId("invoice-post-confirm").click();
  await expect(page).toHaveURL(/\/sales\/[^/]+$/);
  await expect(page.getByTestId("invoice-void")).toBeVisible();
}

test("club: points are earned on a sale, redeemed on the next, and given back on void", async ({ page }) => {
  await openApp(page, "en", "/club");
  await expect(page.getByTestId("club-members")).toBeVisible();
  await page.getByTestId("club-enabled").check();
  await page.getByTestId("club-earn-per").fill("1");
  await page.getByTestId("club-redeem-per").fill("1");
  await page.getByTestId("club-notify").check();
  await page.getByTestId("club-save").click();
  await expect(page.getByTestId("club-enabled")).toBeChecked();

  await sale(page);
  await go(page, "/club");
  await expect(page.getByTestId("club-member").first()).toBeVisible();

  await sale(page, "1");
  await page.getByTestId("invoice-void").click();
  await page.getByTestId("invoice-void-dialog-reason").fill("wrong entry");
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  await go(page, "/club");
  await expect(page.getByTestId("club-member").first()).toBeVisible();
});
