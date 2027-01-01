import { describe, expect, it } from "vitest";
import { runShopDemo, shopDemo, shopDemoSteps, shopDemoYearStart } from "./shop-demo";

/** A server that keeps what was made, replays documents by their key and can fail once. */
function server(failAt: number) {
  const made: Record<string, Record<string, unknown>[]> = {
    "core.warehouse.save": [],
    "core.item.create": [],
    "core.party.create": [],
    "core.money.account_save": [],
  };
  const documents = new Map<string, { id: string }>();
  const cashBox = { id: "cash", kind: "cash", balance: { unit: "IRT" } };
  let calls = 0;
  const call = async (id: string, input: Record<string, unknown>, key: string): Promise<unknown> => {
    calls += 1;
    if (calls === failAt) throw new Error("lost connection");
    const list = (of: string) => made[of] ?? [];
    if (id === "core.warehouse.list")
      return [{ id: "main", name: "انبار", is_default: true }, ...list("core.warehouse.save")];
    if (id === "core.item.list") return list("core.item.create");
    if (id === "core.party.list") return list("core.party.create");
    if (id === "core.money.accounts")
      return [cashBox, ...list("core.money.account_save").map((a) => ({ ...a, balance: { unit: "IRT" } }))];
    if (id === "core.rate.set") return {};
    const rows = made[id];
    if (rows) {
      const row = { ...input, id: `${id}:${rows.length}` };
      rows.push(row);
      return row;
    }
    const had = documents.get(key);
    if (had) return had;
    const doc = { id: `doc:${documents.size}` };
    documents.set(key, doc);
    return doc;
  };
  return { call, made, documents, calls: () => calls };
}

const fill = (s: ReturnType<typeof server>) =>
  runShopDemo(shopDemo("2026-03-01", "IRT", 0), "shop-sample:demo", s.call);

describe("the sample shop on a server", () => {
  it("finishes after a failed call without making anything twice", async () => {
    const whole = server(0);
    await fill(whole);
    expect(whole.made["core.money.account_save"]).toHaveLength(1);
    expect(shopDemoSteps("2026-03-01", "IRT", 0)).toBe(whole.calls());

    for (const failAt of [30, 150, 400]) {
      const broken = server(failAt);
      await expect(fill(broken)).rejects.toThrow("lost connection");
      await fill(broken);
      for (const [id, rows] of Object.entries(whole.made)) expect(broken.made[id], id).toHaveLength(rows.length);
      expect(broken.documents.size).toBe(whole.documents.size);
    }
  });
});

describe("the sample shop's fiscal year", () => {
  it("holds every document, also on the first day of a calendar year", async () => {
    for (const today of ["2027-01-01", "2027-03-22", "2026-12-31", "2028-02-29"]) {
      const start = shopDemoYearStart(today);
      const year = Number(today.slice(0, 4)) - (start > today.slice(5) ? 1 : 0);
      const dates: string[] = [];
      const s = server(0);
      await runShopDemo(shopDemo(today, "IRT", 0), "shop-sample:demo", (id, input, key) => {
        if (typeof input.date === "string") dates.push(input.date);
        return s.call(id, input, key);
      });
      expect(dates.length).toBeGreaterThan(50);
      expect(dates.filter((d) => d < `${year}-${start}` || d > today)).toEqual([]);
    }
  });
});

describe("the sample shop's prices", () => {
  // goods bought at no cost leave the profit report warning about its own sample
  it.each([
    ["IRT", 0],
    ["IQD", 0],
    ["USD", 2],
  ])("gives every good a price and a cost in %s", async (base, scale) => {
    const s = server(0);
    await runShopDemo(shopDemo("2026-06-01", base, scale), "shop-sample:prices", s.call);
    const goods = s.made["core.item.create"] ?? [];
    expect(goods.length).toBeGreaterThan(50);
    for (const item of goods) {
      expect(BigInt(item.cost_minor as string), String(item.name)).toBeGreaterThan(0n);
      expect(BigInt(item.price_minor as string), String(item.name)).toBeGreaterThan(0n);
    }
  });
});
