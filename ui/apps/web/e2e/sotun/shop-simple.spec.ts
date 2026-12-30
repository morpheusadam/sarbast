import { expect, type Page, test } from "@playwright/test";
import { pick } from "../helpers";
import { blockPriceHosts } from "../market-routes";
import { company, open, watch } from "./pages";

/** The simple shop screens on the real server; the mock forgives what the server refuses. */

test.use({ actionTimeout: 20_000 });

const save = (page: Page) => page.getByTestId("form-save").click();
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const row = (page: Page, text: string) => page.getByRole("row").filter({ hasText: text });

async function simple(page: Page) {
  await page.evaluate(() => localStorage.setItem("sarbast.shop.screens", "simple"));
}

async function confirm(page: Page, name: string | RegExp) {
  await page.getByRole("dialog").getByRole("button", { name }).click();
}

/** Lists, and the pages each of their records has. */
const RECORDS: Record<string, string[]> = {
  "/sales": ["/edit"],
  "/items": ["/edit"],
  "/warehouses": ["/edit"],
  "/movements": [],
  "/contacts": ["/edit", "/invoices", "/statement"],
  "/money": ["/edit"],
  "/expenses": ["/edit"],
  "/banks": ["/edit"],
};

const PAGES = [
  "/",
  "/sales/new",
  "/purchases",
  "/purchases/new",
  "/items/new",
  "/warehouses/new",
  "/movements/new",
  "/contacts/new",
  "/contacts/debts",
  "/money/new",
  "/expenses/new",
  "/banks/new",
  "/journal",
  "/journal/new",
  "/stock",
  "/stock/by-warehouse",
  "/ledger",
  "/close",
  "/reports/trial_balance",
  "/reports/daybook",
  "/reports/profit_loss",
  "/reports/account_balances",
  "/settings",
  "/settings/rates",
  "/settings/print",
  "/settings/sms",
  "/settings/backup",
  "/settings/account",
  "/settings/companies",
  "/settings/companies/new",
];

test("every simple page of a shop with the sample data opens cleanly", async ({ page }) => {
  test.setTimeout(900_000);
  await company(page, { edition_profile: "inventory" }, "simple");
  await blockPriceHosts(page);
  const seen = watch(page);
  await open(page, seen, "/");
  await page.getByTestId("shop-sample").click();
  await expect(page.getByTestId("sample-banner")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("shop-counts")).toContainText("60", { timeout: 300_000 });
  await expect(page.getByTestId("sample-filling")).toBeHidden({ timeout: 60_000 });
  await simple(page);

  for (const path of PAGES) await open(page, seen, path);
  for (const [list, more] of Object.entries(RECORDS)) {
    for (const n of [0, 1]) {
      await open(page, seen, list);
      const view = page.locator("main tbody").getByRole("button", { name: /^View/ }).nth(n);
      if (!(await view.count())) {
        if (n === 0) seen.found.add(`${list}: no record to view`);
        continue;
      }
      seen.at(`${list} record ${n}`);
      await view.click();
      await expect(page).not.toHaveURL(new RegExp(`${list}$`));
      await seen.settle();
      const record = new URL(page.url()).pathname;
      for (const end of more) await open(page, seen, record + end);
      if (list === "/sales") await open(page, seen, record.replace("/sales/", "/print/"));
    }
  }
  expect([...seen.found]).toEqual([]);
});

test("a day at the simple shop", async ({ page }) => {
  test.setTimeout(300_000);
  await company(page, { edition_profile: "inventory" }, "simpleday");
  await blockPriceHosts(page);
  const seen = watch(page);
  await open(page, seen, "/");
  await simple(page);

  await open(page, seen, "/warehouses/new");
  await page.getByLabel("Name").first().fill("North store");
  await save(page);
  await expect(row(page, "North store")).toBeVisible();

  await open(page, seen, "/banks/new");
  await page.getByTestId("bank-name").fill("Second drawer");
  await save(page);
  await expect(page.getByTestId("classic-bank")).toContainText("Second drawer");

  await open(page, seen, "/items/new");
  await page.getByTestId("item-form").getByLabel("Name").first().fill("Test glue");
  await page.getByTestId("item-form").getByLabel("Sale price").fill("12000");
  await save(page);
  await expect(row(page, "Test glue")).toBeVisible();

  await open(page, seen, "/contacts/new");
  await page.getByTestId("contact-name").fill("Made-up Customer");
  await save(page);
  await expect(row(page, "Made-up Customer")).toBeVisible();

  // goods come in before they are sold
  const move = async (kind: string, qty: string) => {
    await open(page, seen, "/movements/new");
    const form = page.getByTestId("move-form");
    await pick(form.getByRole("combobox", { name: "Product" }), /Test glue/);
    await form.getByLabel("Movement type").selectOption(kind);
    await form.getByLabel("Quantity").fill(qty);
    await save(page);
    await expect(page.getByTestId("classic-movement").or(page.getByTestId("classic-movements"))).toBeVisible();
  };
  await move("in", "10");
  await move("out", "2");

  // part paid, then changed, then paid in full
  const settle = page.getByTestId("invoice-settle");
  const view = page.getByTestId("classic-invoice");
  const sell = async (choice: "part" | "debt" | "full") => {
    await open(page, seen, "/sales/new");
    await pick(page.getByTestId("invoice-customer"), /Made-up/);
    await page.getByTestId("invoice-search").click();
    await page.getByTestId("invoice-search").press("Enter");
    await save(page);
    await settle.getByTestId(`settle-${choice}`).click();
    if (choice === "part") await settle.getByTestId("settle-amount").fill("5000");
    if (choice !== "debt") {
      await settle.getByTestId("settle-method").selectOption("cash");
      await settle.getByTestId("settle-account").selectOption({ index: 1 });
    }
    await settle.getByRole("button", { name: "Save invoice" }).click();
    await expect(view).toContainText("Test glue");
    await seen.settle();
  };
  const erase = async () => {
    await button(page, "Delete invoice").click();
    await confirm(page, "Delete invoice");
    await expect(page.getByTestId("classic-invoices")).toBeVisible();
    await seen.settle();
  };
  await sell("part");
  await page.getByTestId("invoice-edit").click();
  await page.getByLabel("Note").fill("for the spring");
  await save(page);
  await expect(view).toContainText("for the spring");
  await erase();
  await sell("debt");
  await erase();
  await sell("full");
  await expect(page.getByTestId("invoice-pay")).toHaveCount(0);
  // what was sold went out of the store
  await expect(view.getByText("Out", { exact: true }).first()).toBeVisible();

  // one slow read keeps a save waiting after the lists are fresh, so the edited record is gone before the form is done
  await page.route(/\/cap\/sb_ledger\.year\.list/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });

  // money: a receipt with nobody named, and an expense
  await open(page, seen, "/money/new?type=receipt");
  await page.getByTestId("money-account").selectOption({ index: 1 });
  await page.getByTestId("money-amount").fill("7000");
  await page.getByTestId("payment-reference").fill("REF-77");
  await save(page);
  await expect(page.getByTestId("classic-payment")).toContainText("REF-77");
  await button(page, "Edit").click();
  await page.getByTestId("payment-reference").fill("REF-88");
  await save(page);
  await expect(page.getByTestId("classic-payment")).toContainText("REF-88");
  await button(page, "Back").click();
  await row(page, "REF-88")
    .getByRole("button", { name: /^Delete/ })
    .click();
  await confirm(page, "Delete");
  await expect(row(page, "REF-88")).toHaveCount(0);

  await open(page, seen, "/expenses/new");
  await page.getByTestId("expense-description").fill("Test rent");
  await page.getByTestId("money-account").selectOption({ index: 1 });
  await page.getByTestId("money-amount").fill("3000");
  await save(page);
  await expect(page.getByTestId("classic-expense")).toContainText("Test rent");
  await button(page, "Edit").click();
  await page.getByTestId("expense-description").fill("Test bill");
  await save(page);
  await expect(page.getByTestId("classic-expense")).toContainText("Test bill");
  await button(page, "Back").click();
  await row(page, "Test bill")
    .getByRole("button", { name: /^Delete/ })
    .click();
  await confirm(page, "Delete");
  await expect(row(page, "Test bill")).toHaveCount(0);

  // an accounting entry: draft, approve, void
  await open(page, seen, "/journal/new");
  for (const n of [0, 1]) {
    const line = page.getByTestId(`journal-line-${n}`);
    await line.getByLabel("Account").selectOption({ index: n + 1 });
    await line.getByLabel("Amount").fill("1000");
  }
  await page.getByLabel("Description").first().fill("Test entry");
  await save(page);
  const entry = page.getByTestId("classic-entry");
  await expect(entry).toContainText("Draft");
  await button(page, /^Approve/).click();
  await confirm(page, "Approve");
  await expect(entry).toContainText("Posted");
  await button(page, /^Void/).click();
  await confirm(page, "Void");
  await expect(entry).toContainText("Voided");
  await seen.settle();

  // the drawer that was used shows its lines, and its ledger too
  await open(page, seen, "/ledger");
  await page.getByTestId("ledger-bank").selectOption({ index: 1 });
  await page.getByTestId("report-show").click();
  await expect(page.getByTestId("classic-ledger").locator("tbody tr").nth(1)).toBeVisible();
  await seen.settle();

  expect([...seen.found]).toEqual([]);
});
