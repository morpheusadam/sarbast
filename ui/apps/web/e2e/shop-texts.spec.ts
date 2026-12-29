import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** The shop's own SMS panel: its lists, pattern names, tests, and the answer to a sign-up. */
const panelReady = async (page: Page) => {
  await openApp(page, "fa", "/settings/sms", "light", "inventory");
  const panel = page.getByTestId("sms-panel");
  await panel.getByLabel("شرکت پیامک").selectOption("ippanel");
  await page.getByTestId("sms-key").fill("made-up-key");
  await page.getByTestId("sms-sender").fill("+983000505");
  await page.getByTestId("sms-enabled").click();
  await page.getByTestId("sms-save").click();
};

test("the line, the phonebook and the pattern are picked from the panel, then tried", async ({ page }) => {
  await panelReady(page);
  await page.getByTestId("sms-fetch").click();
  // the field turns into a list once the panel has answered
  await page.locator('select[data-testid="sms-sender"]').selectOption("+985000125");
  await page.getByTestId("sms-phonebook").selectOption("17");
  await page.getByTestId("sms-save").click();

  const otp = page.getByTestId("sms-event-otp");
  await otp.getByRole("button", { name: "تغییر متن" }).click();
  await otp.getByTestId("sms-pattern").selectOption("welcome-1");
  // nothing is saved while a name of the pattern has no value
  await expect(otp.getByRole("button", { name: "ذخیره", exact: true })).toBeDisabled();
  await expect(otp.getByTestId("sms-slot-missing")).toBeVisible();
  await otp.getByTestId("sms-slot-otp").selectOption("code");
  await otp.getByTestId("sms-slot-customer").selectOption("name");
  await otp.getByTestId("sms-event-phone").fill("09350000001");
  await otp.getByTestId("sms-event-test").click();
  await expect(otp.getByTestId("sms-test-result")).toBeVisible();
});

test("accepting a sign-up says a text message will be sent", async ({ page }) => {
  await panelReady(page);
  await page.getByTestId("sms-event-approved").getByRole("switch").click();
  await page.locator('a[href="/money"]').first().click();
  await page.getByTestId("portal-waiting").click();
  await page.getByTestId("portal-signup-accept").click();
  await page.getByTestId("portal-signup-dialog").getByRole("button", { name: "تأیید" }).click();
  await expect(page.getByText("پیامک برایش فرستاده می‌شود", { exact: false })).toBeVisible();
});
