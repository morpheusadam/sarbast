import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";
import { till } from "./seed";

test.describe("opening document (real backend)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("money entered on the screen is posted", async ({ page }) => {
    await till(page.request, "E2E opening till", "IQD");

    await page.goto("/opening");
    await expect(page.getByTestId("opening")).toBeVisible();
    await page.getByTestId("opening-ref-0").click();
    await page.getByRole("option", { name: /E2E opening till/ }).click();
    await page.getByTestId("opening-amount-0").fill("5000");
    await page.getByTestId("opening-post").click();
    await page.getByTestId("opening-confirm").click();
    await expect(page.getByRole("status").filter({ hasText: "Posted as document" })).toBeVisible();
  });

  test("gold entered on the screen is posted", async ({ page }) => {
    await page.goto("/gold/opening");
    await page.getByTestId("opening-gold-weight").fill("12.5");
    await page.getByTestId("opening-gold-add").click();
    await expect(page.getByTestId("opening-gold-lines")).toBeVisible();
    await page.getByTestId("opening-gold-save").click();
    await expect(page.getByTestId("opening-gold-lines")).toBeHidden();
  });
});
