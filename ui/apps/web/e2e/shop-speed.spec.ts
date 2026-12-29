import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** The screens of the shop that ask the server for a page or a search instead of whole lists. */
async function open(page: Page, path: string): Promise<void> {
  await openApp(page, "fa", path, "light", "inventory");
  // the household goods shop of the demo, not the classic rows: it has unpaid sales and purchases
  await page.evaluate(() => localStorage.removeItem("sarbast.mock.demo"));
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
}

test("the palette finds a contact and an item by asking the server", async ({ page }) => {
  await open(page, "/");
  await page.getByTestId("palette-open").click();
  const input = page.getByTestId("palette-input");
  const found = (text: string) => page.getByRole("option").filter({ hasText: text });
  await input.fill("کارون");
  await expect(found("واردات ابزار کارون").first()).toBeVisible();
  await input.fill("زودپز");
  await expect(found("زودپز ۶ لیتری").first()).toBeVisible();
  await input.fill("#no-such-code");
  await expect(found("زودپز")).toHaveCount(0);
});

test("a new instalment plan offers the unpaid invoices", async ({ page }) => {
  await open(page, "/instalments");
  await page.getByTestId("instalment-add").click();
  const picker = page.getByRole("dialog").getByRole("combobox").first();
  await picker.click();
  const rows = page.locator('[role="option"]');
  await expect(rows.first()).toBeVisible();
  // the search runs on the server: nothing for a name nobody has, the invoices again without it
  await picker.fill("no-such-customer");
  await expect(rows).toHaveCount(0);
  await picker.fill("");
  await rows.first().click();
  await expect(page.getByTestId("instalment-unit")).toBeVisible();
  await expect(picker).toHaveValue(/·/);
});

test("labels can be taken from a purchase invoice", async ({ page }) => {
  await open(page, "/labels");
  await page.getByRole("combobox", { name: "از فاکتور خرید" }).click();
  await expect(page.locator('[role="option"]').first()).toBeVisible();
});
