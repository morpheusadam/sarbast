import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ACCOUNT_FILE, STORAGE_STATE } from "./global-setup";

const account = () => JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) as { slug: string; company: string };

test.describe("setup, desk and settings screens against the real backend", () => {
  test.use({ storageState: STORAGE_STATE });

  test("home greets the user with the business date", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("home-greeting")).toBeVisible();
    await expect(page.getByTestId("home-date")).toBeVisible();
  });

  test("the dashboard shows its figures", async ({ page }) => {
    await page.goto("/dashboard");
    // new books show the first-run list instead of the figures
    await expect(
      page
        .getByTestId("dashboard-kpis")
        .or(page.getByRole("heading", { name: "Get started" }))
        .first(),
    ).toBeVisible();
  });

  test("the inbox loads", async ({ page }) => {
    await page.goto("/inbox");
    await expect(page.getByTestId("inbox-list").or(page.getByText("Nothing waiting. All clear."))).toBeVisible();
  });

  test("settings show the company and the owner", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByLabel("Company name")).toHaveValue(account().company);
    await page.goto("/settings/users");
    await expect(page.getByTestId("users-table")).toContainText("Owner");
    await page.goto("/settings/devices");
    await expect(page.getByText("This device")).toBeVisible();
  });

  test("back up now downloads the workspace", async ({ page }) => {
    await page.goto("/settings/backup");
    const download = page.waitForEvent("download");
    await page.getByTestId("backup-now").click();
    expect((await download).suggestedFilename()).toMatch(/^sarbast-backup-.*\d{4}-\d{2}-\d{2}\.ndjson$/);
  });

  test("a downloaded backup is checked and refused over a workspace with data", async ({ page }) => {
    await page.goto("/settings/backup");
    const download = page.waitForEvent("download");
    await page.getByTestId("backup-now").click();
    const file = await (await download).path();
    await page.getByTestId("restore-file").setInputFiles({
      name: "backup.ndjson",
      mimeType: "application/x-ndjson",
      buffer: readFileSync(file),
    });
    // A restore only goes into an empty workspace; the server tests cover that side.
    await expect(page.getByTestId("restore-checksum")).toBeVisible();
    await expect(page.getByTestId("restore-not-empty")).toBeVisible();
    await expect(page.getByTestId("restore-confirm")).toBeDisabled();
  });
});
