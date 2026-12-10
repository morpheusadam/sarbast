import { beforeAll, describe, expect, it } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import type { SotunTransport } from "./transport";

/** Find a record by one field, or create it (other live files may have seeded it already). */
async function ensure(
  t: SotunTransport,
  app: string,
  model: string,
  key: string,
  fields: Record<string, unknown>,
): Promise<string> {
  const crud = t.api.crud(app, model);
  const found = await crud.list({ filter: { [key]: fields[key] }, limit: 1 });
  if (found.items[0]) return found.items[0].id;
  return (await crud.create(fields)).id;
}

async function value<T>(p: Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value as T;
}

const KEYS: [string, string][] = [
  ["cash", "asset"],
  ["ar", "asset"],
  ["ap", "liability"],
];

describe("gold, against a real sarbast-server", () => {
  let t: SotunTransport;
  let wholesaler: string;
  let customer: string;
  const run = Date.now().toString(36);

  beforeAll(async () => {
    t = await loggedInTransport();
    const iqd = await ensure(t, "ledger", "unit", "code", {
      code: "IQD",
      name: "Iraqi dinar",
      kind: "currency",
      scale: 0,
    });
    for (const [i, [key, type]] of KEYS.entries()) {
      await ensure(t, "ledger", "account", "system_key", {
        code: `GL${110 + i}`,
        name: key,
        type,
        system_key: key,
        unit: iqd,
      });
    }
    await ensure(t, "ledger", "period", "code", {
      code: "2026",
      start_date: "2026-01-01",
      end_date: "2026-12-31",
      state: "open",
    });
    for (const [key, prefix] of [
      ["gold_sale", "GS-"],
      ["gold_wholesale", "GW-"],
      ["gold_fixing", "GF-"],
    ]) {
      await ensure(t, "setup", "number_series", "key", { key, prefix, next: 1, padding: 6 });
    }
    const company = t.api.crud("setup", "company");
    const found = (await company.list({ limit: 1 })).items[0];
    if (!found) await company.create({ name: "Live gold shop", base_unit: iqd });
    else if (!found.base_unit) await company.update(found.id, found.version, { base_unit: iqd });
    wholesaler = await ensure(t, "party", "party", "code", {
      code: "LIVE-GW1",
      name: "Live wholesaler",
      kind: "supplier",
    });
    customer = await ensure(t, "party", "party", "code", {
      code: "LIVE-GC1",
      name: "Live gold buyer",
      kind: "customer",
    });
  });

  it("answers module_disabled until the gold switch is on", async () => {
    const flags = t.api.crud("setup", "module_flag");
    const flag = (await flags.list({ filter: { key: "gold" }, limit: 1 })).items[0];
    if (!flag?.enabled) {
      expect(await t.call("gold.dashboard", {})).toMatchObject({
        ok: false,
        error: { code: "module_disabled" },
      });
    }
    if (!flag) await flags.create({ key: "gold", enabled: true });
    else if (!flag.enabled) await flags.update(flag.id, flag.version, { enabled: true });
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
    await ensure(t, "setup", "number_series", "key", { key: "journal", prefix: "J-", next: 1, padding: 6 });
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
