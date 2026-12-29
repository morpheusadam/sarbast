import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Fiscal years of the Sales & Inventory edition, in Persian: ask, switch, look back, close. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

/** A sale dated long before the running year, so there is a past year to look at. */
async function oldSale(page: Page, answer: "year-ask-yes" | "year-ask-no") {
  await page.getByTestId("goods-search").fill("انگشتر");
  await page.keyboard.press("Enter");
  const date = page.getByRole("textbox", { name: "تاریخ", exact: false }).first();
  await date.fill("1401/03/10");
  await date.press("Tab");
  await page.getByTestId("settle-full").click();
  await page.getByTestId("invoice-post").click();
  await page.getByTestId(answer).click();
}

test("a date outside the running year asks first; the header switches years and closes an old one", async ({
  page,
}) => {
  await open(page, "/sales/new");
  await oldSale(page, "year-ask-no");
  await expect(page.getByText("چیزی ثبت نشد", { exact: false }).first()).toBeVisible();
  await page.getByTestId("invoice-post").click();
  await page.getByTestId("year-ask-yes").click();
  await expect(page.getByTestId("invoice-edit")).toBeVisible();

  await page.locator('a[href="/sales"]').first().click();
  await expect(page.getByTestId("year-switch")).toBeVisible();
  await expect(page.getByTestId("year-banner")).toHaveCount(0);
  await expect(page.getByTestId("invoice-period")).toContainText("سال مالی");

  await page.getByTestId("year-switch").click();
  // the oldest year is the one the old sale made
  await page.locator('[data-testid^="year-2"]').last().click();
  await expect(page.getByTestId("year-banner")).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(1);

  await page.locator('a[href="/close"]').click();
  // closing a day of the running year locks the old one too, and still leaves its year close to do
  await page.getByTestId("close-day").click();
  await expect(page.getByTestId("close-years").getByText("هنوز بسته نشده").first()).toBeVisible();
  await page.getByTestId("close-years").locator('[data-testid^="year-close-"]').last().click();
  await page.getByTestId("year-close-confirm").click();
  await expect(page.getByTestId("year-banner")).toContainText("بسته");

  await page.getByTestId("year-banner").getByRole("button").click();
  await expect(page.getByTestId("year-banner")).toHaveCount(0);
});
