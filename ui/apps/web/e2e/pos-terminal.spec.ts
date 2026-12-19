import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Card terminal (fake adapter): pay by card, the terminal approves, the receipt is posted. */
test("card terminal: pay by card, approved by the fake terminal, receipt posted", async ({ page }) => {
  await openApp(page, "en", "/settings/modules");
  await expect(page.getByTestId("edition-list")).toBeVisible();
  await expect(async () => {
    await page.getByTestId("edition-gold").click();
    await page.getByTestId("edition-confirm").click();
    await expect(page.getByTestId("top-menubar")).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
  await page.evaluate(() => {
    window.history.pushState({}, "", "/money");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.getByTestId("money-receive").click();
  const dlg = page.getByTestId("payment-dialog");
  const party = dlg.getByTestId("payment-party");
  await expect(async () => {
    await party.click();
    await party.press("ArrowDown");
    await party.press("Enter");
    await expect(dlg.getByTestId("payment-party-balance")).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
  const block = dlg.getByTestId("pos-block");
  await expect(block).toBeVisible();
  await block.getByTestId("pos-amount").fill("250000");
  await block.getByTestId("pos-charge").click();
  const result = block.getByTestId("pos-result");
  await expect(result).toHaveAttribute("data-state", "approved", { timeout: 15_000 });
  await expect(result).toContainText(/RRN|\d{6,}/);
});
