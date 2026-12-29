import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Smaller things of the Sales & Inventory edition, in Persian. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("the home says what is owed both ways, what money moved and the latest invoices", async ({ page }) => {
  await open(page, "/");
  await expect(page.getByTestId("tile-receivable")).toBeVisible();
  await expect(page.getByTestId("tile-payable")).toBeVisible();
  await expect(page.getByTestId("chart-money-flow")).toBeVisible();
  await expect(page.getByTestId("latest-invoices").getByRole("listitem")).toHaveCount(8);
});

test("an account made by mistake is deleted for good, after a question", async ({ page }) => {
  await open(page, "/money");
  await page.getByTestId("money-account-add").click();
  const form = page.getByTestId("cash-account-form");
  await form.getByRole("textbox").first().fill("صندوق اشتباهی");
  await form.locator('button[type="submit"]').click();
  await expect(form).toHaveCount(0);
  await page.getByRole("button", { name: /: صندوق اشتباهی/ }).click();
  await page.getByTestId("cash-account-delete").click();
  await page.getByTestId("ask-delete").locator('button[type="submit"]').click();
  await expect(page.getByRole("button", { name: /: صندوق اشتباهی/ })).toHaveCount(0);
});

test("an expense says how it was paid and the list goes to a file", async ({ page }) => {
  await open(page, "/expenses");
  await page.getByTestId("shop-expense-new").click();
  const form = page.getByTestId("shop-expense-form");
  await expect(form.getByTestId("expense-method")).toBeVisible();
  await form.getByTestId("expense-common-rent").click();
  await form.getByTestId("expense-amount").fill("25000");
  await form.getByTestId("expense-reason").fill("اجارهٔ دی");
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("expense-detail")).toContainText("نقد");
  await page.keyboard.press("Escape");
  const file = page.waitForEvent("download");
  await page.getByTestId("expense-export").click();
  expect((await file).suggestedFilename()).toContain("expenses");
});

test("the invoice list takes its own dates", async ({ page }) => {
  await open(page, "/sales");
  await page.getByTestId("invoice-period").selectOption("custom");
  await expect(page.getByTestId("invoice-from")).toBeVisible();
  await expect(page.getByTestId("invoice-to")).toBeVisible();
});

test("a counted item says where its buy price comes from", async ({ page }) => {
  await open(page, "/items");
  await page.getByTestId("item-table").getByRole("link").first().click();
  await page.getByTestId("item-edit").click();
  await expect(page.getByText("قیمت خرید کالای شمارشی")).toBeVisible();
});

test("the tab wears the company's logo", async ({ page }) => {
  await open(page, "/settings/company");
  const dot = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==",
    "base64",
  );
  await page
    .getByTestId("art-logo")
    .locator('input[type="file"]')
    .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: dot });
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", /^data:image\/png/);
});
