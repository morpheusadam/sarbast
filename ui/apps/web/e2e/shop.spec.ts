import { expect, type Page, test } from "@playwright/test";
import { follow, openApp } from "./helpers";

/** A shopkeeper's day in the Sales & Inventory edition, in Persian. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("a new shop is told where its documents will be listed; an empty year is not an empty shop", async ({ page }) => {
  await open(page, "/sales");
  // the sample shop left empty, as on its first day
  await page.evaluate(() => {
    localStorage.removeItem("sarbast.mock.demo");
    localStorage.setItem("sarbast.mock.fresh", "1");
  });
  await page.reload();
  await expect(page.getByTestId("invoice-empty")).toContainText("اولین فروش را ثبت کنید");
  await page.locator('a[href="/purchases"]').first().click();
  await expect(page.getByTestId("invoice-empty")).toContainText("اولین خرید را ثبت کنید");

  // a sale of an earlier year only: this year's list is empty, but the shop has sold before
  await page.locator('a[href="/items"]').first().click();
  await page.getByTestId("item-new").first().click();
  const panel = page.getByTestId("item-dialog");
  await panel.getByLabel("نام", { exact: false }).first().fill("چای لاهیجان");
  await panel.getByLabel("قیمت فروش").fill("120000");
  await panel.getByLabel("موجودی فعلی").fill("10");
  await panel.getByRole("button", { name: "ذخیره" }).click();
  await expect(panel).toHaveCount(0);
  await page.locator('a[href="/sales"]').first().click();
  await page.locator('a[href="/sales/new"]').first().click();
  await page.getByTestId("goods-search").fill("چای");
  await page.keyboard.press("Enter");
  const date = page.getByRole("textbox", { name: "تاریخ", exact: false }).first();
  await date.fill("1401/03/10");
  await date.press("Tab");
  await page.getByTestId("settle-full").click();
  await page.getByTestId("invoice-post").click();
  await page.getByTestId("year-ask-yes").click();
  await expect(page.getByTestId("invoice-edit")).toBeVisible();
  await page.locator('a[href="/sales"]').first().click();
  await expect(page.getByTestId("invoice-empty")).toContainText("بازهٔ دیگری");
});

test("a new item gets its stock, moves to the back store and is corrected", async ({ page }) => {
  await open(page, "/items");
  // the shop list, not the books list shown until the edition is known
  await expect(page.getByTestId("item-table")).toBeVisible();
  await page.getByTestId("item-new").first().click();
  const panel = page.getByTestId("item-dialog");
  await panel.getByLabel("نام", { exact: false }).first().fill("چای لاهیجان");
  await panel.getByLabel("قیمت فروش").fill("120000");
  await panel.getByLabel("قیمت خرید").fill("90000");
  await panel.getByLabel("موجودی فعلی").fill("10");
  await panel.getByRole("button", { name: "ذخیره" }).click();
  await expect(panel).toHaveCount(0);

  await follow(page, "/stock/transfers");
  await page.getByTestId("transfer-new").click();
  const move = page.getByTestId("transfer-dialog");
  await move.getByRole("combobox", { name: "کالا" }).click();
  await page.locator('[role="option"]').filter({ hasText: "چای لاهیجان" }).click();
  await expect(move.getByText(/موجودی فعلی: .*۱۰/)).toBeVisible();
  await move.getByLabel("تعداد").fill("1");
  await move.getByRole("button", { name: "ثبت انتقال" }).click();
  await expect(move).toHaveCount(0);
  await expect(page.getByText("انجام شد").first()).toBeVisible();

  // Undoing asks why: the server refuses an undo without a reason.
  await page.locator("tbody tr").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "برگرداندن انتقال" }).click();
  await page.getByTestId("transfer-undo-reason").fill("اشتباه ثبت شد");
  await page.getByTestId("transfer-undo").getByRole("button", { name: "برگرداندن انتقال" }).click();
  await expect(page.locator("tbody").getByText("برگشت‌خورده")).toBeVisible();
});

test("correcting stock asks in plain words and refuses more than there is", async ({ page }) => {
  await open(page, "/items");
  await page.locator("tbody tr").first().locator("td").nth(1).click();
  await page.getByTestId("item-adjust").click();
  const dialog = page.getByTestId("adjust-dialog");
  await dialog.getByLabel("چه تعداد").fill("999999");
  await expect(dialog.getByText("این مقدار در این انبار نیست.")).toBeVisible();
  await dialog.getByLabel("چه تعداد").fill("1");
  await dialog.getByRole("button", { name: "ثبت", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByTestId("item-moves").locator("tbody tr").filter({ hasText: "SC-" }).filter({ hasText: "خروج" }).first(),
  ).toBeVisible();
});

test("a sale is recorded, paid, corrected and cancelled without an accounting word", async ({ page }) => {
  await open(page, "/sales/new");
  await page.getByTestId("goods-search").fill("انگشتر");
  await page.keyboard.press("Enter");
  await page.getByTestId("line-0-qty").fill("2");
  await expect(page.getByTestId("invoice-summary")).toContainText("۲۴۰");
  await page.getByTestId("invoice-discount").fill("10%");
  await expect(page.getByTestId("invoice-summary")).toContainText("۲۱۶");
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("تسویه‌شده").first()).toBeVisible();

  await page.getByTestId("invoice-edit").click();
  await page.getByTestId("line-0-qty").fill("3");
  await page.getByTestId("settle-full").click();
  await page.getByTestId("invoice-post").click();
  await expect(page.getByText("ویرایش‌شده").first()).toBeVisible();

  await page.getByTestId("invoice-void").click();
  const dialog = page.getByTestId("invoice-void-dialog");
  await dialog.getByRole("textbox").fill("اشتباه بود");
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("باطل").first()).toBeVisible();
});

test("a part-paid sale asks who owes the rest and shows up among the unpaid", async ({ page }) => {
  await open(page, "/sales/new");
  await page.getByTestId("goods-search").fill("انگشتر");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("settle-part")).toBeDisabled();
  await page.getByTestId("invoice-party").fill("کاوه");
  await page.locator('[role="option"]').first().click();
  await page.getByTestId("settle-part").click();
  await page.getByTestId("tender-0-amount").fill("50000");
  await page.getByTestId("invoice-post").click();
  await expect(page.getByText("بخشی پرداخت‌شده").first()).toBeVisible();
  await page.locator('a[href="/sales"]').first().click();
  await page.getByTestId("view-open").click();
  await expect(page.getByTestId("invoice-table").getByText("بخشی پرداخت‌شده").first()).toBeVisible();
});

const zhmeryarFile = { name: "backup.sql", mimeType: "application/sql", buffer: Buffer.from("-- demo") };

test("a shop from Zhmeryar is taken over at first setup", async ({ page }) => {
  await openApp(page, "fa", "/setup");
  await page.getByTestId("setup-company").fill("Test Shop");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-edition-inventory").click();
  await page.getByTestId("setup-zhmeryar").click();
  await page.getByTestId("import-file").setInputFiles(zhmeryarFile);
  await expect(page.getByTestId("import-preview")).toContainText("فروشگاه نمونه");
  await page.getByTestId("import-start").click();
  await expect(page.getByTestId("import-done")).toContainText("همهٔ مانده‌ها با ژمیریار یکی است");
  await page.getByTestId("import-open").click();
  await expect(page.locator('a[href="/warehouses"]').first()).toBeVisible();
});

test("a finished transfer says what to do next, and a reload finds it again", async ({ page }) => {
  await open(page, "/import/zhmeryar");
  await page.getByTestId("import-file").setInputFiles(zhmeryarFile);
  await page.getByTestId("import-start").click();
  await expect(page.getByTestId("import-working")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("import-next")).toContainText("کاربر نمونهٔ یک");
  await page.getByTestId("import-invite").click();
  await expect(page).toHaveURL(/\/settings\/users/);

  // the people of the old shop wait there: one press each, after an address for whoever has none
  const staff = page.getByTestId("import-staff");
  await expect(staff).toContainText("کاربر نمونهٔ دو");
  const second = page.getByTestId("import-staff-1");
  await expect(second.getByRole("status")).toHaveCount(0);
  await second.getByRole("textbox").first().fill("staff2@example.test");
  await second.getByRole("button").last().click();
  await expect(second.getByRole("status").locator("input")).toHaveValue(/^demo-invite-/);
});

test("a transfer the server forgot does not spin for ever", async ({ page }) => {
  await open(page, "/import/zhmeryar");
  await page.evaluate(() =>
    sessionStorage.setItem("sarbast.import.run", JSON.stringify({ token: "lost", shop_id: "1", rate: "" })),
  );
  await page.reload();
  await expect(page.getByTestId("import-lost")).toBeVisible();
  await page.getByTestId("import-retry").click();
  await expect(page.getByTestId("import-choose")).toBeVisible();
});

test("an existing shop finds the Zhmeryar import in Settings", async ({ page }) => {
  await open(page, "/settings/backup");
  await page.getByTestId("import-link").click();
  await expect(page.getByTestId("import-choose")).toBeVisible();
});

test("the gold edition has no Zhmeryar import in Settings", async ({ page }) => {
  await openApp(page, "fa", "/settings/backup", "light", "gold");
  await expect(page.getByText("پشتیبان").first()).toBeVisible();
  await expect(page.getByTestId("import-link")).toHaveCount(0);
});

test("after a reload the shop's own words are there at once", async ({ page }) => {
  await open(page, "/stock/count");
  await expect(page.getByText("موجودی با کم یا زیادِ آن")).toBeVisible();
  // the header is drawn before the edition is known, and has to catch up
  await open(page, "/opening");
  await expect(page.getByTestId("shop-opening")).toBeVisible();
  await expect(page.getByText("سند افتتاحیه", { exact: true })).toHaveCount(0);
});

test("the owner takes money out, and takes a wrong entry back", async ({ page }) => {
  await open(page, "/money");
  await page.getByTestId("money-owner").click();
  const dialog = page.getByTestId("owner-money");
  await dialog.getByTestId("shop-opening-amount").fill("5000");
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await page.getByTestId("money-owner").click();
  const entry = dialog.getByTestId("money-entry").filter({ hasText: "برداشت صاحب مغازه" });
  await entry.getByTestId("money-entry-undo").click();
  await entry.getByTestId("money-entry-undo").click();
  await expect(entry).toContainText("برگشته");
});

test("a passer-by's cheque sale is returned from the drawer the user picks", async ({ page }) => {
  await open(page, "/sales/new");
  await page.getByTestId("goods-search").fill("انگشتر");
  await page.keyboard.press("Enter");
  await page.getByTestId("tender-0-cheque").click();
  await page.getByTestId("tender-0-reference").fill("100200");
  await page.getByTestId("invoice-post").click();
  await page.getByTestId("invoice-return").click();
  await expect(page.getByTestId("return-refund-from")).toBeVisible();
  await page.getByTestId("return-confirm").click();
  await expect(page).toHaveURL(/sale_return/);
});
