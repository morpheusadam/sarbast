import { expect, type Locator, type Page } from "@playwright/test";

/** Open the app with a clean store in the given locale and wait for mock data. */
export async function openApp(
  page: Page,
  locale: "fa" | "en" | "ar" | "tr" | "fr",
  path = "/",
  theme: "light" | "dark" = "light",
  /** The demo company's edition, fixed for the company; "unset" = no edition recorded (every screen reachable). */
  edition: "general" | "inventory" | "gold" | "unset" = "unset",
  /** Sales & Inventory opens with the simple screens; most specs test the fuller ones, which stay in the code. */
  screens: "full" | "simple" = "full",
): Promise<void> {
  await page.addInitScript(
    ({ l, t, e, s }) => {
      try {
        if (!sessionStorage.getItem("e2e-init")) {
          localStorage.clear();
          localStorage.setItem("sarbast.locale", l);
          localStorage.setItem("sarbast.mock.edition", e);
          localStorage.setItem("sarbast.shop.screens", s);
          // the specs that use this helper read the rows of the shared demo
          localStorage.setItem("sarbast.mock.demo", "classic");
          localStorage.setItem("sarbast.prefs", JSON.stringify({ state: { theme: t }, version: 0 }));
          sessionStorage.setItem("e2e-init", "1");
        }
      } catch {
        /* storage blocked */
      }
    },
    { l: locale, t: theme, e: edition, s: screens },
  );
  await page.goto(path);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  if (path === "/") await expect(page.getByTestId("home-open-docs")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

/** Picks a row of a searchable field (kit Lookup): by its place in the list, or by its text. */
export async function pick(field: Locator, row: number | string | RegExp): Promise<void> {
  await field.click();
  // the explicit role leaves out the <option>s of native selects on the same page
  const rows = field.page().locator('[role="option"]');
  await (typeof row === "number" ? rows.nth(row) : rows.filter({ hasText: row }).first()).click();
}

/** Opens a page that has no row in the menu, keeping what the demo holds in memory (a reload would reset it). */
export async function follow(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    window.history.pushState({}, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}
