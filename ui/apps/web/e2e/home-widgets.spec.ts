import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";
import { blockPriceHosts } from "./market-routes";

test.use({ viewport: { width: 1440, height: 900 } });

test.describe("home dashboard widgets", () => {
  test.beforeEach(async ({ page }) => {
    await blockPriceHosts(page);
    await openApp(page, "en");
  });

  test("all widgets render even with every price host blocked", async ({ page }) => {
    await expect(page.getByTestId("home-dashboard")).toBeVisible();
    for (const id of ["widget-checklist", "widget-clocks", "widget-gold-chart", "widget-metals", "widget-currencies"]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    await expect(page.getByTestId("currency-chart")).toBeVisible();
  });

  test("checklist: add, tick, edit, delete", async ({ page }) => {
    const w = page.getByTestId("widget-checklist");
    await expect(w.getByTestId("checklist-empty")).toBeVisible();

    const input = w.getByTestId("checklist-input");
    await input.fill("Call the supplier");
    await input.press("Enter");
    await expect(input).toHaveValue("");
    const item = w.getByTestId("checklist-item");
    await expect(item).toHaveCount(1);
    await expect(item.getByTestId("checklist-text")).toHaveText("Call the supplier");

    // tick -> strike-through
    await item.getByRole("checkbox").click();
    await expect(item.getByTestId("checklist-text")).toHaveClass(/line-through/);
    await item.getByRole("checkbox").click();
    await expect(item.getByTestId("checklist-text")).not.toHaveClass(/line-through/);

    // edit
    await item.hover();
    await item.getByTestId("checklist-edit").click();
    const edit = item.getByTestId("checklist-edit-input");
    await edit.fill("Call the new supplier");
    await edit.press("Enter");
    await expect(item.getByTestId("checklist-text")).toHaveText("Call the new supplier");

    // persists across reload
    await page.reload();
    await expect(page.getByTestId("widget-checklist").getByTestId("checklist-text")).toHaveText(
      "Call the new supplier",
    );

    // delete
    const again = page.getByTestId("widget-checklist").getByTestId("checklist-item");
    await again.hover();
    await again.getByTestId("checklist-delete").click();
    await expect(page.getByTestId("checklist-empty")).toBeVisible();
  });

  test("currency toggle switches rows from fiat to crypto", async ({ page }) => {
    const w = page.getByTestId("widget-currencies");
    await expect(w.getByTestId("currency-mode-fiat")).toHaveAttribute("aria-pressed", "true");
    await expect(w.getByTestId("currency-row-USD")).toBeVisible();
    await expect(w.getByTestId("currency-row-BTC")).toHaveCount(0);

    await w.getByTestId("currency-mode-crypto").click();
    await expect(w.getByTestId("currency-mode-crypto")).toHaveAttribute("aria-pressed", "true");
    await expect(w.getByTestId("currency-row-BTC")).toBeVisible();
    await expect(w.getByTestId("currency-row-ETH")).toBeVisible();
    await expect(w.getByTestId("currency-row-USD")).toHaveCount(0);
    await expect(w.getByTestId("currency-chart")).toHaveAttribute("data-symbol", "BTC");

    await w.getByTestId("currency-row-ETH").click();
    await expect(w.getByTestId("currency-chart")).toHaveAttribute("data-symbol", "ETH");
  });

  test("clocks: system clock plus two zone clocks", async ({ page }) => {
    const w = page.getByTestId("widget-clocks");
    for (const id of ["clock-system", "clock-2", "clock-3"]) {
      await expect(w.getByTestId(id)).toBeVisible();
      await expect(w.getByTestId(`${id}-time`)).toHaveText(/\d{2}:\d{2}:\d{2}/);
    }
    // the two zone clocks are editable, the system one is not
    await expect(w.getByTestId("clock-2-city")).toBeEnabled();
    await expect(w.getByTestId("clock-system-city")).not.toHaveJSProperty("tagName", "BUTTON");
    await w.getByTestId("clock-2-city").click();
    await expect(w.getByTestId("clock-picker")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(w.getByTestId("clock-picker")).toHaveCount(0);
  });

  test("customize: hide a widget, it stays hidden after reload, reset brings it back", async ({ page }) => {
    await expect(page.getByTestId("dash-item-metals")).toBeVisible();
    await page.getByTestId("home-customize").click();
    await page.getByTestId("dash-hide-metals").click();
    await expect(page.getByTestId("dash-item-metals")).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("home-dashboard")).toBeVisible();
    await expect(page.getByTestId("dash-item-metals")).toHaveCount(0);

    await page.getByTestId("home-customize").click();
    await page.getByTestId("home-layout-reset").click();
    await expect(page.getByTestId("dash-item-metals")).toBeVisible();
  });
});
