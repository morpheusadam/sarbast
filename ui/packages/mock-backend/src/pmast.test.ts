import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });

async function ok<T>(p: Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as T;
}

describe("pMast master data round trips", () => {
  it("keeps metal, kind, type and the hide-in-split flag of a coin", async () => {
    const mt = t();
    const { id } = await ok<{ id: string }>(
      mt.call("gold.coin.save", {
        name: "Test bar",
        weight: "10",
        purity: "999",
        buy_minor: "1000",
        sell_minor: "1100",
        metal: "platinum",
        kind: "bar",
        coin_type: "half",
        hide_in_split: true,
      }),
    );
    const list = await ok<{ id: string; metal: string; kind: string; coin_type: string; hide_in_split: boolean }[]>(
      mt.call("gold.coin.list", {}),
    );
    expect(list.find((c) => c.id === id)).toMatchObject({
      metal: "platinum",
      kind: "bar",
      coin_type: "half",
      hide_in_split: true,
    });
  });
  it("defaults a new coin to a gold coin", async () => {
    const mt = t();
    const { id } = await ok<{ id: string }>(
      mt.call("gold.coin.save", { name: "Plain", weight: "8", purity: "900", buy_minor: "1", sell_minor: "2" }),
    );
    const list = await ok<{ id: string; metal: string; kind: string }[]>(mt.call("gold.coin.list", {}));
    expect(list.find((c) => c.id === id)).toMatchObject({ metal: "gold", kind: "coin" });
  });
  it("keeps the currency of a stone kind and the extras of a stone document", async () => {
    const mt = t();
    const { id } = await ok<{ id: string }>(
      mt.call("gold.stone.save", { name: "Ruby", buy_minor: "10", sell_minor: "20", currency: "USD" }),
    );
    const stones = await ok<{ id: string; currency: string }[]>(mt.call("gold.stone.list", {}));
    expect(stones.find((s) => s.id === id)?.currency).toBe("USD");
    await ok(
      mt.call("gold.stone.move", {
        side: "opening",
        stone_id: id,
        carats: "2",
        count: 3,
        size: "4mm",
        color: "red",
        cut: "oval",
        weight_effect: "counts",
        setting_fee_minor: "500",
      }),
    );
    const docs = await ok<Record<string, unknown>[]>(mt.call("gold.stone.history", {}));
    expect(docs[0]).toMatchObject({
      count: 3,
      size: "4mm",
      color: "red",
      cut: "oval",
      weight_effect: "counts",
      setting_fee_minor: "500",
    });
  });
  it("keeps the item-type fields of a making rule", async () => {
    const mt = t();
    const saved = await ok<{ id: string }>(
      mt.call("gold.making.save", {
        code: "PM1",
        name: "Ring",
        basis: "per_gram",
        amount_minor: "1000",
        percent: "0",
        adjust_percent: "0",
        note: "",
        work_kind: "cast",
        tax_code: "T-9",
        maker: "Ali",
        fixed_weight: "2.500",
        sale_wage_minor: "7000",
        hidden: true,
      }),
    );
    const rules = await ok<Record<string, unknown>[]>(mt.call("gold.making.list", {}));
    expect(rules.find((r) => r.id === saved.id)).toMatchObject({
      work_kind: "cast",
      tax_code: "T-9",
      maker: "Ali",
      fixed_weight: "2.500",
      sale_wage_minor: "7000",
      hidden: true,
    });
  });
});
