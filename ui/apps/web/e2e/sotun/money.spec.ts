import { expect, test } from "@playwright/test";
import { pick } from "../helpers";
import { STORAGE_STATE } from "./global-setup";
import { cap, party, till } from "./seed";

test.describe("money (real backend)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("a receipt posted on the backend shows on the money screen", async ({ page }) => {
    const api = page.request;
    const box = await till(api, "E2E till", "IQD", "TILL-7");
    const buyer = await party(api, "E2E Customer", "customer");
    const done = (await cap(api, "sb_money.payment.save", {
      kind: "receipt",
      party_id: buyer,
      account_id: box,
      date: "2026-06-01",
      amount_minor: "75000",
      method: "cash",
      reference: "E2E-REF",
    })) as { number: string };
    expect(done.number).toMatch(/^R-/);

    await page.goto("/money");
    await expect(page.getByRole("heading", { name: "Money in & out" })).toBeVisible();
    const cards = page.getByTestId("money-accounts");
    await expect(cards).toContainText("E2E till");
    await expect(cards).toContainText("TILL-7");
    const table = page.getByTestId("money-table");
    const row = table.getByRole("row").filter({ hasText: done.number });
    await expect(row).toContainText("E2E Customer");
    await expect(row).toContainText("75,000");
  });

  test("a currency exchange on the screen posts and shows the position", async ({ page }) => {
    const api = page.request;
    await till(api, "FX dinar box", "IQD");
    await till(api, "FX dollar box", "USD");

    await page.goto("/money");
    await page.getByTestId("money-transfer").click();
    for (const [id, name] of [
      ["transfer-from", "FX dinar box"],
      ["transfer-to", "FX dollar box"],
    ] as const) {
      await pick(page.getByTestId(id), name);
    }
    await page.getByTestId("transfer-amount").fill("150000");
    await page.getByTestId("transfer-to-amount").fill("100");
    await page.getByTestId("transfer-form").getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("transfer-form")).toBeHidden();
    await expect(page.getByTestId("money-position")).toContainText("150,000");
    await expect(page.getByTestId("money-received").first()).toBeVisible();
  });
});
