import { expect, test } from "@playwright/test";
import { measureGeo, mirrorMismatches } from "@sarbast/test-kit";
import { openApp } from "./helpers";

/**
 * UXR-R06: render the same (English) strings with dir=ltr and dir=rtl; every
 * tagged region must land at its mirrored position within 1px.
 */
const sizes = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "tablet", width: 900, height: 1100 },
  { name: "tablet-portrait", width: 700, height: 1000 },
  { name: "phone", width: 390, height: 844 },
];

for (const size of sizes) {
  test(`RTL mirrors LTR geometry (${size.name})`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await openApp(page, "en");
    const ltr = await measureGeo(page);
    await page.evaluate(() => document.documentElement.setAttribute("dir", "rtl"));
    await page.waitForTimeout(50);
    const rtl = await measureGeo(page);
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    expect(ltr.length).toBeGreaterThan(2);
    expect(mirrorMismatches(ltr, rtl, width)).toEqual([]);
  });
}

test("counter layout mirrors too", async ({ page }) => {
  await openApp(page, "en", "/gold/counter");
  await expect(page.getByTestId("counter-rate")).toContainText("dinars");
  const ltr = await measureGeo(page);
  await page.evaluate(() => document.documentElement.setAttribute("dir", "rtl"));
  await page.waitForTimeout(50);
  const rtl = await measureGeo(page);
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(mirrorMismatches(ltr, rtl, width)).toEqual([]);
});
