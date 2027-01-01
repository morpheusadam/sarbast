import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { ACCOUNT_FILE, STORAGE_STATE } from "./global-setup";

const account = () =>
  JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) as { email: string; password: string; company: string };

/** The shell is up and the sidebar shows the company name, which core.system.hello read from the real backend. */
async function expectShell(page: Page): Promise<void> {
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  await expect(page.getByRole("link", { name: account().company })).toBeVisible();
}

test.describe("signed in (saved session)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("the shell renders from the real backend, without the login gate", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expectShell(page);
    await expect(page.getByRole("heading", { name: "Sign in to Zmeryar Desktop" })).toHaveCount(0);
  });
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the gate asks for a login, rejects a wrong password, then lets the user in", async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem("sarbast.locale", "en");
      } catch {
        /* storage blocked */
      }
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sign in to Zmeryar Desktop" })).toBeVisible();

    await page.getByLabel("Email").fill(account().email);
    await page.getByLabel("Password", { exact: true }).fill("not-the-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("The user name, email or password is not right.");

    await page.getByLabel("Password", { exact: true }).fill(account().password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expectShell(page);
  });
});
