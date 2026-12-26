import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

// the app clears storage once per session on first open, so the device pref is set afterwards and the page reloaded
async function openMoney(page: Page, voiceOn: boolean) {
  await openApp(page, "en", "/money");
  if (voiceOn) {
    await page.evaluate(() => localStorage.setItem("sarbast.pref.voice.enabled", "true"));
    await page.reload();
  }
}

// the speech engine is replaced by a stub that "hears" a synthetic sentence; no microphone, no network
const SENTENCE = "دریافت از علی رضایی دو میلیون و پانصد هزار تومان بابت فاکتور ۱۲ امروز";

async function stub(page: Page, said = SENTENCE) {
  await page.addInitScript((text) => {
    (globalThis as { __sarbastSttStub?: unknown }).__sarbastSttStub = {
      id: "fake",
      available: () => true,
      listen: async () => text,
    };
  }, said);
}

test("voice entry is off by default: no microphone button on the money screen", async ({ page }) => {
  await stub(page);
  await openMoney(page, false);
  await expect(page.getByTestId("money-voice")).toHaveCount(0);
});

test("a spoken receipt is parsed into a review form and only fills the payment form after the checks", async ({
  page,
}) => {
  await stub(page);
  await openMoney(page, true);
  await page.getByTestId("money-voice").click();
  const dialog = page.getByTestId("voice-dialog");
  await expect(dialog).toBeVisible();

  await dialog.getByTestId("voice-mic").click();
  await expect(dialog.getByTestId("voice-transcript")).toHaveValue(SENTENCE);
  await dialog.getByTestId("voice-parse").click();

  const review = dialog.getByTestId("voice-review");
  await expect(review).toBeVisible();
  await expect(review.getByTestId("voice-kind")).toHaveValue("receipt");
  await expect(review.getByTestId("voice-amount")).not.toHaveValue("");
  await expect(review.getByTestId("voice-party-query")).toHaveValue(/علی/);

  // nothing is filled until the person has looked at the amount and the date
  await expect(review.getByTestId("voice-apply")).toBeDisabled();
  await review.getByTestId("voice-amount").focus();
  await review.getByTestId("voice-date").focus();
  await expect(review.getByTestId("voice-apply")).toBeEnabled();
  await review.getByTestId("voice-apply").click();

  // the ordinary payment form opens, pre-filled; nothing is posted until the person saves it
  await expect(page.getByTestId("payment-dialog")).toBeVisible();
  await expect(page.getByTestId("payment-amount")).not.toHaveValue("");
});

// a voucher is only a prefilled draft: the accounts stay empty, so it cannot post before the person picks them
test("a spoken voucher fills the journal draft with the amount on both sides and never posts", async ({ page }) => {
  await stub(page, "سند ۵۰۰۰۰ بابت اجاره دفتر امروز");
  await openApp(page, "en", "/journal/new");
  await page.evaluate(() => localStorage.setItem("sarbast.pref.voice.enabled", "true"));
  await page.reload();
  await page.getByTestId("journal-voice").click();
  const dialog = page.getByTestId("voice-dialog");
  await dialog.getByTestId("voice-mic").click();
  await dialog.getByTestId("voice-parse").click();
  const review = dialog.getByTestId("voice-review");
  await expect(review.getByTestId("voice-kind")).toHaveValue("voucher");
  await expect(review.getByTestId("voice-apply")).toBeDisabled();
  await review.getByTestId("voice-amount").focus();
  await review.getByTestId("voice-date").focus();
  await review.getByTestId("voice-apply").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("journal-debit-0")).not.toHaveValue("");
  await expect(page.getByTestId("journal-credit-1")).not.toHaveValue("");
  // the accounts stay empty on purpose: nothing was posted
  await expect(page).toHaveURL(/journal/);
});

// push-to-talk: holding Ctrl+Space opens the dialog, listens and parses without a click
test("holding Ctrl+Space on the journal screen opens voice entry and listens", async ({ page }) => {
  await stub(page, "سند ۷۰۰۰۰ بابت برق");
  await openApp(page, "en", "/journal/new");
  await page.evaluate(() => localStorage.setItem("sarbast.pref.voice.enabled", "true"));
  await page.reload();
  await expect(page.getByTestId("journal-voice")).toBeVisible();
  await page.getByTestId("journal-debit-0").waitFor();
  await page.keyboard.down("Control");
  await page.keyboard.down("Space");
  await expect(page.getByTestId("voice-dialog")).toBeVisible();
  await expect(page.getByTestId("voice-transcript")).toHaveValue("سند ۷۰۰۰۰ بابت برق");
  await expect(page.getByTestId("voice-review")).toBeVisible();
  await page.keyboard.up("Space");
  await page.keyboard.up("Control");
});

test("the voice button is absent on the journal and invoice screens while the setting is off", async ({ page }) => {
  await stub(page);
  await openApp(page, "en", "/journal/new");
  await expect(page.getByTestId("journal-voice")).toHaveCount(0);
  await openApp(page, "en", "/sales/new");
  await expect(page.getByTestId("invoice-voice")).toHaveCount(0);
});

test("a spoken invoice line is matched to an item and added only after the person picks it", async ({ page }) => {
  await stub(page, "ردیف widget تعداد ۳ قیمت ۲۵۰۰");
  await openApp(page, "en", "/sales/new");
  await page.evaluate(() => localStorage.setItem("sarbast.pref.voice.enabled", "true"));
  await page.reload();
  // an item to find: created from a scanned code, which also fills line 0
  await page.getByTestId("scan-input").fill("6219990009991");
  await page.getByTestId("scan-input").press("Enter");
  await page.getByTestId("scan-create").click();
  const item = page.getByTestId("item-dialog");
  await item.getByLabel("Name").fill("Voice test widget");
  await item.getByLabel("Code", { exact: true }).fill("VTW-001");
  await item.getByLabel("Sale price").fill("1000");
  await item.locator("button[type=submit]").click();
  await expect(item).toBeHidden();
  await page
    .getByRole("dialog", { name: /added./ })
    .getByRole("button", { name: "Close" })
    .click();

  await page.getByTestId("invoice-voice").click();
  const dialog = page.getByTestId("voice-dialog");
  await dialog.getByTestId("voice-mic").click();
  await dialog.getByTestId("voice-parse").click();
  const review = dialog.getByTestId("voice-review");
  await expect(review.getByTestId("voice-kind")).toHaveValue("line");
  await expect(review.getByTestId("voice-qty")).toHaveValue("3");
  await expect(review.getByTestId("voice-price")).toHaveValue("2500");
  await expect(review.getByTestId("voice-apply")).toBeDisabled();
  await review.getByTestId("voice-item-candidates").getByRole("button", { name: "Voice test widget" }).click();
  await review.getByTestId("voice-qty").focus();
  await review.getByTestId("voice-apply").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("line-qty-1")).toHaveValue("3");
});

test("offline voice model row is hidden until voice is on, never downloads by itself and rejects a wrong file", async ({
  page,
}) => {
  let modelRequests = 0;
  page.on("request", (r) => {
    if (r.url().includes("vosk-model")) modelRequests += 1;
  });
  await openApp(page, "en", "/settings/sheetprefs");
  await expect(page.getByTestId("voice-model")).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("sarbast.pref.voice.enabled", "true"));
  await page.reload();
  const row = page.getByTestId("voice-model");
  await expect(row).toBeVisible();
  await expect(row.getByTestId("voice-model-download")).toBeVisible();
  await row
    .getByTestId("voice-model-input")
    .setInputFiles({
      name: "not-a-model.zip",
      mimeType: "application/zip",
      buffer: Buffer.from("PK\u0005\u0006" + "\u0000".repeat(18)),
    });
  await expect(row.getByTestId("voice-model-error")).toBeVisible();
  await expect(row.getByTestId("voice-model-installed")).toHaveCount(0);
  expect(modelRequests).toBe(0);
});
