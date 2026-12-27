import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/**
 * FAM-16 / D22 stable-UI guard: pixel snapshots of the 12 main screens (fa RTL + en) and a
 * layout-stability check. Update baselines with `pnpm e2e:visual:update` (see docs/E2E-VISUAL.md).
 */
const screens: readonly [name: string, path: string, ready: string][] = [
  ["home", "/", "home-open-docs"],
  ["sales", "/sales", "invoice-table"],
  ["sale-new", "/sales/new", "invoice-totals"],
  ["contacts", "/contacts", "contact-table"],
  ["money", "/money", "money-table"],
  ["items", "/items", "item-table"],
  ["reports", "/reports", "reports-hub"],
  ["settings", "/settings", "settings"],
  ["gold-counter", "/gold/counter", "counter"],
  ["gold-rates", "/gold/rates", "gold-rates"],
  ["gold-tags", "/gold/tags", "tags-table"],
  ["gold-fixing", "/gold/fixing", "unfixed-table"],
];

const FIXED_NOW = new Date("2026-03-15T09:30:00Z");

async function prepare(page: Page, locale: "fa" | "en", path: string, ready: string) {
  await page.clock.setFixedTime(FIXED_NOW);
  await openApp(page, locale, path);
  await expect(page.getByTestId(ready)).toBeVisible();
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

test.describe("visual snapshots", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "baselines are Chromium only");
  test.skip(process.platform !== "win32", "baselines are taken on Windows; fonts differ elsewhere");
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });

  for (const locale of ["fa", "en"] as const) {
    for (const [name, path, ready] of screens) {
      test(`${name} ${locale}`, async ({ page }) => {
        await prepare(page, locale, path, ready);
        await expect(page).toHaveScreenshot(`${name}-${locale}.png`, {
          animations: "disabled",
          caret: "hide",
          maxDiffPixelRatio: 0.002,
          mask: [
            page.getByTestId("home-clocks"),
            page.getByTestId("market-status"),
            page.getByTestId("gold-rates-live"),
          ],
        });
      });
    }
  }
});

test.describe("layout stability", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });

  for (const locale of ["fa", "en"] as const) {
    test(`sidebar stays put across navigation ${locale}`, async ({ page }) => {
      await prepare(page, locale, "/", "home-open-docs");
      const aside = page.locator("aside").first();
      await expect(aside).toBeVisible();
      const before = await aside.boundingBox();
      expect(before).not.toBeNull();
      for (const [, path, ready] of screens.slice(1, 8)) {
        await page.evaluate((p) => {
          history.pushState({}, "", p);
          window.dispatchEvent(new PopStateEvent("popstate"));
        }, path);
        await expect(page.getByTestId(ready)).toBeVisible();
        await expect(aside).toBeVisible();
        const after = await aside.boundingBox();
        expect(after, `sidebar box on ${path}`).toEqual(before);
      }
    });

    test(`no layout shift while a screen settles ${locale}`, async ({ page }) => {
      await page.addInitScript(() => {
        (window as unknown as { __cls: number }).__cls = 0;
        new PerformanceObserver((list) => {
          for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[])
            if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value;
        }).observe({ type: "layout-shift", buffered: true });
      });
      await prepare(page, locale, "/sales", "invoice-table");
      await page.waitForTimeout(500);
      const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
      expect(cls).toBeLessThan(0.05);
    });
  }
});
