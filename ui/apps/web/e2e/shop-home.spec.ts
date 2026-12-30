import { expect, type Page, test } from "@playwright/test";

/** The home of the Sales & Inventory edition with its own sample shop. */
async function openShop(page: Page, fresh = false) {
  await page.addInitScript((f) => {
    if (sessionStorage.getItem("e2e-init")) return;
    localStorage.clear();
    localStorage.setItem("sarbast.locale", "fa");
    localStorage.setItem("sarbast.mock.edition", "inventory");
    localStorage.setItem("sarbast.shop.screens", "full");
    if (f) localStorage.setItem("sarbast.mock.fresh", "1");
    sessionStorage.setItem("e2e-init", "1");
  }, fresh);
  await page.goto("/");
  // a new shop has no figures yet: it is welcomed instead
  await expect(page.getByTestId(fresh ? "shop-welcome" : "shop-tiles")).toBeVisible({ timeout: 20_000 });
}

test("the shop home shows the four figures and opens a report for the same period", async ({ page }) => {
  await openShop(page);
  for (const id of ["tile-sales", "tile-received", "tile-cash", "tile-profit"]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  await expect(page.getByTestId("chart-trend")).toBeVisible();
  await expect(page.getByTestId("shop-counts")).toContainText("۶۰");
  await page.getByTestId("tile-sales").click();
  await expect(page).toHaveURL(/reports\/sales_daily\?.*from=/);
});

test("the eye hides every amount and stays closed after a reload", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("hide-amounts").click();
  await expect(page.getByTestId("tile-sales")).toContainText("•••");
  await page.reload();
  await expect(page.getByTestId("tile-sales")).toContainText("•••");
});

test("a chart can be read as a table", async ({ page }) => {
  await openShop(page);
  const chart = page.getByTestId("chart-months");
  await chart.getByRole("button", { name: "نمایش جدولی" }).click();
  await expect(chart.getByRole("row")).toHaveCount(7);
});

test("the dollar rate is changed from the header in one step", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("rate-chip").click();
  await page.getByRole("textbox").last().fill("1500");
  await page.getByTestId("rate-save").click();
  await expect(page.getByTestId("rate-chip")).toContainText("۱");
  await expect(page.getByTestId("rate-save")).toBeHidden();
});

test("a new shop is shown three first steps", async ({ page }) => {
  await openShop(page, true);
  const welcome = page.getByTestId("shop-welcome");
  await expect(welcome.getByRole("listitem")).toHaveCount(3);
  await expect(welcome.getByTestId("shop-sample")).toBeVisible();
});

test("each figure opens its list with the same filter", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("tile-received").click();
  await expect(page).toHaveURL(/money\?.*kind=receipt/);
  await expect(page.getByTestId("money-kind")).toHaveValue("receipt");
  await expect(page.getByTestId("money-from")).not.toHaveValue("");
  await expect(page.getByTestId("money-to")).not.toHaveValue("");

  await page.goto("/");
  await page.getByTestId("chart-statuses").getByRole("link").first().click();
  await expect(page).toHaveURL(/sales\?.*(pay|view)=/);
  await expect(page.getByTestId("shop-invoices")).toBeVisible();

  await page.goto("/");
  await page.getByTestId("today-cheques-in").getByRole("link").first().click();
  await expect(page).toHaveURL(/cheques\?.*due=/);
  await page.getByTestId("cheque-filter").click();
  await expect(page).not.toHaveURL(/due=/);
});
