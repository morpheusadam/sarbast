import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** People in the Sales & Inventory edition: the list, a person's page, the report and the follow-up list. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("the list filters by who owes and searches", async ({ page }) => {
  await open(page, "/contacts");
  await expect(page.getByTestId("total-owes-us")).toBeVisible();
  await page.getByTestId("tab-owes_us").click();
  await expect(page.getByTestId("people-table")).toBeVisible();
  await page.getByTestId("people-search").fill("zzzz-nobody");
  await expect(page.getByTestId("people-empty")).toBeVisible();
});

test("a new person shows the coming code, and their page counts invoices and shares the statement", async ({
  page,
}) => {
  await open(page, "/contacts?new=1");
  await expect(page.getByTestId("contact-code")).not.toHaveValue("");
  await page.keyboard.press("Escape");

  await open(page, "/contacts");
  await page.getByTestId("tab-owes_us").click();
  await page.getByTestId("people-table").locator("tbody tr").first().locator("a").first().click();
  await expect(page.getByTestId("person-card")).toBeVisible();
  await expect(page.getByTestId("statement-closing")).toBeVisible();
  await expect(page.getByTestId("share-whatsapp")).toHaveAttribute("href", /^https:\/\/wa\.me\//);
  // the file is written by the shared CSV writer, which never lets a cell run as a formula
  const file = page.waitForEvent("download");
  await page.getByTestId("statement-csv").click();
  const csv = readFileSync(await (await file).path(), "utf8");
  expect(csv.startsWith('\uFEFF"')).toBe(true);
  expect(csv).toContain('"\r\n"');
  await page.getByRole("tab", { name: "اسناد" }).click();
  await expect(page.getByTestId("documents-kind")).toBeVisible();
});

test("the debts report and the follow-up list open from the list", async ({ page }) => {
  await open(page, "/contacts");
  await page.locator('a[href="/contacts/debts"]').first().click();
  await expect(page.getByTestId("debts-screen")).toBeVisible();
  await open(page, "/contacts/follow-ups");
  await expect(page.getByTestId("follow-screen")).toBeVisible();
});

test("on a phone the statement shows its amounts and follow-ups keep one reminder menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/contacts");
  await page.getByTestId("tab-owes_us").click();
  await page.locator('a[href^="/contacts/"]:not([href$="debts"]):not([href$="follow-ups"]):visible').first().click();
  await expect(page.getByTestId("statement-closing-phone")).toBeVisible();

  await open(page, "/contacts/follow-ups");
  const row = page.getByTestId("follow-row").first();
  await expect(row).toBeVisible();
  await expect(row.locator("input")).toHaveCount(0);
  await row.getByTestId("remind").click();
  await expect(page.getByTestId("share-sms")).toHaveAttribute("href", /^sms:/);
  await page.keyboard.press("Escape");
  await row.getByTestId("promise-add").click();
  await expect(row.locator("input")).toHaveValue("");
});
