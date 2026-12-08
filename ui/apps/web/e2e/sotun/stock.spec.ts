import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";

/** Items and the stock count against the real backend: create an item, count it, see the stock move. */
test.use({ storageState: STORAGE_STATE });

test("an item is created, counted and posted, and its stock follows", async ({ page }) => {
  const stamp = Date.now();
  const name = `E2E Item ${stamp}`;
  const code = `E2E-${stamp}`;
  await page.goto("/items");
  await page.getByTestId("item-new").click();
  const dialog = page.getByTestId("item-dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Code", { exact: true }).fill(code);
  await dialog.getByLabel("Sale price").fill("2500");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("region", { name: "Notifications" })).toContainText("added.");
  await expect(page.getByRole("row").filter({ hasText: code })).toContainText(name);

  await page.goto("/stock/count");
  await page.getByRole("textbox", { name: new RegExp(`Counted quantity for .${name}`) }).fill("4");
  await page.getByRole("button", { name: "Post adjustment" }).click();
  await expect(page.getByRole("region", { name: "Notifications" })).toContainText("Stock adjustment posted.");

  await page.goto("/items");
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("4");
  await page.goto("/stock");
  await expect(page.getByRole("row").filter({ hasText: name }).first()).toBeVisible();
});
