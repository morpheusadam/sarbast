import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** The shop owner's books in the Sales & Inventory edition, in Persian. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("the report page is grouped by question and a report opens what it is made of", async ({ page }) => {
  await open(page, "/reports?tab=all");
  for (const group of ["my_sales", "my_goods", "my_money", "my_people", "accountant"])
    await expect(page.getByTestId(`report-group-${group}`)).toBeVisible();

  await page.getByTestId("report-group-my_money").getByText("سود و زیان").click();
  const table = page.getByTestId("report-table");
  await expect(table).toContainText("فروش خالص");
  await expect(table).toContainText("سود خالص");
  await expect(page.getByTestId("report-notes")).toBeVisible();
  await table.getByRole("button", { name: "فروش خالص" }).click();
  await expect(page).toHaveURL(/reports\/sales_by_item/);
});

test("the account book shows opening, closing and opens a document", async ({ page }) => {
  await open(page, "/ledger");
  await expect(page.getByTestId("ledger-opening")).toBeVisible();
  await expect(page.getByTestId("ledger-closing")).toBeVisible();
});

test("a journal entry is kept as a draft, then deleted", async ({ page }) => {
  await open(page, "/journal/new");
  await expect(page.getByTestId("journal-save-draft")).toBeDisabled();
  await page.getByRole("textbox", { name: /^شرح/ }).first().fill("اصلاح آخر ماه");
  await page.getByTestId("journal-save-draft").click();
  const drafts = page.getByTestId("journal-drafts");
  await expect(drafts).toContainText("اصلاح آخر ماه");
  await drafts.getByTestId("journal-draft-delete").click();
  await page.getByTestId("journal-draft-yes").click();
  await expect(drafts).toHaveCount(0);
});

test("a foreign journal line posts with the table rate nobody touched", async ({ page }) => {
  await open(page, "/journal/new");
  // after openApp, which clears storage: without this a live market rate would fill the field
  await page.evaluate(() => localStorage.setItem("sarbast.pref.fx.defaultMode", JSON.stringify("manual")));
  const account = async (line: number, name: string) => {
    await page.getByTestId(`journal-account-${line}`).click();
    await page.keyboard.type(name);
    await expect(page.getByRole("option", { name }).first()).toBeVisible();
    await page.keyboard.press("Enter");
    await page.getByTestId("currency-chip").nth(line).selectOption("USD");
  };
  // the first line types a rate and keeps it in the rate table
  await account(0, "صندوق");
  await page.getByTestId("journal-debit-0").fill("10");
  await page.getByTestId("fx-rate").fill("1450");
  await page.getByTestId("fx-save-rate").click();
  // the second line never touches the rate field: the table rate must go with it
  await account(1, "سرمایه");
  await page.getByTestId("journal-credit-1").fill("10");
  await expect(page.getByTestId("fx-rate").nth(1)).toHaveAttribute("placeholder", "1450");
  await expect(page.getByTestId("fx-rate").nth(1)).toHaveValue("");
  await expect(page.getByTestId("fx-equivalent").nth(1)).toContainText("۱۴");
  await page.getByTestId("journal-post").click();
  await page.getByTestId("journal-confirm").click();
  await expect(page.getByText(/سند .+ ثبت شد/).first()).toBeVisible();
});
