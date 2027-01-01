import { expect, test } from "@playwright/test";
import { axeViolations } from "@sarbast/test-kit";
import { openApp } from "./helpers";

test.describe("hello shell", () => {
  test("Persian by default: RTL, Persian text, Persian digits, Jalali date", async ({ page }) => {
    await openApp(page, "fa");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("home-greeting")).toContainText("سلام");
    await expect(page.getByTestId("home-open-docs")).toContainText("۱۲");
    await expect(page.getByTestId("home-date")).toContainText("۱۴۰");
    await expect(page.locator("html")).toHaveAttribute("data-platform", "web");
  });

  test("language switch keeps the open draft (UXR-R27)", async ({ page }) => {
    await openApp(page, "fa");
    const draft = page.getByTestId("draft-input");
    await draft.fill("یادداشت ۴۲ test");
    await draft.evaluate((el) => {
      (el as HTMLInputElement & { __probe?: boolean }).__probe = true;
    });

    await page.getByTestId("prefs-open").click();
    await page.getByTestId("prefs-language").getByRole("button", { name: "English" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await page.keyboard.press("Escape");

    await expect(page.getByText("Quick note")).toBeVisible();
    await expect(draft).toHaveValue("یادداشت ۴۲ test");
    // Same DOM node: the switch re-rendered strings without remounting the screen.
    expect(await draft.evaluate((el) => (el as HTMLInputElement & { __probe?: boolean }).__probe)).toBe(true);
    // No reload happened.
    expect(await page.evaluate(() => performance.getEntriesByType("navigation").length)).toBe(1);
  });

  for (const locale of ["fa", "en"] as const) {
    for (const theme of ["light", "dark"] as const) {
      test(`axe: zero violations (${locale}, ${theme})`, async ({ page }) => {
        await openApp(page, locale, "/", theme);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        expect(await axeViolations(page)).toEqual([]);
      });
    }
  }

  test("theme, density and digit switches update <html>", async ({ page }) => {
    await openApp(page, "fa");
    await page.getByTestId("prefs-open").click();
    await page.getByTestId("prefs-theme").getByRole("button", { name: "تیره" }).click();
    await page.getByTestId("prefs-density").getByRole("button", { name: "فشرده" }).click();
    await page.getByTestId("prefs-digits").getByRole("button", { name: "ارقام لاتین" }).click();
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(html).toHaveAttribute("data-density", "compact");
    await expect(html).toHaveAttribute("data-digits", "latn");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("home-open-docs")).toContainText("12");
  });
});

test("first-run feature check shows a clear Persian message (UXR-O5)", async ({ page }) => {
  await page.goto("/?feature-check=fail");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("این مرورگر برای ژمیریار دسکتاپ قدیمی است");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("#root")).toHaveCount(0);
});
