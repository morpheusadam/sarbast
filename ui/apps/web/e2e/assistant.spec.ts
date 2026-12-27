import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("no provider: the panel shows the setup card and cannot send", async ({ page }) => {
  await openApp(page, "en", "/assistant");
  await expect(page.getByTestId("ai-setup")).toBeVisible();
  await expect(page.getByTestId("ai-send")).toBeDisabled();
  await page.getByTestId("ai-open-settings").click();
  await expect(page.getByTestId("settings-ai")).toBeVisible();
});

test("settings: hosted provider needs the data warning acknowledged; confirm-by-assistant is off", async ({ page }) => {
  await openApp(page, "en", "/settings/ai");
  await expect(page.getByTestId("settings-ai")).toBeVisible();
  await expect(page.getByTestId("ai-allow-confirm")).not.toBeChecked();
  await page.getByTestId("ai-provider").selectOption("openai_compat");
  await expect(page.getByTestId("ai-egress")).toBeVisible();
  await expect(page.getByTestId("ai-egress-ack")).not.toBeChecked();
});

test("a sentence becomes a draft card and only the human click posts it", async ({ page }) => {
  await openApp(page, "en", "/settings/ai");
  await page.getByTestId("ai-provider").selectOption("fake");
  await page.getByTestId("ai-save").click();
  await page.evaluate(() => {
    window.history.pushState({}, "", "/assistant");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByTestId("ai-setup")).toHaveCount(0);
  await expect(page.getByTestId("ai-open-count")).toContainText("0");
  await page.getByTestId("ai-input").fill("paid 5000 for tea");
  await page.getByTestId("ai-send").click();
  const card = page.getByTestId("ai-draft");
  await expect(card).toHaveCount(1);
  await expect(page.getByTestId("ai-open-count")).toContainText("1");
  await expect(page.getByTestId("ai-draft-journal").locator("li")).toHaveCount(2);
  await page.getByTestId("ai-confirm").click();
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId("ai-history")).toContainText("Posted.");
});

test("discard removes the card without posting", async ({ page }) => {
  await openApp(page, "en", "/settings/ai");
  await page.getByTestId("ai-provider").selectOption("fake");
  await page.getByTestId("ai-save").click();
  await page.evaluate(() => {
    window.history.pushState({}, "", "/assistant");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.getByTestId("ai-input").fill("paid 900 for ink");
  await page.getByTestId("ai-send").click();
  await expect(page.getByTestId("ai-draft")).toHaveCount(1);
  await page.getByTestId("ai-discard").click();
  await expect(page.getByTestId("ai-draft")).toHaveCount(0);
});

test("Persian: the panel is right to left and the strings are translated", async ({ page }) => {
  await openApp(page, "fa", "/assistant");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByTestId("assistant")).toContainText("دستیار");
});
