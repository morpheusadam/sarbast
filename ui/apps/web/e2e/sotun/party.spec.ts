import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";

/** Contacts against the real backend: create one, land on its statement, find it in the list. */
test.use({ storageState: STORAGE_STATE });

test("a new contact is saved by the backend and opens its statement", async ({ page }) => {
  const name = `E2E Contact ${Date.now()}`;
  await page.goto("/contacts");
  await page.getByTestId("contact-new").click();
  const dialog = page.getByTestId("contact-dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("City").fill("Erbil");
  await dialog.getByRole("button", { name: /^Save(?! and)/ }).click();
  // the toast text wraps the name in bidi isolates, so match its parts
  await expect(page.getByRole("region", { name: "Notifications" })).toContainText("added.");
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

  await page.goto("/contacts");
  await expect(page.getByRole("row").filter({ hasText: name })).toContainText(/C-\d{4}/);
});

test("a taken name is refused under the name field", async ({ page }) => {
  const name = `E2E Twin ${Date.now()}`;
  for (const attempt of [name, name.toUpperCase()]) {
    await page.goto("/contacts");
    await page.getByTestId("contact-new").click();
    const dialog = page.getByTestId("contact-dialog");
    await dialog.getByLabel("Name", { exact: true }).fill(attempt);
    await dialog.getByRole("button", { name: /^Save(?! and)/ }).click();
    if (attempt === name) await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/);
  }
  const dialog = page.getByTestId("contact-dialog");
  await expect(dialog).toContainText("A contact with this name already exists.");
  await expect(page).toHaveURL(/\/contacts$/);
});

test("a contact is edited, hidden and deleted, against the real backend", async ({ page }) => {
  const name = `E2E Edit ${Date.now()}`;
  await page.goto("/contacts");
  await page.getByTestId("contact-new").click();
  const dialog = page.getByTestId("contact-dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: /^Save(?! and)/ }).click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/);

  await page.getByRole("tab", { name: "Info" }).click();
  await page.getByRole("button", { name: "Edit contact" }).click();
  await dialog.getByLabel(/Phone .?2/).fill("0750 111 2233");
  await dialog.getByLabel("Group").fill("Bazaar");
  await dialog.getByRole("button", { name: /^Save(?! and)/ }).click();
  await expect(dialog).toBeHidden();
  // the program log keeps what the field was and what it became
  await page.goto("/audit");
  await expect(page.getByTestId("audit-table")).toContainText("Bazaar");
  await page.goBack();
  await page.reload();
  await page.getByRole("tab", { name: "Info" }).click();
  await expect(page.getByRole("tabpanel", { name: "Info" }).getByText("Bazaar")).toBeVisible();

  await page.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(page.getByRole("button", { name: "Show again" })).toBeVisible();
  await page.getByRole("button", { name: "Delete contact" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete contact" }).click();
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(0);
});
