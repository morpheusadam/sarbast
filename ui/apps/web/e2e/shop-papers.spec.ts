import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** The company's identity and its printed papers in the Sales & Inventory edition, in Persian. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

/** A 2 by 2 red PNG, drawn here so no file is needed. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==";
const picture = { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(PNG, "base64") };

test("the logo, colour and contacts are set once and reach the menu and the paper", async ({ page }) => {
  await open(page, "/settings/company");
  await page.getByTestId("company-email").fill("bad");
  await expect(page.getByText("این نشانی ایمیل درست نیست.")).toBeVisible();
  await page.getByTestId("company-email").fill("shop@example.test");
  await page.getByTestId("company-website").fill("example.test");
  await page.getByTestId("company-registration").fill("4521");
  await page.getByTestId("company-color").locator("button").nth(3).click();
  await page.getByTestId("art-logo").locator('input[type="file"]').setInputFiles(picture);
  await expect(page.getByTestId("art-logo").locator("img")).toBeVisible();
  await expect(page.getByTestId("brand-logo").first()).toBeVisible();
  await page.getByTestId("art-stamp").locator('input[type="file"]').setInputFiles(picture);
  await expect(page.getByTestId("art-stamp").locator("img")).toBeVisible();
  await page.getByTestId("settings-save").click();

  // on to the printed papers without reloading, which would start the demo again
  await page.getByRole("link", { name: "برگه‌های چاپی" }).first().click();
  const preview = page.getByTestId("papers-preview");
  await expect(preview.getByTestId("paper-logo")).toBeVisible();
  await expect(preview.getByTestId("paper-stamp")).toBeVisible();
  await expect(preview).toContainText("shop@example.test");
  await expect(preview.getByTestId("paper-words")).toContainText("هزار");
  await page.getByTestId("paper-show_logo").click();
  await expect(preview.getByTestId("paper-logo")).toHaveCount(0);
  await page.getByTestId("paper-show_logo").click();
  await page.getByTestId("print-footer-note").fill("کالای فروخته‌شده تا یک هفته پس گرفته می‌شود.");
  await expect(preview).toContainText("پس گرفته می‌شود");
  await page.getByTestId("settings-save").click();
  await expect(page.getByTestId("settings-save")).toBeDisabled();
});

test("a sale prints with its buyer, and Save as PDF names the file after the invoice", async ({ page }) => {
  await open(page, "/sales/new");
  await page.getByTestId("goods-search").fill("انگشتر");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("تسویه‌شده").first()).toBeVisible();
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.printed = `${document.title}|${document.querySelectorAll("[data-print-root] article").length}`;
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  await page.getByRole("button", { name: "چاپ" }).first().click();
  const sheet = page.getByTestId("invoice-print-sheet");
  await expect(sheet.getByTestId("paper-buyer")).toBeVisible();
  await expect(sheet.getByTestId("paper-words")).toBeVisible();
  await expect(sheet.getByTestId("paper-payments")).toBeVisible();
  await sheet.getByTestId("paper-pdf").click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", /^invoice-S-\d+\|1$/);
});
