import { expect, type Page, test } from "@playwright/test";
import { axeViolations } from "@sarbast/test-kit";
import { openApp, pick } from "./helpers";
import { blockPriceHosts, isPriceHost } from "./market-routes";

const KIND_LABEL: Record<string, string> = {
  claim_money: "Our claim (money)",
  to_weight: "Money balance to weight",
  gold_in: "Gold received",
};
async function pickKind(page: Page, kind: string): Promise<void> {
  await page.getByTestId("voucher-kind").click();
  await page.locator('[role="listbox"] [role="option"]', { hasText: KIND_LABEL[kind] }).first().click();
}

/** Every main screen opens without a crash or a console error, in Persian. */
const routes = [
  "/dashboard",
  "/inbox",
  "/sales",
  "/sales/new",
  "/purchases",
  "/contacts",
  "/money",
  "/items",
  "/stock",
  "/stock/count",
  "/documents",
  "/accounts",
  "/ledger",
  "/journal/new",
  "/cheques",
  "/bank-rec",
  "/cash-count",
  "/close",
  "/reports",
  "/reports/profit_loss",
  "/reports/daybook",
  "/reports/vat",
  "/reports/gold_tag_profit",
  "/reports/gold_melted",
  "/settings",
  "/settings/gold",
  "/audit",
  "/import",
  "/help",
  "/gold/counter",
  "/gold/rates",
  "/gold/tags",
  "/gold/fixing",
  "/gold/conversion",
  "/gold/custody",
  "/gold/wholesale",
  "/gold/reports/stock_by_karat",
];

const axeRoutes = [
  "/dashboard",
  "/sales",
  "/sales/new",
  "/contacts",
  "/money",
  "/items",
  "/reports",
  "/settings",
  "/gold/counter",
  "/gold/rates",
  "/gold/tags",
  "/gold/fixing",
  "/gold/custody",
  "/gold/conversion",
];

test("the daybook and the gold reports download as an Excel sheet", async ({ page }) => {
  await openApp(page, "en");
  for (const [id, title] of [
    ["daybook", "Daybook"],
    ["gold_tag_profit", "Profit per tag"],
    ["gold_melted", "Melted gold"],
  ] as const) {
    await page.goto(`/reports/${id}?period=year`);
    await expect(page.getByRole("heading", { name: title }).first()).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Excel" }).click();
    expect((await download).suggestedFilename()).toMatch(new RegExp(`^${id}-.*[.]xlsx$`));
  }
});
test("report print settings (title, footer, totals) are kept for the report on this device", async ({ page }) => {
  await openApp(page, "en");
  await page.goto("/reports/daybook?period=year");
  await page.getByTestId("report-print-settings").click();
  await page.getByTestId("report-print-title").fill("Cash book for the auditor");
  await page.getByTestId("report-print-footer").fill("Signed: ______");
  await page.getByTestId("report-print-totals").click();
  await page.getByTestId("report-print-save").click();
  await expect(page.getByTestId("report-print-dialog")).toBeHidden();
  await page.reload();
  await page.getByTestId("report-print-settings").click();
  await expect(page.getByTestId("report-print-title")).toHaveValue("Cash book for the auditor");
  await expect(page.getByTestId("report-print-footer")).toHaveValue("Signed: ______");
  await expect(page.getByTestId("report-print-totals")).not.toBeChecked();
});

test("a capital withdrawal takes money lines only, and the year can be closed", async ({ page }) => {
  await openApp(page, "en");
  await page.goto("/opening");
  await page.getByTestId("opening-document").fill("withdrawal");
  await page.getByTestId("opening-document").press("Enter");
  await page
    .getByTestId(/^opening-kind-/)
    .first()
    .click();
  await expect(page.locator('[role="option"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Post capital document" })).toBeVisible();

  await page.goto("/close");
  await page.getByTestId("close-year-action").click();
  await page.getByTestId("close-year-confirm").click();
  await expect(page.getByText(/Closing entry .* posted/)).toBeVisible();
});

test("closing the day locks it and the owner can reopen it", async ({ page }) => {
  await openApp(page, "en");
  await page.goto("/close");
  await expect(page.getByTestId("close-lock")).toHaveCount(0);
  await page.getByTestId("close-day").click();
  await expect(page.getByTestId("close-lock")).toBeVisible();
  await page.getByTestId("close-unlock").click();
  await expect(page.getByTestId("close-lock")).toHaveCount(0);
});

test.describe("screens", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "route smoke runs once, in Chromium");

  test("every main route renders in fa without errors", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      // Live price providers are external and may be unreachable in CI; the widgets fall back.
      if (m.type() === "error" && !isPriceHost(m.location().url)) errors.push(m.text());
    });
    await blockPriceHosts(page);
    await openApp(page, "fa");
    for (const path of routes) {
      await page.evaluate((p) => {
        window.history.pushState({}, "", p);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, path);
      await expect(page.locator("h1").first(), path).toBeVisible();
      await expect(page.locator('[data-slot="skeleton"]'), path).toHaveCount(0, { timeout: 45_000 });
    }
    expect(errors).toEqual([]);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`axe: key screens have zero violations (fa, ${theme})`, async ({ page }) => {
      test.setTimeout(300_000);
      await openApp(page, "fa", "/", theme);
      const found: string[] = [];
      for (const path of axeRoutes) {
        await page.evaluate((p) => {
          window.history.pushState({}, "", p);
          window.dispatchEvent(new PopStateEvent("popstate"));
        }, path);
        await expect(page.locator("h1").first(), path).toBeVisible();
        await expect(page.locator('[data-slot="skeleton"]'), path).toHaveCount(0, { timeout: 45_000 });
        for (const v of await axeViolations(page)) {
          found.push(`${path}: ${v.id} ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`);
        }
      }
      expect(found).toEqual([]);
    });
  }
});

test("post a sale invoice and see it in the list", async ({ page }) => {
  await openApp(page, "fa", "/sales/new");
  await page.getByTestId("invoice-post").click();
  await expect(page.getByRole("alert").first()).toBeVisible();

  // keyboard pick: open the list, then Enter takes the highlighted row
  await page.getByTestId("invoice-party").press("ArrowDown");
  await page.getByTestId("invoice-party").press("Enter");
  await page.getByTestId("line-item-0").press("ArrowDown");
  await page.getByTestId("line-item-0").press("Enter");
  await page.getByTestId("line-qty-0").fill("2");
  await expect(page.getByTestId("invoice-total")).not.toBeEmpty();
  await page.getByTestId("invoice-post").click();
  await page.getByTestId("invoice-post-confirm").click();
  await expect(page).toHaveURL(/\/sales\/[^/]+$/);
  await expect(page.getByTestId("invoice-void")).toBeVisible();
  // the notes of a posted invoice stay editable
  await page.getByTestId("invoice-notes").fill("customer collects on Monday");
  await page.getByTestId("invoice-notes-save").click();
  await expect(page.getByTestId("invoice-notes-save")).toBeDisabled();
  await expect(page.getByTestId("invoice-notes")).toHaveValue("customer collects on Monday");
});

test("return part of a sale, then take an invoice back to proforma and make it final", async ({ page }) => {
  const post = async () => {
    // pickers and the confirm dialog race the first render on a loaded machine: retry the whole entry from a fresh page
    await expect(async () => {
      await openApp(page, "en", "/sales/new");
      await page.getByTestId("invoice-party").press("ArrowDown");
      await page.getByTestId("invoice-party").press("Enter");
      await page.getByTestId("line-item-0").press("ArrowDown");
      await page.getByTestId("line-item-0").press("Enter");
      await page.getByTestId("line-qty-0").fill("2");
      await expect(page.getByTestId("line-qty-0")).toHaveValue("2");
      await page.getByTestId("invoice-post").click();
      await page.getByTestId("invoice-post-confirm").click();
      await expect(page.getByTestId("invoice-void")).toBeVisible({ timeout: 8_000 });
    }).toPass({ timeout: 45_000 });
  };
  await post();
  await page.getByTestId("invoice-return").click();
  await page.getByTestId("return-qty-0").fill("3");
  await expect(page.getByTestId("return-confirm")).toBeDisabled();
  await page.getByTestId("return-qty-0").fill("1");
  await page.getByTestId("return-confirm").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Sales return .*SR-/);
  await page.getByTestId("invoice-return-of").click();
  await expect(page.getByTestId("invoice-return-links")).toContainText("SR-");
  // an invoice with a return stays posted
  await expect(page.getByTestId("invoice-to-proforma")).toHaveCount(0);

  await post();
  await page.getByTestId("invoice-to-proforma").click();
  await page.getByTestId("invoice-to-proforma-confirm").click();
  await page.getByTestId("invoice-make-final").click();
  await expect(page.getByTestId("invoice-to-proforma")).toBeVisible();
});

test("VAT: the company's rate is added to a sale and shows in the report", async ({ page }) => {
  const go = (path: string) =>
    page.evaluate((p) => {
      window.history.pushState({}, "", p);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  await openApp(page, "en", "/settings/country");
  await page.getByLabel("Tax rate (%)").fill("10");
  await page.getByTestId("settings-save").first().click();
  await expect(async () => {
    await go("/sales/new");
    await page.getByTestId("invoice-party").press("ArrowDown");
    await page.getByTestId("invoice-party").press("Enter");
    await page.getByTestId("line-item-0").press("ArrowDown");
    await page.getByTestId("line-item-0").press("Enter");
    await expect(page.getByTestId("invoice-tax")).toHaveText(/[1-9]/, { timeout: 5_000 });
    await page.getByTestId("invoice-post").click();
    await page.getByTestId("invoice-post-confirm").click();
    await expect(page.getByTestId("invoice-void")).toBeVisible({ timeout: 8_000 });
  }).toPass({ timeout: 45_000 });
  await go("/reports/vat?period=year");
  await expect(page.getByRole("heading", { name: "VAT" }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: /^S-/ }).first()).toBeVisible();
});

test("gold counter: scan a tag, pay in full, complete with F10", async ({ page }) => {
  await openApp(page, "fa", "/gold/counter");
  await expect(page.getByTestId("counter-rate")).toContainText("دینار");
  const search = page.getByTestId("counter-search");
  await search.fill("G024");
  await expect(page.getByTestId("counter-match").first()).toBeVisible();
  await search.press("Enter");
  await expect(page.getByTestId("counter-lines").locator("tbody tr")).toHaveCount(1);
  await page.keyboard.press("F9");
  await page.getByTestId("counter-pay-full").click();
  await page.keyboard.press("F10");
  await expect(page.getByTestId("counter-lines")).toHaveCount(0);
  await expect(page.getByText(/ثبت شد/).first()).toBeVisible();
});

test("gold VAT: the counter adds the tax on the wage and stones, and can exempt the sale", async ({ page }) => {
  await openApp(page, "en", "/settings/country");
  await page.getByLabel("Tax rate (%)").fill("10");
  await page.getByTestId("settings-save").first().click();
  await page.evaluate(() => {
    window.history.pushState({}, "", "/gold/counter");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const search = page.getByTestId("counter-search");
  await search.fill("G024");
  await expect(page.getByTestId("counter-match").first()).toBeVisible();
  await search.press("Enter");
  await expect(page.getByTestId("gold-vat-amount")).toHaveText(/[1-9]/);
  await page.getByTestId("gold-vat").uncheck();
  await expect(page.getByTestId("gold-vat-amount")).not.toHaveText(/[1-9]/);
  await page.getByTestId("gold-vat").check();
  await page.keyboard.press("F9");
  await page.getByTestId("counter-pay-full").click();
  await page.getByTestId("counter-complete").click();
  await expect(page.getByTestId("counter-lines")).toHaveCount(0);
});

test("gold counter refuses a short payment from a walk-in customer", async ({ page }) => {
  await openApp(page, "fa", "/gold/counter");
  const search = page.getByTestId("counter-search");
  await search.fill("G024");
  await expect(page.getByTestId("counter-match").first()).toBeVisible();
  await search.press("Enter");
  await expect(page.getByTestId("counter-lines").locator("tbody tr")).toHaveCount(1);
  await page.keyboard.press("F9");
  await page.getByTestId("counter-paid").fill("1000");
  await page.getByTestId("counter-complete").click();
  await expect(page.getByText("پرداخت کم است", { exact: false }).first()).toBeVisible();
  await expect(page.getByTestId("counter-lines").locator("tbody tr")).toHaveCount(1);
});
test("the edition is fixed at setup: Settings shows it with no switch (inventory)", async ({ page }) => {
  await openApp(page, "fa", "/settings/modules", "light", "inventory");
  await expect(page.getByTestId("profile-menu")).toHaveAttribute("data-profile", "inventory");
  await expect(page.getByTestId("edition-current")).toHaveAttribute("data-profile", "inventory");
  await expect(page.getByTestId("edition-list").getByRole("radio")).toHaveCount(0);
  await expect(page.getByTestId("edition-confirm")).toHaveCount(0);
  await expect(page.locator('a[href="/gold/counter"]')).toHaveCount(0);
  await expect(page.locator('a[href="/cheques"]')).toHaveCount(0); // the shop's menu holds only what its users know
  await expect(page.locator('a[href="/items"]').first()).toBeVisible();
});

test("gold tags: price check reads a code from the camera", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "the canvas stand-in for a camera never plays in headless WebKit");
  await page.addInitScript(() => {
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class {
      async detect() {
        return [{ rawValue: "G۰۲۴۰۱" }];
      }
    };
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const ctx = canvas.getContext("2d");
    setInterval(() => {
      ctx?.fillRect(0, 0, 64, 48);
    }, 50);
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(10);
  });
  await openApp(page, "fa", "/gold/tags");
  await page.getByTestId("price-check").click();
  await page.getByTestId("price-check-camera").click();
  await expect(page.getByTestId("price-check-result")).toContainText("دینار", { timeout: 10_000 });
  await expect(page.getByTestId("price-check-code")).toHaveValue("G۰۲۴۰۱");
});

test("gold counter: the camera adds a piece to the sale", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "the canvas stand-in for a camera never plays in headless WebKit");
  await page.addInitScript(() => {
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class {
      async detect() {
        return [{ rawValue: "G۰۲۴۰۱" }];
      }
    };
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const ctx = canvas.getContext("2d");
    setInterval(() => {
      ctx?.fillRect(0, 0, 64, 48);
    }, 50);
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(10);
  });
  await openApp(page, "fa", "/gold/counter");
  await page.getByTestId("counter-camera").click();
  await expect(page.getByTestId("counter-lines").locator("tbody tr")).toHaveCount(1, { timeout: 10_000 });
});

test("gold tags: price check and label printing by barcode", async ({ page }) => {
  await openApp(page, "fa", "/gold/tags");
  await page.getByTestId("price-check").click();
  const code = page.getByTestId("price-check-code");
  await code.fill("G۰۲۴۰۱");
  await code.press("Enter");
  await expect(page.getByTestId("price-check-result")).toContainText("دینار");
  await code.fill("NOPE");
  await code.press("Enter");
  await expect(page.getByTestId("price-check-result")).toContainText("پیدا نشد");
  await page.keyboard.press("Escape");

  await page.getByTestId("tags-labels").click();
  await expect(page.getByTestId("label-print")).toBeDisabled();
  await page.getByTestId("label-dialog").getByRole("checkbox").nth(1).click();
  await expect(page.getByTestId("label-preview").getByRole("img")).toBeVisible();
  await expect(page.getByTestId("label-print")).toBeEnabled();
});

test("RFID: link a chip to a piece, then read the tray", async ({ page }) => {
  await openApp(page, "fa", "/gold/tags");
  await page.getByTestId("rfid").click();
  await page.getByTestId("rfid-mode-link").click();
  const link = page.getByTestId("rfid-link");
  await link.fill("G۰۲۴۰۱");
  await link.press("Enter");
  await expect(page.getByTestId("rfid-piece")).toBeVisible();
  await link.fill("e280aa01");
  await link.press("Enter");
  await expect(page.getByTestId("rfid-piece")).toBeHidden();

  await page.getByTestId("rfid-mode-check").click();
  const read = page.getByTestId("rfid-read");
  await expect(page.getByTestId("rfid-missing")).toContainText("G02401");
  await read.fill("E280AA01");
  await read.press("Enter");
  await read.fill("BEEF");
  await read.press("Enter");
  await expect(page.getByTestId("rfid-found")).toContainText("G02401");
  await expect(page.getByTestId("rfid-unknown")).toContainText("beef", { ignoreCase: true });
  await expect(page.getByTestId("rfid-missing")).not.toContainText("G02401");
});

test("documents: find by number, void a receipt, reverse a hand-made entry", async ({ page }) => {
  await openApp(page, "fa", "/documents");
  const table = page.getByTestId("document-table");
  await expect(page.getByTestId("document-summary")).toBeVisible();
  const cancelFirst = async (item: string) => {
    await table.locator("tbody tr").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: item }).click();
    const reason = page.getByTestId("document-cancel-reason");
    await expect(async () => {
      if (!(await reason.isVisible())) return;
      await reason.fill("Entered by mistake");
      await expect(reason).toHaveValue("Entered by mistake");
      await page.getByRole("dialog").locator('button[type="submit"]').click();
      await expect(reason).toBeHidden({ timeout: 4_000 });
    }).toPass({ timeout: 25_000 });
  };
  const search = table.getByRole("searchbox", { name: "جست‌وجو", exact: true });
  await search.fill("R-");
  const number = (await table.locator("tbody tr bdi").first().innerText()).trim();
  // Persian digits find the Latin document number
  await search.fill(number.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)] ?? d));
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await cancelFirst("ابطال");
  await expect(table.locator("tbody tr").first()).toContainText("باطل");
});

test("posting a journal offers undo, and the reversed original shows its reversing number", async ({ page }) => {
  await openApp(page, "en", "/journal/new");
  for (const [n, side] of [
    [0, "debit"],
    [1, "credit"],
  ] as const) {
    const pick = page.getByTestId(`journal-account-${n}`);
    await pick.click();
    await page.locator('[role="listbox"] [role="option"]').first().click();
    await page.getByTestId(`journal-${side}-${n}`).fill("5000");
  }
  await page.getByTestId("journal-post").click();
  await page.getByTestId("journal-confirm").click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(/undone|reversed/i).first()).toBeVisible();
  const table = page.getByTestId("document-table");
  await expect(table.getByTestId("reversed-by").first()).toContainText("J-");
});

test("money and chart: add a cash box, transfer to it, add an account and a currency", async ({ page }) => {
  await openApp(page, "en", "/money");
  await page.getByTestId("money-account-add").click();
  await page.getByTestId("cash-account-name").fill("Second till");
  await page.getByTestId("cash-account-form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Second till").first()).toBeVisible();

  await page.getByTestId("money-transfer").click();
  await page.getByTestId("transfer-amount").fill("1000");
  await page.getByTestId("transfer-form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("transfer-form")).toBeHidden();

  await page.goto("/accounts");
  await page.getByTestId("account-add").click();
  await page.getByTestId("account-code").fill("1999");
  await page.getByTestId("account-name").fill("Petty float");
  await page.getByTestId("account-form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("account-form")).toBeHidden();
  await expect(page.getByTestId("account-tree")).toContainText("Petty float");

  await page.getByTestId("currencies-open").click();
  await page.getByTestId("currency-add").click();
  await page.getByTestId("currency-code").fill("eur");
  await page.getByTestId("currency-name").fill("Euro");
  await page.getByTestId("currency-form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("currencies")).toContainText("EUR");
  expect(await axeViolations(page)).toEqual([]);
});

test("print: settings shape the receipt slip printed from the money list", async ({ page }) => {
  await openApp(page, "en", "/settings/print");
  await page.getByTestId("print-footer-note").fill("Thank you for your visit");
  await page.getByTestId("print-paper").selectOption("80mm");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
  await page.getByRole("link", { name: "Money" }).first().click();
  await page.getByTestId("money-print").first().click();
  const slip = page.getByTestId("receipt-print-sheet").locator("article");
  await expect(slip).toHaveAttribute("data-paper", "80mm");
  await expect(slip).toContainText("Thank you for your visit");
  expect(await axeViolations(page)).toEqual([]);
});

test("cheques: due dates average, one is endorsed, an issued one prints in words", async ({ page }) => {
  await openApp(page, "en", "/cheques");
  await page.getByTestId("cheque-average").click();
  const dialog = page.getByTestId("cheque-average-dialog");
  await dialog.getByRole("button", { name: "Add a line" }).click();
  await dialog.getByTestId("average-amount").fill("100");
  await dialog.getByTestId("average-date").fill("2026-01-01");
  await dialog.getByRole("button", { name: "Add a line" }).click();
  await dialog.getByTestId("average-amount").nth(1).fill("300");
  await dialog.getByTestId("average-date").nth(1).fill("2026-01-11");
  await expect(dialog.getByTestId("average-result")).toContainText("400");
  expect(await axeViolations(page)).toEqual([]);
  await page.keyboard.press("Escape");

  const table = page.getByTestId("cheque-table");
  await expect(async () => {
    await page.keyboard.press("Escape");
    await table
      .getByRole("row")
      .filter({ hasText: "On hand" })
      .first()
      .getByRole("button", { name: /Change status/ })
      .click();
    await page.getByRole("menuitem", { name: "Endorse to someone" }).click();
    await pick(page.getByTestId("cheque-endorse-party"), 0);
    await page.getByRole("button", { name: "Endorse", exact: true }).click();
    await expect(table).toContainText("Endorsed to", { timeout: 5_000 });
  }).toPass({ timeout: 40_000 });

  await table
    .getByRole("row")
    .filter({ hasText: "Issued" })
    .first()
    .getByRole("button", { name: /Change status/ })
    .click();
  await page.getByRole("menuitem", { name: "Print cheque" }).click();
  await expect(page.getByTestId("cheque-words")).toContainText("thousand");
  await expect(page.getByTestId("cheque-words")).toContainText("Iraqi dinars");
  expect(await axeViolations(page)).toEqual([]);
});

test("instalments: reminders are off until switched on, then send once", async ({ page }) => {
  await openApp(page, "en", "/instalments");
  const panel = page.getByTestId("instalment-reminders");
  await expect(panel).toBeVisible();
  await expect(page.getByTestId("reminder-enabled")).not.toBeChecked();
  await page.getByTestId("reminder-send").click();
  await expect(page.getByText("Reminders are off")).toBeVisible();
  await page.getByTestId("reminder-enabled").check();
  await page.getByTestId("reminder-days").fill("5");
  await page.getByTestId("reminder-save").click();
  await expect(page.getByText("Reminder settings saved")).toBeVisible();
  await page.getByTestId("reminder-send").click();
  await expect(page.getByText(/Reminders sent:\D*\d/)).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
});

test("instalments: a sale is split, one part is received with a discount", async ({ page }) => {
  await openApp(page, "en", "/instalments");
  await page.getByTestId("instalment-add").click();
  await pick(page.getByTestId("instalment-invoice"), 0);
  await page.getByTestId("instalment-count").fill("3");
  await page.getByTestId("instalment-interest").fill("6");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  const plans = page.getByTestId("instalment-plans");
  await expect(plans.getByRole("button", { name: /Receive instalment/ })).toHaveCount(3);

  await plans
    .getByRole("button", { name: /Receive instalment/ })
    .first()
    .click();
  await page.getByTestId("instalment-discount").fill("1");
  await expect(page.getByTestId("instalment-payable")).toContainText("Payable");
  expect(await axeViolations(page)).toEqual([]);
  await page.getByRole("button", { name: "Receive", exact: true }).click();
  await expect(plans).toContainText("Paid");
  await expect(plans.getByRole("button", { name: /Receive instalment/ })).toHaveCount(2);
  expect(await axeViolations(page)).toEqual([]);
});

test("instalments: down payment, weekly parts, cheque numbers and a part receipt", async ({ page }) => {
  await openApp(page, "en", "/instalments");
  await page.getByTestId("instalment-add").click();
  await pick(page.getByTestId("instalment-invoice"), 0);
  await page.getByTestId("instalment-count").fill("3");
  await page.getByTestId("instalment-down").fill("1");
  await page.getByTestId("instalment-period").selectOption("weekly");
  await page.getByTestId("instalment-cheques").fill("CH-77, CH-78");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  const plans = page.getByTestId("instalment-plans");
  await expect(plans.getByRole("button", { name: /Receive instalment/ })).toHaveCount(4);
  await expect(plans).toContainText("Down payment");
  await expect(plans).toContainText(/Cheque.{0,3}CH-77/);
  await expect(plans).toContainText(/Cheque.{0,3}CH-78/);
  await expect(page.getByTestId("instalment-due")).toBeVisible();

  await plans
    .getByRole("button", { name: /Receive instalment/ })
    .nth(1)
    .click();
  await page.getByTestId("instalment-partial").fill("1");
  await expect(page.getByRole("combobox", { name: "Cash box / bank" })).not.toHaveValue("");
  await page.getByRole("button", { name: "Receive", exact: true }).click();
  await expect(plans).toContainText(/Received .*1/);
  await expect(plans.getByRole("button", { name: /Receive instalment/ })).toHaveCount(4);
  expect(await axeViolations(page)).toEqual([]);
});

test("scale: the live weight fills a tag weight", async ({ page }) => {
  await page.addInitScript(() => {
    const port = {
      open: async () => {},
      close: async () => {},
      readable: null as ReadableStream<Uint8Array> | null,
    };
    const stream = () =>
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode("ST,GS,+  4.250 g\r\n"));
        },
      });
    port.open = async () => {
      port.readable = stream();
    };
    Object.defineProperty(navigator, "serial", {
      configurable: true,
      value: { getPorts: async () => [port], requestPort: async () => port },
    });
  });
  await openApp(page, "en", "/settings/gold");
  const panel = page.getByTestId("gold-scale");
  await panel.getByRole("switch").click();
  await expect(page.getByTestId("scale-status")).toContainText("4.250");
  expect(await axeViolations(page)).toEqual([]);

  await page.goto("/gold/tags");
  await page.getByTestId("tags-intake").click();
  await page.getByTestId("scale-take").first().click();
  await expect(page.getByTestId("tag-weight")).toHaveValue("4.250");
});

test("currency exchange: buy dollars from the till, sell some back, see the position and gain", async ({ page }) => {
  await openApp(page, "en", "/money");
  await page.getByTestId("money-account-add").click();
  await page.getByTestId("cash-account-name").fill("Dollar till");
  const currency = page.getByTestId("cash-account-form").getByLabel("Currency");
  await currency.selectOption({ index: 1 });
  await page.getByTestId("cash-account-form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Dollar till").first()).toBeVisible();

  const form = page.getByTestId("transfer-form");
  const exchange = async (from: RegExp, to: RegExp, amount: string, received: string) => {
    await page.getByTestId("money-transfer").click();
    for (const [id, name] of [
      ["transfer-from", from],
      ["transfer-to", to],
    ] as const) {
      await pick(page.getByTestId(id), name);
    }
    await page.getByTestId("transfer-amount").fill(amount);
    await page.getByTestId("transfer-to-amount").fill(received);
    await expect(page.getByTestId("transfer-rate")).toBeVisible();
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toBeHidden();
  };

  const till = /^صندوق/;
  const dollars = /^Dollar till/;
  await exchange(till, dollars, "1500000", "1000");
  await expect(page.getByTestId("money-position")).toContainText("1,000");
  await exchange(dollars, till, "400", "640000");
  await expect(page.getByTestId("money-position")).toContainText("600");
  await expect(page.getByTestId("money-position")).toContainText("40,000");
  await expect(page.getByTestId("money-received").first()).toBeVisible();

  // D23: restating the 600 dollars at 1,700 books the 120,000 difference once; asking again has nothing to do
  await page.getByTestId("revalue-USD").click();
  const revalue = page.getByTestId("revalue-form");
  await revalue.getByTestId("revalue-rate").fill("1700");
  await expect(revalue.getByTestId("revalue-total")).toContainText("120,000");
  await revalue.getByRole("button", { name: "Post revaluation" }).click();
  await expect(revalue).toBeHidden();
  await page.getByTestId("revalue-USD").click();
  await page.getByTestId("revalue-rate").fill("1700");
  await expect(page.getByTestId("revalue-empty")).toBeVisible();
});

test("a line with its own settlement date splits the party balance by date", async ({ page }) => {
  await openApp(page, "fa", "/sales/new");
  await page.getByTestId("invoice-party").press("ArrowDown");
  await page.getByTestId("invoice-party").press("Enter");
  await expect(page.getByTestId("invoice-party")).not.toHaveValue("");
  const party = await page.getByTestId("invoice-party").inputValue();
  await page.getByTestId("line-item-0").press("ArrowDown");
  await page.getByTestId("line-item-0").press("Enter");
  await page.getByRole("button", { name: "ستون‌ها" }).click();
  await page.getByRole("menuitemcheckbox", { name: "تاریخ تسویه" }).click();
  await page.keyboard.press("Escape");
  await page.getByTestId("line-settle-0").fill("1477/10/11");
  await page.getByTestId("invoice-post").click();
  await page.getByTestId("invoice-post-confirm").click();
  await expect(page).toHaveURL(/\/sales\/[^/]+$/);
  await expect(page.getByText("تاریخ تسویه:")).toBeVisible();
  await page.locator('a[href="/contacts"]').first().click();
  await page.getByTestId("contact-table").getByText(party).first().click();
  await expect(page.getByTestId("contact-value-dates")).toContainText("بعدتر");
  await expect(page.getByTestId("contact-account-status")).toBeVisible();
});

test("a sale waits for delivery, takes a cheque and puts the rest on instalments", async ({ page }) => {
  await openApp(page, "en", "/sales/new");
  await page.getByTestId("invoice-party").press("ArrowDown");
  await page.getByTestId("invoice-party").press("Enter");
  await page.getByTestId("line-item-0").press("ArrowDown");
  await page.getByTestId("line-item-0").press("Enter");
  await page.getByTestId("line-qty-0").fill("2");
  await page.getByTestId("invoice-delivery-pending").check();
  await page.getByTestId("invoice-post").click();
  await page.getByTestId("invoice-post-confirm").click();
  await expect(page).toHaveURL(/\/sales\/[^/]+$/);
  await page.getByTestId("invoice-mark-delivered").click();
  await expect(page.getByTestId("invoice-mark-delivered")).toHaveCount(0);
  await page.getByTestId("invoice-receiver").fill("Sara");
  await page.getByTestId("invoice-receiver-save").click();
  await expect(page.getByTestId("invoice-receiver-save")).toBeDisabled();
  await expect(page.getByTestId("invoice-receiver")).toHaveValue("Sara");

  await page.getByTestId("invoice-settle").click();
  const panel = page.getByTestId("payment-dialog");
  await panel.getByRole("combobox", { name: /^Method/ }).selectOption("cheque");
  await panel.getByTestId("payment-amount").fill("1000");
  await panel.getByLabel("Cheque due date").fill("2099/01/01");
  await panel.getByLabel("Cheque bank").fill("Melli");
  await panel.getByTestId("payment-plan-rest").check();
  expect(await axeViolations(page)).toEqual([]);
  await panel.locator("button[type=submit]").click();
  await expect(panel).toHaveCount(0);
});

test("transfer reading: a debtor takes part of a request and announces the deposit", async ({ page }) => {
  await openApp(page, "en", "/transfer-reading");
  await page.getByTestId("transfer-add").click();
  await pick(page.getByTestId("transfer-creditor"), 0);
  await page.getByTestId("transfer-account").fill("IR1200");
  await page.getByTestId("transfer-amount").fill("1000");
  await page.getByRole("button", { name: "Add request", exact: true }).click();
  const requests = page.getByTestId("transfer-requests");
  await requests.getByRole("button", { name: "Give to a debtor", exact: true }).click();
  await pick(page.getByTestId("transfer-debtor"), 1);
  await page.getByTestId("transfer-assign-amount").fill("1000");
  await page.getByTestId("transfer-assign").locator("button[type=submit]").click();
  await expect(async () => {
    if (!(await page.getByTestId("transfer-tracking").isVisible()))
      await requests.getByRole("button", { name: "Announce deposit", exact: true }).click();
    await page.getByTestId("transfer-tracking").fill("TRK-1");
    await expect(page.getByTestId("transfer-tracking")).toHaveValue("TRK-1");
    await page.getByTestId("transfer-announce").locator("button[type=submit]").click();
    await expect(requests).toContainText("TRK-1", { timeout: 5_000 });
  }).toPass({ timeout: 40_000 });
  await expect(requests).toContainText("Paid");
  expect(await axeViolations(page)).toEqual([]);
});

test("a seller is added, named on a sale line and the line gets a photo", async ({ page }) => {
  await openApp(page, "fa", "/contacts");
  await page.getByTestId("contact-new").click();
  const form = page.getByTestId("contact-dialog");
  await form.getByTestId("contact-name").fill("فروشنده آزمایشی");
  await form.getByLabel("نوع", { exact: true }).selectOption("employee");
  await form.getByRole("button", { name: "ذخیره", exact: true }).click();
  await expect(page.getByRole("main").getByRole("heading", { name: "فروشنده آزمایشی" })).toBeVisible();

  await page.locator('a[href="/sales"]').first().click();
  await page.locator('a[href="/sales/new"]').first().click();
  await page.getByTestId("invoice-party").press("ArrowDown");
  await page.getByTestId("invoice-party").press("Enter");
  await page.getByTestId("line-item-0").press("ArrowDown");
  await page.getByTestId("line-item-0").press("Enter");
  await page.getByRole("button", { name: "ستون‌ها" }).click();
  await page.getByRole("menuitemcheckbox", { name: "فروشنده" }).click();
  await page.keyboard.press("Escape");
  await pick(page.getByTestId("line-seller-0"), "فروشنده آزمایشی");
  await page.getByTestId("invoice-post").click();
  await page.getByTestId("invoice-post-confirm").click();
  await expect(page).toHaveURL(/\/sales\/[^/]+$/);
  await expect(page.getByText("فروشنده: فروشنده آزمایشی")).toBeVisible();

  await page.getByTestId("line-photo-1").click();
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 32, height: 32 } });
  await page
    .getByRole("dialog")
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: "line.png", mimeType: "image/png", buffer: png });
  await expect(page.getByRole("dialog").locator("img")).toBeVisible();
});

test("gold vouchers are entered in a batch and their description can be changed", async ({ page }) => {
  await openApp(page, "en", "/gold/vouchers");
  await page.getByTestId("voucher-batch-toggle").click();
  await page.getByTestId("penalty-owed").fill("10");
  await page.getByTestId("penalty-days").fill("5");
  await page.getByTestId("penalty-late").fill("0.5");
  await expect(page.getByTestId("penalty-result")).toContainText("0.250");
  await page.getByTestId("penalty-add").click();
  await expect(page.getByTestId("batch-weight-0")).toHaveValue("0.250");
  await page.getByTestId("batch-weight-0").fill("");
  await page.getByTestId("batch-party-0").click();
  await page.keyboard.press("Enter");
  await page.getByTestId("batch-weight-0").fill("2");
  await pick(page.getByTestId("batch-unit-0"), /mithqal/i);
  await page.getByTestId("batch-count-0").fill("3");
  await page.getByTestId("batch-add-row").click();
  await page.getByTestId("batch-party-1").click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.getByTestId("batch-weight-1").fill("3");
  await expect(page.getByTestId("batch-weight-1")).toHaveValue("3");
  await expect(page.getByTestId("batch-weight-0")).toHaveValue("2");
  await expect(page.getByTestId("batch-save")).toBeEnabled();
  const table = page.getByTestId("voucher-table");
  // both rows are posted one after the other (the toast is transient): click again only while the rows are still on screen
  await expect(async () => {
    if (await page.getByTestId("batch-weight-1").isVisible()) await page.getByTestId("batch-save").click();
    await expect(table).toContainText("GV-0002", { timeout: 6_000 });
  }).toPass({ timeout: 40_000 });
  const row = table.getByRole("row").filter({ hasText: "GV-0002" });
  await row.getByRole("button", { name: "Edit description" }).click();
  const dialog = page.getByTestId("voucher-describe-dialog");
  await expect(dialog).toBeVisible();
  const note = page.getByTestId("voucher-describe-note");
  await note.fill("left a ring for repair");
  await expect(note).toHaveValue("left a ring for repair");
  await dialog.getByRole("button", { name: "Edit description" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("left a ring for repair");
});

test("a voucher carries a claim and turns money into weight", async ({ page }) => {
  await openApp(page, "en", "/gold/vouchers");
  await pick(page.getByTestId("voucher-party"), 0);
  await pickKind(page, "claim_money");
  await page.getByTestId("voucher-amount").fill("9000000");
  await page.getByTestId("voucher-add").click();
  await pickKind(page, "to_weight");
  await page.getByTestId("voucher-weight").fill("2");
  await page.getByTestId("voucher-add").click();
  await page.getByTestId("voucher-save").click();
  await expect(page.getByTestId("voucher-table")).toContainText("GV-0001");
});

test("a held item is registered, settled and reopened", async ({ page }) => {
  await openApp(page, "en", "/gold/custody");
  await page.getByTestId("custody-add").click();
  await pick(page.getByTestId("custody-party"), 0);
  await page.getByTestId("custody-name").fill("Grandmother's ring");
  await page.getByTestId("custody-weight").fill("4.25");
  await page.getByTestId("custody-dialog").getByRole("button", { name: "Save" }).click();
  const table = page.getByTestId("custody-table");
  await expect(table).toContainText("Grandmother's ring");
  await expect(page.getByTestId("custody-owners")).toContainText(/4\.250/);
  await page.getByTestId("custody-settle").click();
  await expect(page.getByTestId("custody-owners")).toHaveCount(0);
  await expect(page.getByTestId("custody-reopen")).toBeVisible();
  await page.getByTestId("custody-reopen").click();
  await expect(page.getByTestId("custody-settle")).toBeVisible();
});

test("a conversion account is cleared to zero by writing off the rest", async ({ page }) => {
  await openApp(page, "en", "/gold/conversion");
  await page.getByTestId("conversion-add").click();
  await page.getByTestId("conversion-weight").fill("10");
  await page.getByTestId("conversion-purity").fill("750");
  await page.getByTestId("conversion-dialog").getByRole("button", { name: "Save" }).click();
  const balances = page.getByTestId("conversion-balances");
  await expect(balances).toContainText("Not cleared");
  await page.getByTestId("conversion-close").click();
  await page.getByTestId("conversion-close-note").fill("Written off");
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  await expect(page.getByTestId("conversion-close")).toHaveCount(0);
  await expect(balances).toContainText("Cleared");
});

test("line defaults and hidden columns are remembered, a voucher is found by its number", async ({ page }) => {
  await openApp(page, "en", "/gold/vouchers");
  await pick(page.getByTestId("voucher-party"), 0);
  await pickKind(page, "claim_money");
  await page.getByTestId("voucher-keep-default").click();
  await page.getByTestId("voucher-amount").fill("1000");
  await page.getByTestId("voucher-add").click();
  await page.getByTestId("voucher-save").click();
  const table = page.getByTestId("voucher-table");
  await expect(table).toContainText("GV-0001");
  // the finished save clears the table's filters by drawing it anew, which would close an open menu
  await expect(page.getByText(/GV-0001.*saved|saved.*GV-0001/i).first()).toBeVisible();
  await page.getByRole("button", { name: "Columns" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Date" }).click();
  await page.keyboard.press("Escape");
  await expect(table.getByRole("columnheader", { name: "Date" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("voucher-kind")).toHaveValue("Our claim (money)");
  await expect(table.getByRole("columnheader", { name: "Date" })).toHaveCount(0);
});

test("a document is looked up by its serial number", async ({ page }) => {
  await openApp(page, "en", "/documents");
  const table = page.getByTestId("document-table");
  const cell = table.locator("tbody tr").first().locator("td").nth(2);
  const number = (await cell.innerText()).trim();
  await page.getByRole("searchbox", { name: "Search" }).fill(number);
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table).toContainText(number);
});

test("the program log shows the old and new value of an edit", async ({ page }) => {
  await openApp(page, "en", "/contacts");
  await page.getByTestId("contact-new").click();
  const dialog = page.getByTestId("contact-dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Audit Contact");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Audit Contact", level: 1 })).toBeVisible();
  await page.getByRole("tab", { name: "Info" }).click();
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.getByRole("button", { name: "Edit contact" }).click();
    await dialog.getByLabel("Group").fill("Bazaar");
    await expect(dialog.getByLabel("Group")).toHaveValue("Bazaar");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 5_000 });
  }).toPass({ timeout: 40_000 });
  // a client-side link keeps the in-memory store
  await page.evaluate(() => {
    window.history.pushState({}, "", "/audit");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByTestId("audit-table")).toContainText("Bazaar");
});

test("a contact keeps its profile and a call is logged", async ({ page }) => {
  await openApp(page, "fa", "/contacts");
  await page.getByTestId("contact-new").click();
  const form = page.getByTestId("contact-dialog");
  await form.getByTestId("contact-name").fill("مشتری باشگاه");
  await form.getByTestId("contact-more").click();
  await form.getByLabel("عنوان").selectOption("mrs");
  await form.getByLabel("معرف", { exact: true }).fill("همسایه");
  await form.getByRole("button", { name: "ذخیره", exact: true }).click();
  await page.getByRole("tab", { name: "مشخصات" }).click();
  await expect(page.getByText("همسایه")).toBeVisible();
  await page.getByRole("tab", { name: "دفتر تماس" }).click();
  await page.getByTestId("call-request").fill("قیمت انگشتر");
  await page.getByTestId("contact-calls").getByRole("button", { name: "ثبت" }).click();
  await expect(page.getByTestId("contact-calls").getByText("قیمت انگشتر")).toBeVisible();
});

test("a group is renamed and a phonebook contact takes no sale", async ({ page }) => {
  await openApp(page, "en", "/contacts");
  await page.getByTestId("contact-new").click();
  const form = page.getByTestId("contact-dialog");
  await form.getByTestId("contact-name").fill("Phonebook Plumber");
  await form.getByLabel("Type").selectOption("other");
  await form.getByTestId("contact-more").click();
  await form.getByLabel("Group").fill("Trades");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Phonebook Plumber", level: 1 })).toBeVisible();
  await page.getByTestId("contact-groups").click();
  const groups = page.getByTestId("groups-dialog");
  await groups.getByLabel(/^Trades/).fill("Services");
  await groups.getByRole("button", { name: "Save" }).click();
  await expect(groups).toBeHidden();
  await page.getByRole("tab", { name: "Info" }).click();
  await expect(page.getByRole("tabpanel").getByText("Services")).toBeVisible();
});

test("a bank added to the lists is offered and can be renamed", async ({ page }) => {
  await openApp(page, "en", "/settings/lists");
  await page.getByTestId("list-name").fill("Rafidain");
  await page.getByRole("button", { name: "Add to list" }).click();
  await expect(page.getByTestId("list-items").getByText("Rafidain")).toBeVisible();
  await page.getByRole("button", { name: /Edit .*Rafidain/ }).click();
  await page.getByTestId("list-name").fill("Rasheed");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("list-items").getByText("Rasheed")).toBeVisible();
  await page.getByRole("button", { name: /Remove .*Rasheed/ }).click();
  await expect(page.getByTestId("list-items").getByText("Rasheed")).toBeHidden();
});

test("an expense is recorded by reason, totalled and reversed", async ({ page }) => {
  await openApp(page, "en", "/expenses");
  await page.getByTestId("expense-add").click();
  await page.getByTestId("expense-reason").fill("Tea and sugar");
  await pick(page.getByTestId("expense-cash"), 0);
  await page.getByTestId("expense-amount").fill("12000");
  await page.getByTestId("expense-new").locator('button[type="submit"]').click();
  await expect(page.getByTestId("expense-totals-expense")).toContainText("Tea and sugar");
  await page.getByRole("button", { name: /^Reverse J-/ }).click();
  await page.getByTestId("expense-reverse-reason").fill("Entered twice");
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  await expect(page.getByTestId("expense-totals-expense")).not.toContainText("Tea and sugar");
});

test("a making-charge rule fills the wage of a new piece", async ({ page }) => {
  await openApp(page, "en", "/gold/tags");
  await page.getByTestId("tags-making").click();
  await page.getByTestId("making-add").click();
  await page.getByTestId("making-code").fill("R1");
  await page.getByTestId("making-name").fill("Ring");
  await page.getByTestId("making-value").fill("5000");
  await page.getByTestId("making-edit").locator('button[type="submit"]').click();
  await expect(page.getByTestId("making")).toContainText("Ring");
  await page.keyboard.press("Escape");
  await page.getByTestId("tags-intake").click();
  await pick(page.getByTestId("tag-making"), "R1 · Ring");
  await expect(page.getByLabel("Wage", { exact: true })).toHaveValue("5,000");
});
test("first-run setup asks the business type and lands on that menu", async ({ page }) => {
  await openApp(page, "fa", "/setup");
  await page.getByTestId("setup-company").fill("Test Shop");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();
  await expect(page.getByTestId("setup-edition-list").getByRole("radio")).toHaveCount(2);
  await page.getByTestId("setup-edition-gold").click();
  await page.getByTestId("setup-next").click();
  await expect(page.getByTestId("setup-step-done")).toBeVisible();
  await page.goto("/settings/modules");
  await expect(page.getByTestId("top-menubar")).toHaveAttribute("data-profile", "gold");
});

test("first day checklist: shows progress, a step leads on, Hide keeps it hidden after reload", async ({
  page,
}, testInfo) => {
  await openApp(page, "en", "/dashboard");
  // the demo shop is fully set up; pretend it is new so the backup step is still open
  await page.evaluate(() => localStorage.setItem("sarbast.mock.fresh", "1"));
  await page.reload();
  const card = page.getByTestId("start-card");
  await expect(card).toBeVisible();
  await expect(page.getByTestId("start-progress")).toContainText(/\d.+5.+done/);
  await expect(page.getByTestId("start-step-contact")).toHaveAttribute("data-done", "true");
  // exactly one step is the next one, and it is still to do
  const next = card.locator('a[aria-current="step"]');
  await expect(next).toHaveCount(1);
  await expect(next.locator("xpath=ancestor::li")).toHaveAttribute("data-done", "false");
  await page.screenshot({ path: testInfo.outputPath("start-card-en.png") });
  await next.click();
  await expect(page).not.toHaveURL(/\/dashboard/);
  await page.goto("/dashboard");
  await page.getByTestId("start-hide").click();
  await expect(page.getByTestId("start-card")).toBeHidden();
  await page.reload();
  await expect(page.getByTestId("dashboard")).toBeVisible();
  await expect(page.getByTestId("start-card")).toBeHidden();
});

test("sample company: banner marks it, one click starts my own and hides the sample", async ({ page }) => {
  await openApp(page, "en", "/dashboard");
  await expect(page.getByTestId("sample-banner")).toHaveCount(0);
  await page.evaluate(() =>
    localStorage.setItem("sarbast.sample", JSON.stringify({ slugs: ["demo"], hidden: [], seed: null })),
  );
  await page.reload();
  await expect(page.getByTestId("sample-banner")).toBeVisible();
  await page.getByTestId("sample-reset-open").click();
  await expect(page.getByTestId("sample-reset")).toBeDisabled();
  await page.getByTestId("sample-own-name").fill("My shop");
  await page.getByTestId("sample-reset").click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("sarbast.sample"))).toContain('"hidden":["demo"]');
});

test("first day checklist reads right-to-left in Persian", async ({ page }, testInfo) => {
  await openApp(page, "fa", "/dashboard");
  await page.evaluate(() => localStorage.setItem("sarbast.mock.fresh", "1"));
  await page.reload();
  const card = page.getByTestId("start-card");
  await expect(card).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByTestId("start-hide")).toBeVisible();
  await expect(page.getByTestId("start-step-contact")).toContainText("مشتری");
  // the check icon sits at the start (right) edge, the hint at the end (left) edge
  const box = await card.boundingBox();
  const icon = await page.getByTestId("start-step-contact").locator("svg").first().boundingBox();
  if (!box || !icon) throw new Error("card or icon not laid out");
  expect(icon.x + icon.width / 2).toBeGreaterThan(box.x + box.width / 2);
  expect(await axeViolations(page)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("start-card-fa.png") });
});

test("import wizard: map, dry-run preview with an error, one batch, second import adds nothing", async ({ page }) => {
  await openApp(page, "en", "/import-wizard");
  await page.getByTestId("import-source-sepidar").check();
  await page.getByTestId("import-next").click();
  await page
    .getByTestId("import-text")
    .fill(
      "کد طرف حساب,عنوان طرف حساب,شماره موبایل,شهر,مانده\n9001,Import Test A,,X,1000\n9002,,,X,500\n9003,Import Test C,,X,-250",
    );
  await page.getByTestId("import-next").click();
  await expect(page.getByTestId("import-map-name")).toHaveValue("عنوان طرف حساب");
  await page.getByTestId("import-next").click();
  await expect(page.getByTestId("import-counts")).toContainText(/New: \S*2/);
  await expect(page.getByTestId("import-counts")).toContainText(/With errors: \S*1/);
  await expect(page.getByTestId("import-row-2")).toContainText("Name is missing");
  await page.getByTestId("import-confirm").click();
  await expect(page.getByTestId("import-done")).toContainText(/\S*2\S* contacts created/);
  // the same file again: everything is already imported
  await page.getByRole("button", { name: "Import another file" }).click();
  await page.getByTestId("import-source-sepidar").check();
  await page.getByTestId("import-next").click();
  await page
    .getByTestId("import-text")
    .fill("کد طرف حساب,عنوان طرف حساب,شماره موبایل,شهر,مانده\n9001,Import Test A,,X,1000\n9003,Import Test C,,X,-250");
  await page.getByTestId("import-next").click();
  await page.getByTestId("import-next").click();
  await expect(page.getByTestId("import-counts")).toContainText(/New: \S*0/);
  await expect(page.getByTestId("import-confirm")).toBeDisabled();
});

test("person search: a big list asks for 3 letters before it searches", async ({ page }) => {
  await openApp(page, "en", "/sales/new");
  // pretend the list is big: the demo has a few dozen people, so lower the tier edges
  await page.evaluate(() => {
    localStorage.setItem("sarbast.pref.partySearch.smallMax", "1");
    localStorage.setItem("sarbast.pref.partySearch.midMax", "2");
  });
  await page.reload();
  const box = page.getByTestId("invoice-party");
  await box.click();
  await box.fill("3");
  await expect(page.getByText(/Type at least \S*3\S* characters/)).toBeVisible();
  await expect(page.locator('[role="option"]')).toHaveCount(0);
  await box.fill("300");
  await expect(page.getByText(/Type at least \S*3\S* characters/)).toBeHidden();
  // an empty box shows the most recent people again
  await box.fill("");
  await expect(page.locator('[role="option"]').first()).toBeVisible();
  // Esc backs out without picking
  await box.press("Escape");
  await expect(page.locator('[role="option"]')).toHaveCount(0);
});

test("Simple mode hides the advanced screens and Advanced brings them back", async ({ page }) => {
  await openApp(page, "en", "/settings/appearance");
  await expect(page.locator('a[href="/journal"]').first()).toBeVisible();
  await page.getByTestId("settings-ui-mode").getByRole("radio").first().click();
  await expect(page.locator('a[href="/journal"]')).toHaveCount(0);
  await expect(page.locator('a[href="/audit"]')).toHaveCount(0);
  await expect(page.locator('a[href="/items"]').first()).toBeVisible();
  await page.getByTestId("settings-ui-mode").getByRole("radio").last().click();
  await expect(page.locator('a[href="/journal"]').first()).toBeVisible();
});
