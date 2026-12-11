import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("Turkish renders left-to-right with Turkish strings", async ({ page }) => {
  await openApp(page, "tr");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("link", { name: "Ana sayfa" }).first()).toBeVisible();
});
