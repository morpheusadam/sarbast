import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Pre-set per-device preferences, then reload (openApp clears storage only on the first load of a session). */
async function withPrefs(page: Page, prefs: Record<string, string | number | boolean>) {
  await page.addInitScript((p) => {
    for (const [k, v] of Object.entries(p)) localStorage.setItem(`sarbast.pref.${k}`, JSON.stringify(v));
  }, prefs);
  await page.reload();
  await expect(page.getByTestId("scan-input")).toBeVisible();
}

async function scan(page: Page, code: string) {
  await page.getByTestId("scan-input").fill(code);
  await page.getByTestId("scan-input").press("Enter");
}

/** Unknown code -> prompt -> create the item with that barcode. */
async function createFromScan(page: Page, code: string, name: string, itemCode: string, unit?: string) {
  await scan(page, code);
  await expect(page.getByTestId("scan-missing")).toBeVisible();
  await page.getByTestId("scan-create").click();
  const dialog = page.getByTestId("item-dialog");
  await expect(dialog.getByLabel("Barcode")).toHaveValue(code);
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Code", { exact: true }).fill(itemCode);
  await dialog.getByLabel("Sale price").fill("1000");
  if (unit) await dialog.getByLabel("Unit").selectOption(unit);
  await dialog.locator("button[type=submit]").click();
  await expect(dialog).toBeHidden();
}

test("barcode scan: unknown code offers to create, known code adds then increments the line", async ({ page }) => {
  await openApp(page, "en", "/sales/new");
  await createFromScan(page, "6219990001112", "Scan test widget", "SCN-001");
  await expect(page.getByTestId("line-qty-0")).toHaveValue("1");

  await scan(page, "6219990001112");
  await expect(page.getByTestId("scan-added")).toContainText("Scan test widget");
  await expect(page.getByTestId("line-qty-0")).toHaveValue("2");

  // a keyboard-wedge reader types fast with nothing focused, then Enter
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.type("6219990001112", { delay: 0 });
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("line-qty-0")).toHaveValue("3");
});

test("weight-embedded code and the read-weight button", async ({ page }) => {
  await openApp(page, "en", "/sales/new");
  await withPrefs(page, { "scan.scaleOn": true, "scan.fakeGrams": 1250, "scan.fakeUnsteady": 2 });
  // EAN-13 prefix 21, item key 00001, 250 g, check digit 3
  await createFromScan(page, "2100001", "Loose rice", "SCN-002", "gram");
  await scan(page, "2100001002503");
  await expect(page.getByTestId("line-qty-0")).toHaveValue("251");

  await page.getByTestId("line-weight-0").click();
  await expect(page.getByTestId("line-qty-0")).toHaveValue("1,250");
});

test("an unsteady scale does not fill the weight", async ({ page }) => {
  await openApp(page, "en", "/sales/new");
  await withPrefs(page, { "scan.scaleOn": true, "scan.fakeGrams": 900, "scan.fakeUnsteady": 99 });
  await createFromScan(page, "2100002", "Loose lentils", "SCN-003", "gram");
  await page.getByTestId("line-qty-0").fill("5");
  await page.getByTestId("line-weight-0").click();
  await expect(page.getByTestId("line-weight-0-note")).toBeVisible();
  await expect(page.getByTestId("line-qty-0")).toHaveValue("5");
});
