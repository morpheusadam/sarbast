import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";
import { account, cap } from "./seed";

const today = new Date().toISOString().slice(0, 10);

test.describe("ledger screens against the real backend", () => {
  test.use({ storageState: STORAGE_STATE });

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: STORAGE_STATE, baseURL: test.info().project.use.baseURL });
    const req = ctx.request;
    const cash = await account(req, "E2E-CASH", "E2E cash", "asset");
    const sales = await account(req, "E2E-SALES", "E2E sales", "income");
    await cap(req, "sb_ledger.journal.post", {
      date: today,
      memo: "e2e sale",
      lines: [
        { account_id: cash, debit_minor: "2500", credit_minor: "0" },
        { account_id: sales, debit_minor: "0", credit_minor: "2500" },
      ],
    });
    await ctx.close();
  });

  test("the chart of accounts shows the posted balance", async ({ page }) => {
    await page.goto("/accounts");
    await expect(page.getByRole("heading", { name: "Chart of accounts" }).first()).toBeVisible();
    const row = page.getByTestId("account-tree").getByRole("row", { name: /E2E cash/ });
    await expect(row).toContainText("2,500");
  });

  test("the trial balance lists the account", async ({ page }) => {
    await page.goto("/reports/trial_balance");
    await expect(page.getByRole("cell", { name: "E2E cash" }).first()).toBeVisible();
  });

  test("the daybook lists the posted voucher", async ({ page }) => {
    await page.goto("/reports/daybook");
    await expect(page.getByRole("cell", { name: "e2e sale" }).first()).toBeVisible();
  });

  test("closing the day moves the business date", async ({ page }) => {
    await page.goto("/close");
    await expect(page.getByRole("heading", { name: "Close day & period" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Close the day" }).click();
    await expect(page.getByText(/Day closed\. Business date is now/)).toBeVisible();
    // the other specs post into this workspace too
    await cap(page.request, "sb_ledger.close.unlock", {});
  });
});
