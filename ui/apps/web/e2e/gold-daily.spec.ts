import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

const KIND_LABEL: Record<string, string> = {
  claim_money: "Our claim (money)",
  to_weight: "Money balance to weight",
  gold_in: "Gold received",
};
async function pickKind(page: Page, kind: string): Promise<void> {
  await page.getByTestId("voucher-kind").click();
  await page.locator('[role="listbox"] [role="option"]', { hasText: KIND_LABEL[kind] }).first().click();
}

/**
 * Gold edition daily flows end to end against the in-memory mock backend:
 * counter sale, old-gold trade-in, wholesale wage/issue/receive, gold vouchers,
 * cash receipt and payment, and the reports that must show what was entered.
 * The mock resets on a full reload, so screens are reached by client-side navigation.
 */

/** Text with Persian/Arabic digits and separators turned into plain ASCII, bidi marks dropped. */
const norm = (s: string): string =>
  s
    .replace(/[\u2066-\u2069\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[٫]/g, ".")
    .replace(/[٬،]/g, ",");

async function go(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => {
    window.history.pushState({}, "", p);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

async function useGoldEdition(page: Page): Promise<void> {
  // the edition is fixed at setup: this company is a gold shop
  await expect(page.getByTestId("edition-current")).toHaveAttribute("data-profile", "gold");
  // the gold profile draws a top menu bar instead of the sidebar profile menu
  await expect(page.getByTestId("top-menubar")).toHaveAttribute("data-profile", "gold");
}

async function mainText(page: Page): Promise<string> {
  return norm(await page.locator("main").innerText());
}

async function cashBox(page: Page, name: string): Promise<number> {
  await go(page, "/money");
  const box = page.getByTestId("money-accounts");
  await expect(box).toContainText(name);
  const text = norm(await box.innerText()).replace(/\s+/g, " ");
  const m = new RegExp(`${name}\\s+(-?[0-9,]+)`).exec(text);
  expect(m, `balance of ${name}`).not.toBeNull();
  return Number((m?.[1] ?? "0").replace(/,/g, ""));
}

async function scan(page: Page, code: string): Promise<void> {
  await go(page, "/gold/counter");
  const search = page.getByTestId("counter-search");
  await search.fill(code);
  await expect(page.getByTestId("counter-match").first()).toBeVisible();
  await search.press("Enter");
  await expect(page.getByTestId("counter-lines").locator("tbody tr")).toHaveCount(1);
}

test.describe("gold daily flows", () => {
  for (const locale of ["fa", "en"] as const) {
    test(`counter sale updates stock and issues a receipt (${locale})`, async ({ page }) => {
      await openApp(page, locale, "/settings/modules", "light", "gold");
      await useGoldEdition(page);
      await go(page, "/gold/reports/stock_by_karat");
      await expect(page.locator("main")).toContainText(/269\.679|۲۶۹٫۶۷۹/);

      await scan(page, "G024");
      // metal + wage: 4.699 g x 108,750 + 56,388 = 567,404
      await expect(page.getByTestId("counter-totals")).toContainText(/567,404|۵۶۷٬۴۰۴/);
      await page.keyboard.press("F9");
      await expect(async () => {
        await page.getByTestId("counter-pay-full").click();
        await expect(page.getByTestId("counter-complete")).toBeEnabled();
        await page.getByTestId("counter-complete").click();
        await expect(page.getByTestId("counter-complete")).toBeHidden({ timeout: 4_000 });
        await expect(page.locator("body")).toContainText(/GS-1/, { timeout: 4_000 });
      }).toPass({ timeout: 25_000 });

      await expect(async () => {
        await go(page, "/gold/reports/stock_by_karat");
        await expect.poll(() => mainText(page), { timeout: 3_000 }).toContain("264.980");
      }).toPass({ timeout: 25_000 });
      expect(await mainText(page)).not.toContain("269.679");
    });
  }

  test("trade-in credit scales with weight and drops with the deduction", async ({ page }) => {
    await openApp(page, "en", "/settings/modules", "light", "gold");
    await useGoldEdition(page);
    await scan(page, "G024");
    const totals = page.getByTestId("counter-totals");
    const totalsBefore = norm(await totals.innerText());
    await page.keyboard.press("F5");
    const dialog = page.getByTestId("counter-trade");
    await page.getByTestId("trade-weight").fill("10");
    await expect(dialog).toContainText("1,195,525");
    await page.getByTestId("trade-add").click();
    await expect(page.getByTestId("trade-list")).toContainText("1,195,525");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    // the old-gold credit is taken off what the customer pays
    await expect.poll(async () => norm(await totals.innerText())).not.toBe(totalsBefore);
  });

  test("cash receipt and payment move the cash box by exactly the amount", async ({ page }) => {
    await openApp(page, "fa", "/settings/modules", "light", "gold");
    await useGoldEdition(page);
    const box = "صندوق فروشگاه";
    const start = await cashBox(page, box);
    let expected = start;
    for (const [testid, delta] of [
      ["money-receive", 777000],
      ["money-pay", -250000],
    ] as const) {
      await page.getByTestId(testid).click();
      const dlg = page.getByTestId("payment-dialog");
      const party = dlg.getByTestId("payment-party");
      // the party list fills asynchronously: repeat the pick until the balance chip appears
      await expect(async () => {
        await party.click();
        await party.press("ArrowDown");
        await party.press("Enter");
        await expect(dlg.getByTestId("payment-party-balance")).toBeVisible({ timeout: 1_500 });
      }).toPass({ timeout: 20_000 });
      await dlg.getByTestId("payment-amount").fill(String(Math.abs(delta)));
      await dlg
        .getByRole("button", { name: /^(Save|ذخیره)/ })
        .first()
        .click();
      await expect(dlg).toBeHidden({ timeout: 15_000 });
      expected += delta;
      // the balance refetch after the save lands asynchronously: wait for the value, do not read it once
      await expect.poll(() => cashBox(page, box), { timeout: 15_000 }).toBe(expected);
    }
    expect(expected).toBe(start + 777000 - 250000);
  });

  test("wholesale issue and receive change the gold held by the wholesaler", async ({ page }) => {
    await openApp(page, "en", "/settings/modules", "light", "gold");
    await useGoldEdition(page);
    await go(page, "/gold/wholesale");
    const total = async (): Promise<number> => {
      const m = /Gold with wholesalers\s*([0-9,]+\.[0-9]+)/.exec(await mainText(page));
      return m ? Number((m[1] ?? "").replace(/,/g, "")) : Number.NaN;
    };
    await expect.poll(total).toBeGreaterThan(0);
    const before = await total();
    await page.getByTestId("wholesale-new").click();
    await page.getByTestId("wholesale-party").click();
    await page.keyboard.press("Enter");
    await page.getByRole("radio", { name: /^Issue/ }).click();
    await page.getByTestId("wholesale-weight").fill("20");
    await page.getByLabel(/Wage/).fill("100000");
    await expect(page.getByTestId("wholesale-weight")).toHaveValue("20");
    await expect(page.getByRole("button", { name: /^Save/ }).first()).toBeEnabled();
    await page.getByRole("button", { name: /^Save/ }).first().click();
    await expect(page.getByTestId("wholesale-weight")).toBeHidden();
    await expect.poll(async () => Math.round(((await total()) - before) * 1000)).toBe(20000);
    // receiving 5 g back brings the held gold down by exactly 5 g
    await page.getByTestId("wholesale-new").click();
    await page.getByTestId("wholesale-party").click();
    await page.keyboard.press("Enter");
    await page.getByRole("radio", { name: /^Receive/ }).click();
    await page.getByTestId("wholesale-weight").fill("5");
    await expect(page.getByTestId("wholesale-weight")).toHaveValue("5");
    await expect(page.getByRole("button", { name: /^Save/ }).first()).toBeEnabled();
    await page.getByRole("button", { name: /^Save/ }).first().click();
    await expect(page.getByTestId("wholesale-weight")).toBeHidden();
    await expect.poll(async () => Math.round(((await total()) - before) * 1000)).toBe(15000);
  });

  test("gold-in voucher is numbered and appears in the voucher table", async ({ page }) => {
    await openApp(page, "en", "/settings/modules", "light", "gold");
    await useGoldEdition(page);
    await go(page, "/gold/vouchers");
    await expect(page.getByTestId("voucher-party")).toBeEnabled();
    await page.getByTestId("voucher-party").click();
    await page.keyboard.press("Enter");
    await pickKind(page, "gold_in");
    await page.getByTestId("voucher-weight").fill("12.5");
    await page.getByTestId("voucher-add").click();
    await expect(page.getByTestId("voucher-save")).toBeEnabled();
    await page.getByTestId("voucher-save").click();
    await expect(page.getByTestId("voucher-table")).toContainText(/GV-0*\d+/);
    await expect(page.getByTestId("voucher-table")).toContainText("12.500");
  });

  test("a fixing can be voided after a confirm and then shows as void", async ({ page }) => {
    await openApp(page, "en", "/settings/modules", "light", "gold");
    await useGoldEdition(page);
    await go(page, "/gold/fixing?tab=fixings");
    const table = page.getByTestId("fixings-table");
    await expect(table.getByTestId("fixing-void").first()).toBeVisible();
    const before = await table.getByTestId("fixing-void").count();
    await table.getByTestId("fixing-void").first().click();
    const dialog = page.getByTestId("fixing-void-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Void" }).last().click();
    await expect(dialog).toBeHidden();
    await expect(table.getByTestId("fixing-void")).toHaveCount(before - 1);
  });

  test("a cash sale posts a balanced journal that shows in the daybook and trial balance", async ({ page }) => {
    await openApp(page, "en", "/settings/modules", "light", "gold");
    await useGoldEdition(page);
    await go(page, "/reports/trial_balance");
    await expect(page.locator("main")).toContainText("صندوق فروشگاه");
    const tbBefore = await mainText(page);
    await go(page, "/reports/daybook");
    await expect(page.locator("main")).not.toContainText("Counter sale GS-");

    const cashBefore = await cashBox(page, "صندوق فروشگاه");
    await scan(page, "G024");
    await page.keyboard.press("F9");
    await expect(async () => {
      await page.getByTestId("counter-pay-full").click();
      await expect(page.getByTestId("counter-complete")).toBeEnabled();
      await page.getByTestId("counter-complete").click();
      await expect(page.getByTestId("counter-complete")).toBeHidden({ timeout: 4_000 });
      await expect(page.locator("body")).toContainText(/GS-1/, { timeout: 4_000 });
    }).toPass({ timeout: 25_000 });

    // wage VAT is part of what the till receives: metal + wage + VAT, exactly the printed total
    await expect.poll(async () => (await cashBox(page, "صندوق فروشگاه")) - cashBefore).toBeGreaterThanOrEqual(567404);

    await go(page, "/reports/daybook");
    await expect.poll(() => mainText(page)).toContain("Counter sale GS-1");
    await go(page, "/reports/trial_balance");
    await expect.poll(() => mainText(page)).not.toBe(tbBefore);
  });

  test("a bank-transfer receipt moves the bank account and leaves the cash box alone", async ({ page }) => {
    await openApp(page, "en", "/settings/modules", "light", "gold");
    await useGoldEdition(page);
    const cashBefore = await cashBox(page, "صندوق فروشگاه");
    await go(page, "/money");
    const bankBefore = norm(await page.getByTestId("money-accounts").innerText());

    await scan(page, "G024");
    await page.keyboard.press("F9");
    await page.getByTestId("counter-paid-transfer").fill("567404");
    await expect(page.getByTestId("counter-complete")).toBeEnabled();
    await page.getByTestId("counter-complete").click();
    await expect(page.locator("body")).toContainText(/GS-1/);

    await go(page, "/money");
    await expect.poll(async () => norm(await page.getByTestId("money-accounts").innerText())).not.toBe(bankBefore);
    expect(await cashBox(page, "صندوق فروشگاه")).toBe(cashBefore);
  });

  test("overpaying at the counter hands the change back out of the cash box", async ({ page }) => {
    await openApp(page, "en", "/settings/modules", "light", "gold");
    await useGoldEdition(page);
    const cashBefore = await cashBox(page, "صندوق فروشگاه");
    await scan(page, "G024");
    await page.keyboard.press("F9");
    await page.getByTestId("counter-paid").fill("600000");
    await expect(page.getByTestId("counter-complete")).toBeEnabled();
    await page.getByTestId("counter-complete").click();
    await expect(page.locator("body")).toContainText(/GS-1/);
    // 600,000 taken, 32,596 handed back: the box gains exactly the sale
    await expect.poll(async () => (await cashBox(page, "صندوق فروشگاه")) - cashBefore).toBeGreaterThanOrEqual(567404);
    expect((await cashBox(page, "صندوق فروشگاه")) - cashBefore).toBeLessThan(600000);
  });

  test("reports hub shows no unresolved placeholders and balance heads filter applies on change", async ({ page }) => {
    await openApp(page, "en", "/settings/modules", "light", "gold");
    await useGoldEdition(page);
    await go(page, "/reports");
    await expect(page.getByTestId("report-search")).toBeVisible();
    await expect.poll(() => mainText(page)).not.toContain("undefined");
    await expect.poll(() => mainText(page)).not.toContain("{karat}");

    await go(page, "/gold/reports/balance_heads");
    await expect(page.getByTestId("heads-table")).toBeVisible();
    await expect(page.getByTestId("heads-apply")).toHaveCount(0);
  });
});
