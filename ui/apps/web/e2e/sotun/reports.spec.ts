import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";

/** Screens outside the hub that only read, checked the same way. */
const READ_SCREENS = [
  "/cheques",
  "/bank-rec",
  "/cash-count",
  "/stock",
  "/documents",
  "/sales",
  "/purchases",
  "/money",
  "/gold/vouchers",
];

test.describe("reports (real backend)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("the hub is quick and every report opens without an error or a raw value", async ({ page }) => {
    test.setTimeout(300_000);
    const crashes: string[] = [];
    page.on("pageerror", (e) => crashes.push(`${page.url()}: ${e.message}`));
    const failed: string[] = [];
    page.on("response", (r) => {
      if (r.url().includes("/api/v1/t/") && r.status() >= 400) failed.push(`${page.url()}: ${r.status()} ${r.url()}`);
    });

    const links = page.locator('[data-testid^="report-link-"]');
    const open = (path: string) =>
      page.evaluate((p) => {
        window.history.pushState({}, "", p);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, path);
    await page.goto("/reports");
    await expect(links.first()).toBeVisible({ timeout: 30_000 });
    await open("/");
    await expect(links).toHaveCount(0);
    // moved to inside the app, as a user does; a reload would time the dev server, not the hub
    const start = Date.now();
    await open("/reports");
    await expect(links.first()).toBeVisible();
    expect(Date.now() - start, "ms to open the hub").toBeLessThan(2_000);
    await expect(page.locator("main")).not.toContainText(/undefined|NaN/);

    const paths = await links.evaluateAll((all) => all.map((a) => a.getAttribute("href") ?? ""));
    expect(paths.length).toBeGreaterThan(20);
    const problems: string[] = [];
    for (const path of [...paths, ...READ_SCREENS]) {
      await open(path);
      await expect(page.locator("h1").first(), path).toBeVisible();
      await expect(page.locator('[data-slot="skeleton"]'), path).toHaveCount(0, { timeout: 30_000 });
      const text = await page.locator("main").innerText();
      const raw = /undefined|\bNaN\b|\[object |\b(core|gold)\.[a-z_]+\.[a-z_.]+/.exec(text);
      if (raw) problems.push(`${path}: shows "${raw[0]}"`);
      if (await page.locator('main [role="alert"]').count()) {
        problems.push(`${path}: ${await page.locator('main [role="alert"]').first().innerText()}`);
      }
    }
    expect({ problems, crashes, failed }).toEqual({ problems: [], crashes: [], failed: [] });
  });
});
