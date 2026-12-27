import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Fake camera: a canvas stream, and a BarcodeDetector that returns whatever the test puts in window.__seen. */
async function fakeCamera(page: Page, mode: "ok" | "denied" | "none") {
  await page.addInitScript((m) => {
    const md = navigator.mediaDevices ?? ({} as MediaDevices);
    Object.defineProperty(navigator, "mediaDevices", { value: md, configurable: true });
    md.getUserMedia = async () => {
      if (m === "denied") throw new DOMException("denied", "NotAllowedError");
      if (m === "none") throw new DOMException("none", "NotFoundError");
      const c = document.createElement("canvas");
      c.width = 64;
      c.height = 48;
      c.getContext("2d")?.fillRect(0, 0, 64, 48);
      return c.captureStream(10);
    };
    (window as unknown as { __seen: string[] }).__seen = [];
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class {
      async detect() {
        const seen = (window as unknown as { __seen: string[] }).__seen;
        return seen.splice(0).map((rawValue) => ({ rawValue }));
      }
    };
  }, mode);
}

async function scan(page: Page, code: string) {
  await page.getByTestId("scan-input").fill(code);
  await page.getByTestId("scan-input").press("Enter");
}

test("camera scan finds an item and adds the line", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "the canvas stand-in for a camera never plays in headless WebKit");
  await fakeCamera(page, "ok");
  await openApp(page, "en", "/sales/new");
  // make the item through the manual box first
  await scan(page, "6219990003334");
  await page.getByTestId("scan-create").click();
  const dialog = page.getByTestId("item-dialog");
  await dialog.getByLabel("Name").fill("Camera widget");
  await dialog.getByLabel("Code", { exact: true }).fill("CAM-001");
  await dialog.getByLabel("Sale price").fill("1000");
  await dialog.locator("button[type=submit]").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("line-qty-0")).toHaveValue("1");

  await page.getByTestId("scan-camera-toggle").click();
  await expect(page.getByTestId("camera-scan")).toHaveAttribute("data-phase", "live");
  await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen.push("6219990003334"));
  await expect(page.getByTestId("line-qty-0")).toHaveValue("2");
  await expect(page.getByTestId("scan-added")).toContainText("Camera widget");
  // closing the camera removes the preview
  await page.getByTestId("scan-camera-toggle").click();
  await expect(page.getByTestId("camera-scan")).toBeHidden();
});

for (const [mode, text] of [
  ["denied", /blocked/i],
  ["none", /No camera/i],
] as const) {
  test(`camera ${mode}: shows the reason and manual entry still works`, async ({ page }) => {
    await fakeCamera(page, mode);
    await openApp(page, "en", "/sales/new");
    await page.getByTestId("scan-camera-toggle").click();
    await expect(page.getByTestId("camera-problem")).toContainText(text);
    await scan(page, "0000000000000");
    await expect(page.getByTestId("scan-missing")).toBeVisible();
  });
}

test("voucher line in a foreign currency converts at the typed rate", async ({ page }) => {
  await openApp(page, "en", "/journal/new");
  await page.getByTestId("journal-debit-0").waitFor();
  await page.getByTestId("currency-chip").first().selectOption("USD");
  await expect(page.getByTestId("fx-block")).toBeVisible();
  await page.getByTestId("journal-debit-0").fill("10");
  await page.getByTestId("fx-rate").fill("1500");
  await expect(page.getByTestId("fx-equivalent")).toContainText("15,000");
  // back to the base currency removes the rate line
  await page.getByTestId("currency-chip").first().selectOption({ index: 0 });
  await expect(page.getByTestId("fx-block")).toBeHidden();
});
