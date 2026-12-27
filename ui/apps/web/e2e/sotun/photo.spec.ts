import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";

/** A contact's picture against the real backend: from a file, from the camera, and removed. */
test.use({
  storageState: STORAGE_STATE,
  permissions: ["camera"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("a contact picture is picked, shown, retaken with the camera and removed", async ({ page }) => {
  const name = `E2E Photo ${Date.now()}`;
  await page.goto("/contacts");
  await page.getByTestId("contact-new").click();
  const dialog = page.getByTestId("contact-dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: /^Save(?! and)/ }).click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/);

  await page.getByRole("tab", { name: "Info" }).click();
  const field = page.getByTestId("photo-field");
  await field.getByTestId("photo-file").setInputFiles({ name: "face.png", mimeType: "image/png", buffer: PNG });
  const picture = field.getByRole("img", { name });
  await expect(picture).toHaveAttribute("src", /^data:image\/jpeg;base64,/);

  await page.reload();
  await page.getByRole("tab", { name: "Info" }).click();
  await field.getByRole("button", { name: "View picture" }).click();
  await expect(page.getByRole("dialog", { name }).getByRole("img", { name })).toBeVisible();
  await page.keyboard.press("Escape");

  const before = await picture.getAttribute("src");
  await field.getByRole("button", { name: "Camera" }).click();
  await page.getByRole("button", { name: "Take picture" }).click();
  await expect(picture).not.toHaveAttribute("src", before ?? "");

  await field.getByRole("button", { name: "Remove picture" }).click();
  await expect(field.getByText("No picture")).toBeVisible();
});
