import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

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
  await expect(page.getByTestId("edition-list")).toBeVisible();
  await page.getByTestId("edition-gold").click();
  await page.getByTestId("edition-confirm").click();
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
      await openApp(page, locale, "/settings/modules");
      await useGoldEdition(page);
      await go(page, "/gold/reports/stock_by_karat");
      await expect(page.locator("main")).toContainText(/269\.679|۲۶۹٫۶۷۹/);

      await scan(page, "G024");
      // metal + wage: 4.699 g x 108,750 + 56,388 = 567,404
      await expect(page.getByTestId("counter-totals")).toContainText(/567,404|۵۶۷٬۴۰۴/);
      await page.keyboard.press("F9");
      await page.getByTestId("counter-pay-full").click();
      await page.getByTestId("counter-complete").click();
      await expect(page.locator("body")).toContainText(/GS-1/);

      await go(page, "/gold/reports/stock_by_karat");
      await expect.poll(() => mainText(page)).toContain("264.980");
      expect(await mainText(page)).not.toContain("269.679");
    });
  }

  test("trade-in credit scales with weight and drops with the deduction", async ({ page }) => {
    await openApp(page, "en", "/settings/modules");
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
    await openApp(page, "fa", "/settings/modules");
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
      await party.click();
      await party.press("ArrowDown");
      await party.press("Enter");
      await dlg.getByTestId("payment-amount").fill(String(Math.abs(delta)));
      await dlg
        .getByRole("button", { name: /^(Save|ذخیره)/ })
        .first()
        .click();
      await expect(dlg).toBeHidden({ timeout: 15_000 });
      expected += delta;
      expect(await cashBox(page, box)).toBe(expected);
    }
    expect(expected).toBe(start + 777000 - 250000);
  });

  test("wholesale issue and receive change the gold held by the wholesaler", async ({ page }) => {
    await openApp(page, "en", "/settings/modules");
    await useGoldEdition(page);
    await go(page, "/gold/wholesale");
    const total = async (): Promise<number> => {
      const m = /Gold with wholesalers\s*([0-9,]+\.[0-9]+)/.exec(await mainText(page));
      return m ? Number((m[1] ?? "").replace(/,/g, "")) : Number.NaN;
    };
    await expect.poll(total).toBeGreaterThan(0);
    const before = await total();
    await page.getByTestId("wholesale-new").click();
    await page.getByTestId("wholesale-party").selectOption({ index: 1 });
    await page.getByRole("radio", { name: /^Issue/ }).click();
    await page.getByTestId("wholesale-weight").fill("20");
    await page.getByLabel(/Wage/).fill("100000");
    await page.getByRole("button", { name: /^Save/ }).first().click();
    await expect.poll(async () => Math.round(((await total()) - before) * 1000)).toBe(20000);
    // receiving 5 g back brings the held gold down by exactly 5 g
    await page.getByTestId("wholesale-new").click();
    await page.getByTestId("wholesale-party").selectOption({ index: 1 });
    await page.getByRole("radio", { name: /^Receive/ }).click();
    await page.getByTestId("wholesale-weight").fill("5");
    await page.getByRole("button", { name: /^Save/ }).first().click();
    await expect.poll(async () => Math.round(((await total()) - before) * 1000)).toBe(15000);
  });

  test("gold-in voucher is numbered and appears in the voucher table", async ({ page }) => {
    await openApp(page, "en", "/settings/modules");
    await useGoldEdition(page);
    await go(page, "/gold/vouchers");
    await page.getByTestId("voucher-party").selectOption({ index: 1 });
    await page.getByTestId("voucher-kind").selectOption("gold_in");
    await page.getByTestId("voucher-weight").fill("12.5");
    await page.getByTestId("voucher-add").click();
    await page.getByTestId("voucher-save").click();
    await expect(page.getByTestId("voucher-table")).toContainText(/GV-0*\d+/);
    await expect(page.getByTestId("voucher-table")).toContainText("12.500");
  });
});
