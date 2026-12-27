import { beforeAll, describe, expect, it } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import { party, value } from "../live/seed.ts";
import type { SotunTransport } from "./transport";

describe("gold, against a real sarbast-server", () => {
  let t: SotunTransport;
  let wholesaler: string;
  let customer: string;
  const run = Date.now().toString(36);

  beforeAll(async () => {
    t = await loggedInTransport();
    wholesaler = await party(t, "Live wholesaler", "supplier");
    customer = await party(t, "Live gold buyer", "customer");
  });

  it("answers the gold dashboard", async () => {
    const dash = await value<{ stock_by_karat: unknown[] }>(t.call("gold.dashboard", {}));
    expect(Array.isArray(dash.stock_by_karat)).toBe(true);
  });

  it("saves today's rates and refuses buy above sell", async () => {
    expect(
      await value(
        t.call("gold.rate.set", {
          karats: [{ karat: 21, buy_minor: "95000", sell_minor: "100000" }],
        }),
      ),
    ).toMatchObject({ ok: true });
    const today = await value<{
      karats: { karat: number; sell: { minor: string } }[];
    }>(t.call("gold.rate.today", {}));
    expect(today.karats.find((k) => k.karat === 21)?.sell.minor).toBe("100000");
    const bad = await t.call("gold.rate.set", {
      karats: [{ karat: 21, buy_minor: "110000", sell_minor: "100000" }],
    });
    expect(bad).toMatchObject({
      ok: false,
      error: { code: "gold.rate.buy_above_sell" },
    });
  });

  it("sells a tagged piece at the counter and books metal from a wholesaler", async () => {
    expect(
      await value(
        t.call("gold.wholesale.tx", {
          party_id: wholesaler,
          direction: "receive",
          weight: "100",
          karat: 18,
          wage_minor: "0",
          note: "live",
        }),
      ),
    ).toMatchObject({ ok: true });
    await value(
      t.call("gold.tag.intake", {
        party_id: null,
        rows: [
          {
            tag: `LIVE-${run}`,
            name: "Live ring",
            category: "",
            karat: 21,
            weight: "10",
            wage_mode: "fixed",
            wage_minor: "0",
            stone_minor: "0",
          },
        ],
        note: "",
      }),
    );
    const listed = await value<{ id: string; tag: string }[]>(t.call("gold.tag.list", {}));
    const tag = listed.find((x) => x.tag === `LIVE-${run}`)?.id ?? "";
    const done = await value<{ id: string; number: string }>(
      t.call("gold.counter.complete", {
        party_id: customer,
        lines: [
          {
            tag_id: tag,
            weight: "10",
            karat: 21,
            rate_minor: "100000",
            wage_minor: "50000",
            stone_minor: "0",
            discount_minor: "0",
          },
        ],
        trade_ins: [],
        payments: [{ method: "cash", amount_minor: "1050000" }],
      }),
    );
    expect(done.number).toBeTruthy();
    const tags = await value<{ id: string; status: string }[]>(t.call("gold.tag.list", {}));
    expect(tags.find((x) => x.id === tag)?.status).toBe("sold");
    const list = await value<{ id: string; gold_21: string }[]>(t.call("gold.wholesale.list", {}));
    expect(list.find((w) => w.id === wholesaler)?.gold_21).toMatch(/^-/);
    const bal = await value<{ karat: number; weight: string }[]>(
      t.call("gold.party.balance", { party_id: wholesaler }),
    );
    expect(bal[0]?.karat).toBe(21);
  });

  it("refuses direct writes of gold sales", async () => {
    await expect(t.api.crud("gold", "sale").create({ number: "X" })).rejects.toMatchObject({
      envelope: { code: "forbidden" },
    });
  });
});
