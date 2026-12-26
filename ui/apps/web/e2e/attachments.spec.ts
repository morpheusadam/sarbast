import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

// a 1x1 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("a photo is attached to a sale, read in the side viewer, then hidden with a reason", async ({ page }) => {
  await openApp(page, "en", "/sales");
  await page.locator("tbody tr").first().click();
  await expect(page).toHaveURL(/\/sales\/[^/]+$/);
  const panel = page.getByTestId("attachments-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("attachment-count")).toContainText("0");

  await panel
    .getByTestId("attachment-add-input")
    .setInputFiles({ name: "slip.png", mimeType: "image/png", buffer: PNG });
  await expect(panel.getByTestId("attachment-thumb-0")).toBeVisible();
  await expect(panel.getByTestId("attachment-count")).toContainText("1");

  await panel.getByTestId("attachment-thumb-0").click();
  await expect(panel.getByTestId("attachment-viewer")).toBeVisible();
  await expect(panel.getByTestId("attachment-image")).toBeVisible();

  await panel.getByTestId("attachment-hide").click();
  await expect(panel.getByTestId("attachment-hide-confirm")).toBeDisabled();
  await panel.getByTestId("attachment-hide-reason").fill("wrong slip");
  await panel.getByTestId("attachment-hide-confirm").click();
  await expect(panel.getByTestId("attachment-thumb-0")).toHaveCount(0);

  // hidden files are kept and can be shown again
  await panel.getByTestId("attachment-show-hidden").click();
  await expect(panel.getByTestId("attachment-thumb-0")).toBeVisible();
});
