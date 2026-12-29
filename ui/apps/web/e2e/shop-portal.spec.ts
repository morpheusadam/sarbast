import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("what customers sent is answered from the customer page", async ({ page }) => {
  await open(page, "/money");
  await page.getByTestId("portal-waiting").click();

  await page.getByRole("button", { name: "عکس رسید" }).click();
  await expect(page.getByTestId("portal-slip")).toBeVisible();

  // its invoice was paid at the counter meanwhile: the money still goes on the customer's account
  await page.getByTestId("portal-claim-accept").click();
  const dialog = page.getByTestId("portal-accept-dialog");
  await dialog.getByRole("button", { name: "تأیید" }).click();
  await expect(page.getByTestId("portal-claim")).toHaveCount(1);
  await page.getByTestId("portal-apply-to").selectOption("account");
  await dialog.getByRole("button", { name: "تأیید" }).click();
  await expect(page.getByTestId("portal-claim")).toHaveCount(0);

  await page.getByTestId("portal-signup-reject").click();
  await page.getByTestId("portal-reason").fill("ناشناس");
  await page.getByTestId("portal-reject-dialog").getByRole("button", { name: "رد" }).click();
  await expect(page.getByTestId("portal-signup")).toHaveCount(0);

  await page.getByTestId("portal-status-rejected").click();
  await expect(page.getByTestId("portal-signup")).toContainText("ناشناس");
});

test("a customer's link is offered only once the shop has a web address", async ({ page }) => {
  await open(page, "/contacts");
  await page.locator("tbody tr", { hasText: "C-" }).first().getByRole("link").first().click();
  await page.getByTestId("portal-link").click();
  await expect(page.getByTestId("portal-unreachable")).toBeVisible();

  await page.getByTestId("portal-unreachable").getByRole("link", { name: "تنظیم نشانی" }).click();
  await page.getByTestId("portal-address").fill("https://shop.example.test");
  await page.getByTestId("portal-address-save").click();
  // the next button would be pressed while this save is still running
  await expect(page.getByText("ذخیره شد")).toBeVisible();
  await page.getByTestId("portal-signup-new").click();
  await expect(page.getByTestId("portal-url")).toContainText("https://shop.example.test/c/join/");

  await page.locator('a[href="/contacts"]').first().click();
  await page.locator("tbody tr", { hasText: "C-" }).first().getByRole("link").first().click();
  await page.getByTestId("portal-link").click();
  await page.getByTestId("portal-link-dialog").getByRole("button", { name: "ساختن پیوند" }).click();
  await expect(page.getByTestId("portal-url")).toContainText("https://shop.example.test/c/");
  await expect(page.getByTestId("portal-whatsapp")).toHaveAttribute("href", /wa\.me/);
  await expect(page.getByTestId("portal-link-row")).toHaveCount(1);
  await page.getByTestId("portal-revoke-all").click();
  await expect(page.getByTestId("portal-link-row")).toHaveCount(0);
});
