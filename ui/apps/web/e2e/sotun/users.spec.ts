import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ACCOUNT_FILE, STORAGE_STATE } from "./global-setup";

const account = () => JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) as { slug: string; company: string };

test("invite a user, set their access, they change their password", async ({ browser, baseURL }) => {
  const email = `invitee-${Date.now()}@example.test`;
  const first = "first-pass-for-e2e-1";
  const second = "second-pass-for-e2e-2";

  const owner = await (await browser.newContext({ storageState: STORAGE_STATE, baseURL })).newPage();
  await owner.goto("/settings/users");
  await owner.getByLabel("Their email").fill(email);
  await owner.getByRole("button", { name: "Create invite code" }).click();
  const code = await owner.getByLabel("Invite code").inputValue();
  expect(code.length).toBeGreaterThan(20);

  // same stored language as the owner, without the session
  const ctx = await browser.newContext({ storageState: STORAGE_STATE, baseURL });
  await ctx.clearCookies();
  const invitee = await ctx.newPage();
  await invitee.goto("/");
  await invitee.getByRole("button", { name: "New here? Create an account" }).click();
  await invitee.getByLabel("Your name").fill("Invitee");
  await invitee.getByLabel("Email").fill(email);
  await invitee.getByLabel("Password", { exact: true }).fill(first);
  await invitee.getByTestId("invite-open").click();
  await invitee.getByLabel("Invite code").fill(code);
  await invitee.getByRole("button", { name: "Create account" }).click();
  await expect(invitee.getByText(account().company).first()).toBeVisible();

  await invitee.goto("/settings/account");
  await invitee.getByLabel("Current password", { exact: true }).fill("not-the-password");
  await invitee.getByLabel("New password", { exact: true }).fill(second);
  await invitee.getByLabel("New password again").fill(second);
  await invitee.getByRole("button", { name: "Change password" }).click();
  await expect(invitee.getByText("The current password is not right.")).toBeVisible();
  await invitee.getByLabel("Current password", { exact: true }).fill(first);
  await invitee.getByRole("button", { name: "Change password" }).click();
  await expect(invitee.getByText("Password changed.", { exact: false }).first()).toBeVisible();

  await owner.reload();
  await owner.getByTestId("users-table").getByRole("button", { name: "Invitee" }).click();
  const panel = owner.getByTestId("user-panel");
  await panel.getByLabel("Stock").selectOption("stock.viewer");
  await panel.getByTestId("save-access").click();
  await expect(panel.getByLabel("Stock")).toHaveValue("stock.viewer");
  await owner.reload();
  await owner.getByTestId("users-table").getByRole("button", { name: "Invitee" }).click();
  await expect(owner.getByTestId("user-panel").getByLabel("Stock")).toHaveValue("stock.viewer");
});
