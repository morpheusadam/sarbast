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

async function stub(page: Page) {
  await page.addInitScript(
    (text) => {
      (globalThis as { __sarbastSttStub?: unknown }).__sarbastSttStub = {
        id: "fake",
        available: () => true,
        listen: async () => text,
      };
    },
    SENTENCE,
  );
}

test("voice entry is off by default: no microphone button on the money screen", async ({ page }) => {
  await stub(page);
  await openMoney(page, false);
  await expect(page.getByTestId("money-voice")).toHaveCount(0);
});

test("a spoken receipt is parsed into a review form and only fills the payment form after the checks", async ({ page }) => {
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
