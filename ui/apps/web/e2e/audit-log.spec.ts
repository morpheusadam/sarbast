import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** The audit screen is read-only, filterable by document id and user, and shows an empty state with a way back. */
test("audit log: filter by document, empty state, clear filters, link to the document", async ({ page }) => {
  await openApp(page, "en", "/audit");
  await expect(page.getByTestId("audit-table")).toBeVisible();
  await expect(page.getByTestId("audit-filters")).toBeVisible();

  const link = page.getByTestId("audit-doc-link").first();
  await expect(link).toBeVisible();

  await page.getByTestId("audit-filter-doc").fill("no-such-document");
  await expect(page.getByTestId("audit-empty")).toBeVisible();
  await page.getByTestId("audit-clear").click();
  await expect(page.getByTestId("audit-table")).toBeVisible();

  await page.getByTestId("audit-filter-user").click();
  await page.getByRole("option").nth(1).click();
  await expect(page.getByTestId("audit-table")).toBeVisible();

  await page.getByTestId("audit-doc-link").first().click();
  await expect(page).toHaveURL(/\/sales\/.+/);
});
