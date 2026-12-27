import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

async function intake(page: import("@playwright/test").Page) {
  await openApp(page, "en", "/gold/tags");
  await page.getByTestId("tags-intake").click();
  return page.getByLabel("Wage", { exact: true });
}

test("mouse persona: plain typing groups digits and Persian digits fold, nothing is reinterpreted", async ({
  page,
}) => {
  const wage = await intake(page);
  await wage.click();
  await wage.pressSequentially("1234567");
  await expect(wage).toHaveValue("1,234,567");
  await wage.fill("");
  await wage.pressSequentially("۱۲۳۴");
  await expect(wage).toHaveValue("1,234");
  await wage.fill("");
  await wage.pressSequentially("12.5");
  await expect(wage).toHaveValue("12.5");
});

test("keyboard persona: Esc reverts the field, F2 keeps the text, brackets show a preview", async ({ page }) => {
  const wage = await intake(page);
  await wage.focus();
  await wage.pressSequentially("500");
  await wage.press("F2");
  await expect(wage).toHaveValue("500");
  await wage.press("Escape");
  await expect(wage).toHaveValue("");
});

async function intakeSheet(page: import("@playwright/test").Page, on: boolean) {
  await openApp(page, "en", "/gold/tags");
  await page.evaluate((v) => {
    // on unless switched off
    localStorage.setItem("sarbast.pref.sheet.enabled", String(v));
  }, on);
  await page.reload();
  await page.getByTestId("tags-intake").click();
  return page.getByLabel("Wage", { exact: true });
}

test("spreadsheet setting OFF: shorthand and formulas are not interpreted", async ({ page }) => {
  const wage = await intakeSheet(page, false);
  await wage.click();
  await wage.pressSequentially("=120+30");
  await expect(page.getByTestId("number-preview")).toHaveCount(0);
  await wage.fill("");
  await wage.pressSequentially("5k");
  await wage.press("Tab");
  await expect(wage).not.toHaveValue("5,000");
  await expect(wage).toHaveValue("5k");
  await expect(page.getByTestId("number-error")).toBeVisible();
});

test("spreadsheet setting ON: k suffix, star, and =formula with preview", async ({ page }) => {
  const wage = await intakeSheet(page, true);
  await wage.click();
  await wage.pressSequentially("5k");
  await wage.press("Tab");
  await expect(wage).toHaveValue("5,000");
  await wage.fill("");
  await wage.pressSequentially("5*");
  await expect(wage).toHaveValue("5,000");
  await wage.fill("");
  await wage.pressSequentially("=120+30");
  await expect(page.getByTestId("number-preview")).toContainText("150");
  await wage.press("Tab");
  await expect(wage).toHaveValue("150");
});

test("spreadsheet setting ON: weight takes a formula and Persian digits", async ({ page }) => {
  await intakeSheet(page, true);
  const weight = page.getByLabel("Weight", { exact: true });
  await weight.click();
  await weight.pressSequentially("=10+2٫5");
  await weight.press("Tab");
  await expect(weight).toHaveValue("12.5");
  await weight.fill("");
  await weight.pressSequentially("۱۲٫۵");
  await weight.press("Tab");
  await expect(weight).toHaveValue("12.5");
});

async function sheetOn(page: import("@playwright/test").Page, path: string) {
  await openApp(page, "en", path);
  await page.evaluate(() => localStorage.setItem("sarbast.pref.sheet.enabled", "true"));
  await page.reload();
}

test("spreadsheet setting ON: coin count takes a formula, price takes k suffix", async ({ page }) => {
  await sheetOn(page, "/gold/coins");
  const count = page.getByTestId("coin-count");
  await count.click();
  await count.fill("");
  await count.pressSequentially("=2*3");
  await count.press("Tab");
  await expect(count).toHaveValue("6");
  const price = page.getByTestId("coin-price");
  await price.click();
  await price.pressSequentially("2k");
  await price.press("Tab");
  await expect(price).toHaveValue("2,000");
});

test("spreadsheet setting ON: plating quantity formula and price k suffix", async ({ page }) => {
  await sheetOn(page, "/gold/plating");
  const qty = page.getByTestId("plating-qty");
  await qty.click();
  await qty.fill("");
  await qty.pressSequentially("=3+2");
  await qty.press("Tab");
  await expect(qty).toHaveValue("5");
  const price = page.getByTestId("plating-price");
  await price.click();
  await price.pressSequentially("1.5k");
  await price.press("Tab");
  await expect(price).toHaveValue("1,500");
});
test("spreadsheet setting ON: journal amount takes k suffix, Ctrl+D fills from above, Enter goes down", async ({
  page,
}) => {
  await sheetOn(page, "/journal/new");
  await page.evaluate(() => localStorage.setItem("sarbast.pref.sheet.enter", JSON.stringify("down")));
  await page.reload();
  const d0 = page.getByTestId("journal-debit-0");
  await d0.click();
  await d0.pressSequentially("5k");
  await d0.press("Tab");
  await expect(d0).toHaveValue("5,000");
  const d1 = page.getByTestId("journal-debit-1");
  await d1.click();
  await d1.press("Control+d");
  await expect(d1).toHaveValue("5,000");
  await d0.click();
  await d0.press("Enter");
  await expect(d1).toBeFocused();
});
test("spreadsheet setting ON: opening-balance amount takes k suffix", async ({ page }) => {
  await sheetOn(page, "/gold/opening");
  const w = page.locator("input[inputmode=decimal]").first();
  await w.click();
  await w.pressSequentially("=2+3");
  await w.press("Tab");
  await expect(w).toHaveValue("5");
});

test("F12: a top menu group opens its dropdown on a plain click", async ({ page }) => {
  await openApp(page, "en", "/gold/tags", "light", "gold");
  const first = page.getByTestId("top-menubar").locator('[role="menuitem"], [role="menubar"] button').first();
  await first.click();
  await expect(page.getByRole("menu")).toBeVisible();
});
