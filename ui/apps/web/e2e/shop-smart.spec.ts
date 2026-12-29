import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** The quick ways in of the Sales & Inventory edition, in Persian. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

const say = async (page: Page, text: string) => {
  await page.getByTestId("smart-text").fill(text);
  await page.getByTestId("smart-go").click();
};

test("an expense said in one sentence is shown first and recorded on one tap", async ({ page }) => {
  await open(page, "/smart");
  await say(page, "۵۰۰ هزار تومن اجاره دادم");
  await expect(page.getByTestId("smart-money")).toBeVisible();
  await page.getByTestId("smart-record").click();
  await expect(page.getByTestId("smart-money")).toHaveCount(0);
});

test("a question is answered with its rows", async ({ page }) => {
  await open(page, "/smart");
  await say(page, "کی بیشتر از همه بدهکاره؟");
  await expect(page.getByTestId("smart-answer")).toHaveAttribute("data-key", "top_debtor");
});

test("a pasted bank message becomes a receipt to confirm", async ({ page }) => {
  await open(page, "/smart");
  await say(page, "بانک ملت\nواریز:1,500,000\nمانده:9,000,000 ریال\n05/10/07-10:20");
  await expect(page.getByTestId("smart-money")).toBeVisible();
  await expect(page.getByTestId("smart-amount")).not.toHaveValue("");
});

test("the counter sells with the keyboard and keeps a second sale open", async ({ page }) => {
  await open(page, "/counter");
  await page.getByTestId("counter-search").fill("انگشتر");
  // The goods may still be loading: Enter takes the first match, so wait for one.
  await expect(page.getByTestId("counter-hits")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("counter-qty-0")).toBeVisible();
  await page.keyboard.press("F7");
  await expect(page.getByTestId("counter-qty-0")).toHaveCount(0);
  await page.getByTestId("counter-sale-0").click();
  await page.keyboard.press("F9");
  await expect(page.getByTestId("counter-qty-0")).toHaveCount(0);
});

test("goods come in from a pasted sheet with prices and stock", async ({ page }) => {
  await open(page, "/shop-import");
  await page.getByTestId("shop-import-text").fill("چای کیسه‌ای\tT9\t\tبسته\t90000\t70000\t12");
  await page.getByTestId("shop-import-run").click();
  await expect(page.getByTestId("shop-import-text")).toHaveValue("");
  // A reload would empty the mock, so move inside the app.
  await page.locator('a[href="/items"]').first().click();
  await expect(page.getByText("چای کیسه‌ای").first()).toBeVisible();
});

test("a quantity typed in Persian digits sells", async ({ page }) => {
  await open(page, "/counter");
  await page.getByTestId("counter-quick").first().click();
  await page.getByTestId("counter-qty-0").fill("۲");
  await page.getByTestId("counter-sell").click();
  await expect(page.getByTestId("counter-qty-0")).toHaveCount(0);
});

test("a scan on a new invoice stays on the invoice", async ({ page }) => {
  await open(page, "/sales/new");
  await expect(page.getByTestId("scan-box")).toBeVisible();
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  await page.keyboard.type("626000000999");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("scan-missing")).toBeVisible();
  await expect(page).toHaveURL(/\/sales\/new/);
});
