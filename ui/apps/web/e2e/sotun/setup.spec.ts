import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ACCOUNT_FILE, STORAGE_STATE } from "./global-setup";

const account = () => JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) as { slug: string; company: string };
const headers = { "x-sotun": "1", "content-type": "application/json" };

test.describe("setup, desk and settings screens against the real backend", () => {
  test.use({ storageState: STORAGE_STATE });

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: STORAGE_STATE, baseURL: test.info().project.use.baseURL });
    // The company keeps the workspace name, so the sidebar link the smoke spec looks for does not change.
    const r = await ctx.request.post(`/api/v1/t/${account().slug}/cap/sb_setup.setup.complete`, {
      data: {
        company: { name: account().company, legal_name: "", tax_id: "", phone: "", address: "", city: "Erbil" },
        profile: {
          preset: "krg",
          currency: "IQD",
          second_currency: "USD",
          calendar: "gregorian",
          weight_unit: "gram",
          mithqal_grams: "4.608",
          rounding_minor: "250",
          tax_rate_pct: "0",
        },
        gold: false,
      },
      headers,
    });
    expect(r.ok(), `setup.complete -> ${r.status()} ${await r.text()}`).toBe(true);
    await ctx.close();
  });

  test("home greets the user with the business date", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("home-greeting")).toBeVisible();
    await expect(page.getByTestId("home-date")).toBeVisible();
  });

  test("the dashboard shows its figures", async ({ page }) => {
    await page.goto("/dashboard");
    // new books show the first-run list instead of the figures
    await expect(
      page.getByTestId("dashboard-kpis").or(page.getByRole("heading", { name: "Get started" })),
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
    expect((await download).suggestedFilename()).toMatch(/^sarbast-backup-\d{4}-\d{2}-\d{2}\.ndjson$/);
  });

  test("a downloaded backup can be restored", async ({ page }) => {
    await page.goto("/settings/backup");
    const download = page.waitForEvent("download");
    await page.getByTestId("backup-now").click();
    const file = await (await download).path();
    await page.getByTestId("restore-file").setInputFiles({
      name: "backup.ndjson",
      mimeType: "application/x-ndjson",
      buffer: readFileSync(file),
    });
    const previous = page.waitForEvent("download");
    await page.getByTestId("restore-confirm").click();
    expect((await previous).suggestedFilename()).toMatch(/^sarbast-before-restore-/);
    await expect(page.getByText("Backup restored").first()).toBeVisible();
  });
});
