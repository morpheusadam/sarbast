import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("Arabic renders right-to-left with Arabic strings", async ({ page }) => {
  await openApp(page, "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("link", { name: "الرئيسية" }).first()).toBeVisible();
});
