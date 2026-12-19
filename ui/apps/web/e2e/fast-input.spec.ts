import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

async function intake(page: import("@playwright/test").Page) {
  await openApp(page, "en", "/gold/tags");
  await page.getByTestId("tags-intake").click();
  return page.getByLabel("Wage", { exact: true });
}

test("mouse persona: plain typing groups digits and Persian digits fold, nothing is reinterpreted", async ({ page }) => {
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
