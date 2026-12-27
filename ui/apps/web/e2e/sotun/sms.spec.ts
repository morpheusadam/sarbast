import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";

/** A balance message to a contact: queued, sent; and the contact's RFID card. */
test.use({ storageState: STORAGE_STATE });

test("a message is queued and marked sent, and a card finds the contact", async ({ page }) => {
  const name = `E2E Sms ${Date.now()}`;
  const card = `CARD${Date.now()}`;
  await page.goto("/contacts");
  await page.getByTestId("contact-new").click();
  const dialog = page.getByTestId("contact-dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Phone", { exact: true }).fill("+964 750 111 2222");
  await dialog.getByRole("button", { name: /^Save(?! and)/ }).click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/);

  await page.getByRole("button", { name: "Message", exact: true }).click();
  const sms = page.getByTestId("sms-dialog");
  await expect(sms.getByLabel("Message text")).toHaveValue(new RegExp(name));
  await sms.getByRole("button", { name: "Add to queue" }).click();
  await expect(sms).toBeHidden();

  await page.getByRole("tab", { name: "Info" }).click();
  await page.getByTestId("contact-card").fill(card.toLowerCase());
  await page.getByTestId("contact-card").press("Enter");
  await expect(page.getByTestId("contact-card")).toHaveValue(card);

  await page.goto("/messages");
  const row = page.getByTestId("sms-queue").getByTestId("sms-row").filter({ hasText: name });
  await expect(row.getByRole("link", { name: "Open in the phone's messages" })).toHaveAttribute(
    "href",
    /^sms:\+9647501112222\?body=/,
  );
  await row.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByTestId("sms-sent").getByTestId("sms-row").filter({ hasText: name })).toBeVisible();
});
