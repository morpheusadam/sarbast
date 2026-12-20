import { readFile } from "node:fs/promises";
import { type Download, expect, test } from "@playwright/test";
import { openApp } from "./helpers";

async function readDownload(download: Download): Promise<string> {
  const path = await download.path();
  if (!path) throw new Error("the download has no file");
  return readFile(path, "utf8");
}

/** Manual backup gives one file with a closing checksum line; picking it shows the dry-run report. */
test("manual backup downloads one file, and restore shows the dry run before anything changes", async ({ page }) => {
  await openApp(page, "en", "/settings/backup");
  await expect(page.getByTestId("backup-now")).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("backup-now").click()]);
  const text = await readDownload(download);
  const lines = text.trim().split("\n");
  expect(lines[0] ?? "").toContain("sotun-backup/1");
  const meta = JSON.parse(lines[lines.length - 1] ?? "");
  expect(meta.table).toBe("_backup_meta");
  expect(String(meta.row.sha256).length).toBeGreaterThan(0);

  await page.getByTestId("restore-file").setInputFiles({
    name: download.suggestedFilename(),
    mimeType: "application/x-ndjson",
    buffer: Buffer.from(text, "utf8"),
  });
  await expect(page.getByTestId("restore-report")).toBeVisible();
  await expect(page.getByTestId("restore-checksum")).toBeVisible();
  // nothing is restored until the word is typed
  await expect(page.getByTestId("restore-confirm")).toBeDisabled();
  await page.getByTestId("restore-word").fill("RESTORE");
  await expect(page.getByTestId("restore-confirm")).toBeEnabled();
  await page.getByTestId("restore-word").fill("restor");
  await expect(page.getByTestId("restore-confirm")).toBeDisabled();
});

/** A changed file is refused by the dry run. */
test("a tampered backup file is refused in the restore dialog", async ({ page }) => {
  await openApp(page, "en", "/settings/backup");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("backup-now").click()]);
  const text = await readDownload(download);
  const lines = text.trim().split("\n");
  lines.splice(1, 1);
  await page.getByTestId("restore-file").setInputFiles({
    name: "tampered.ndjson",
    mimeType: "application/x-ndjson",
    buffer: Buffer.from(`${lines.join("\n")}\n`, "utf8"),
  });
  await expect(page.getByTestId("restore-confirm")).toBeDisabled();
  await expect(page.getByTestId("restore-checksum")).toHaveCount(0);
});
