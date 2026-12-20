import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("hosted providers: consent, key, order, test connection and the answered-by label", async ({ page }) => {
  await openApp(page, "en", "/settings/ai");
  await page.getByTestId("ai-provider").selectOption("router");
  await expect(page.getByTestId("ai-hosted")).toBeVisible();
  await expect(page.getByTestId("ai-hosted-warning")).toContainText("Free plans may use what you send");

  // Everything starts off, paid providers are labelled and cannot be enabled.
  await expect(page.getByTestId("ai-prov-enable-gemini")).not.toBeChecked();
  await expect(page.getByTestId("ai-prov-enable-anthropic")).toBeDisabled();
  await expect(page.getByTestId("ai-prov-test-gemini")).toBeDisabled();

  // Enabling needs the "I understand" switch and a key; the key is masked and never shown again.
  await expect(page.getByTestId("ai-prov-enable-gemini")).toBeDisabled();
  await page.getByTestId("ai-prov-ack-gemini").click();
  await page.getByTestId("ai-prov-key-gemini").fill("AIza-test-key-0123456789abcdef");
  await expect(page.getByTestId("ai-prov-key-gemini")).toHaveAttribute("type", "password");
  await page.getByTestId("ai-prov-key-save-gemini").click();
  await expect(page.getByTestId("ai-prov-key-status-gemini")).toContainText("stored");
  await expect(page.getByTestId("ai-prov-key-gemini")).toHaveValue("");
  await expect(page.getByTestId("ai-prov-enable-gemini")).toBeEnabled();
  await page.getByTestId("ai-prov-enable-gemini").click();
  await expect(page.getByTestId("ai-prov-enable-gemini")).toBeChecked();

  // Order: move Gemini down one place, then back up.
  const names = page.locator('[data-testid^="ai-prov-name-"]');
  await expect(names.first()).toContainText("1.");
  const first = (await names.first().textContent()) ?? "";
  await page.getByTestId("ai-prov-down-gemini").click();
  await expect(names.first()).not.toHaveText(first);
  await page.getByTestId("ai-prov-up-gemini").click();
  await expect(names.first()).toHaveText(first);

  // Save, then test the connection (one call, user click only).
  await page.getByTestId("ai-save").click();
  await page.getByTestId("ai-prov-test-gemini").click();
  await expect(page.getByTestId("ai-prov-result-gemini")).toContainText("It works");

  // The assistant names the provider that answered.
  await page.evaluate(() => {
    window.history.pushState({}, "", "/assistant");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.getByTestId("ai-input").fill("how much do customers owe");
  await page.getByTestId("ai-send").click();
  await expect(page.getByTestId("ai-answered-by").first()).toContainText("Answered by");
});

test("hosted providers: removing the key switches the test button off again", async ({ page }) => {
  await openApp(page, "en", "/settings/ai");
  await page.getByTestId("ai-provider").selectOption("router");
  await page.getByTestId("ai-prov-key-groq").fill("gsk-test-key-0123456789abcdef");
  await page.getByTestId("ai-prov-key-save-groq").click();
  await expect(page.getByTestId("ai-prov-test-groq")).toBeEnabled();
  await page.getByTestId("ai-prov-key-remove-groq").click();
  await expect(page.getByTestId("ai-prov-test-groq")).toBeDisabled();
  await expect(page.getByTestId("ai-prov-key-status-groq")).toContainText("No key yet");
});
