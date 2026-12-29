import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** The screens of the shop that ask the server for a page or a search instead of whole lists. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("the palette finds a contact and an item by asking the server", async ({ page }) => {
  await open(page, "/");
  await page.getByTestId("palette-open").click();
  const input = page.getByTestId("palette-input");
  await input.fill("مهر");
  await expect(page.getByRole("option").filter({ hasText: "پخش مهر" }).first()).toBeVisible();
  await input.fill("#no-such-code");
  await expect(page.getByRole("option").filter({ hasText: "پخش مهر" })).toHaveCount(0);
});

test("a new instalment plan offers the unpaid invoices", async ({ page }) => {
  await open(page, "/instalments");
  await page.getByTestId("instalment-add").click();
  await page.getByRole("dialog").getByRole("combobox").first().click();
  await expect(page.getByRole("option").first()).toBeVisible();
});

test("labels can be taken from a purchase invoice", async ({ page }) => {
  await open(page, "/labels");
  await page.getByRole("combobox", { name: "از فاکتور خرید" }).click();
  await expect(page.getByRole("option").first()).toBeVisible();
});
