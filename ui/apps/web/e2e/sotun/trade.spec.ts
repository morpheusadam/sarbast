import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";
import { cap, party } from "./seed";

test.describe("trade (real backend)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("a sale entered on the screen takes the stock out, and its void puts it back", async ({ page }) => {
    const api = page.request;
    const stamp = Date.now();
    const supplier = await party(api, "E2E Supplier", "supplier");
    const buyer = await party(api, "E2E Trade buyer", "customer");
    const item = (
      await cap<{ id: string }>(api, "sb_stock.item.create", {
        name: `E2E Goods ${stamp}`,
        code: `E2E-G${stamp}`,
        unit: "piece",
        price_minor: "1500",
      })
    ).id;
    const onHand = async () =>
      (await cap<{ id: string; on_hand: string }[]>(api, "sb_stock.item.list", {})).find((i) => i.id === item)?.on_hand;
    const balance = async () =>
      (await cap<{ id: string; balance: { minor: string } }[]>(api, "sb_party.party.list", { kind: "all" })).find(
        (p) => p.id === buyer,
      )?.balance.minor;

    // stock arrives with a purchase posted on the backend
    await cap(api, "sb_trade.invoice.save", {
      kind: "purchase",
      party_id: supplier,
      date: "2026-07-01",
      due_date: "2026-07-01",
      lines: [{ item_id: item, qty: "10", unit_price_minor: "1000", discount_minor: "0" }],
      notes: "",
      post: true,
    });
    expect(await onHand()).toBe("10");
    const before = BigInt((await balance()) ?? "0");

    // the sale is entered and posted on the screen
    await page.goto("/sales/new");
    await page.getByTestId("invoice-party").fill("E2E Trade buyer");
    // the search is on the server: Enter only once it has answered
    await expect(page.getByRole("option", { name: /E2E Trade buyer/ })).toBeVisible();
    await page.getByTestId("invoice-party").press("Enter");
    // Enter during a running search picks the buyer when the answer comes; the list closes with the pick
    await expect(page.getByRole("option", { name: /E2E Trade buyer/ })).toHaveCount(0);
    await page.getByTestId("line-item-0").fill(`E2E-G${stamp}`);
    await page.getByTestId("line-item-0").press("Enter");
    await page.getByTestId("line-qty-0").fill("3");
    await expect(page.getByTestId("invoice-total")).not.toBeEmpty();
    await page.getByTestId("invoice-post").click();
    await page.getByTestId("invoice-post-confirm").click();
    await expect(page).toHaveURL(/\/sales\/[^/]+$/);
    await expect(page.getByTestId("invoice-void")).toBeVisible();
    expect(await onHand()).toBe("7");
    expect(BigInt((await balance()) ?? "0") - before).toBe(4500n);

    await page.goto("/sales");
    await expect(
      page.getByTestId("invoice-table").getByRole("row").filter({ hasText: "E2E Trade buyer" }).first(),
    ).toBeVisible();
    await page.goBack();

    // one of the three comes back, then the return itself is voided
    const sale = page.url();
    await page.getByTestId("invoice-return").click();
    await page.getByTestId("return-qty-0").fill("1");
    await page.getByTestId("return-confirm").click();
    await expect(page.getByTestId("invoice-return-of")).toBeVisible();
    expect(await onHand()).toBe("8");
    expect(BigInt((await balance()) ?? "0") - before).toBe(3000n);
    await page.getByTestId("invoice-void").click();
    await page.getByTestId("invoice-void-dialog-reason").fill("wrong entry");
    await page.getByRole("dialog").locator('button[type="submit"]').click();
    await expect(page.getByTestId("invoice-void")).toHaveCount(0);
    expect(await onHand()).toBe("7");

    // back to proforma and final again: stock and balance follow
    await page.goto(sale);
    await page.getByTestId("invoice-to-proforma").click();
    await page.getByTestId("invoice-to-proforma-confirm").click();
    await expect(page.getByTestId("invoice-make-final")).toBeVisible();
    expect(await onHand()).toBe("10");
    await page.getByTestId("invoice-make-final").click();
    await expect(page.getByTestId("invoice-to-proforma")).toBeVisible();
    expect(await onHand()).toBe("7");
    expect(BigInt((await balance()) ?? "0") - before).toBe(4500n);

    // voiding it puts the stock and the balance back
    await page.getByTestId("invoice-void").click();
    await page.getByTestId("invoice-void-dialog-reason").fill("wrong entry");
    await page.getByRole("dialog").locator('button[type="submit"]').click();
    await expect(page.getByTestId("invoice-void")).toHaveCount(0);
    expect(await onHand()).toBe("10");
    expect(BigInt((await balance()) ?? "0")).toBe(before);
  });
});
