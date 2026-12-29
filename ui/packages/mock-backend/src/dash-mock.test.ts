import type { ShopDashboard } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const now = () => new Date("2026-12-29T09:00:00Z");
const shop = () => new MockTransport({ edition: "inventory", demo: "shop", latencyMs: 0, now });
async function home(t: MockTransport): Promise<ShopDashboard> {
  const input = { from: "2026-12-22", to: "2026-12-29", calendar: "jalali" };
  const answer = await t.call("core.dashboard.shop", input);
  if (!answer.ok) throw new Error(answer.error.code);
  return answer.value as ShopDashboard;
}

describe("the sample shop and its home", () => {
  it("fills a household goods shop with six months of work", async () => {
    const d = await home(shop());
    expect(d.counts).toMatchObject({ items: 60, warehouses: 3, customers: 30 });
    expect(Number(d.counts.invoices)).toBeGreaterThan(200);
    expect(BigInt(d.sales!.amount.minor)).toBeGreaterThan(0n);
    expect(d.months).toHaveLength(6);
    expect(d.months!.every((m) => BigInt(m.sales!.minor) > 0n)).toBe(true);
    expect(d.debts!.count).toBeGreaterThan(0);
    expect(d.low_stock!.count).toBeGreaterThan(0);
    expect(BigInt(d.cash!.amount.minor)).toBeGreaterThan(0n);
    expect(d.stock!.rows).toHaveLength(3);
  });

  it("is the same shop every time", async () => {
    expect(await home(shop())).toEqual(await home(shop()));
  });

  it("starts Persian months where the Persian calendar says", async () => {
    const d = await home(shop());
    expect(d.month!.from).toBe("2026-12-22");
    expect(d.month!.last_from).toBe("2026-11-22");
  });
});
