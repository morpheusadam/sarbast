// Zarnegar exam replay (E1-E36) on a FRESH tenant, compared with the answer key.
// Run: cd ui/packages/client-sotun && node live/exam-replay.ts   (exit 0 = every final matches or is a listed, explained gap)
// Env: SARBAST_SERVER_BIN skips the rebuild. Each event is isolated: a missing feature is logged, not fatal.
// Notes: gold.counter.complete and gold.tag.intake have no date input (server today), so only balances are compared.
import { boot } from "./exam-lib.ts";

type Row = { item: string; key: string; actual: string; status: string; note: string };
const rows: Row[] = [];
const log: string[] = [];
const D = (d: number) => `2027-03-${String(20 + d).padStart(2, "0")}`; // exam day 1..6
const M = (v: number | bigint) => String(v);

const ctx = await boot(process.env.EXAM_SUFFIX ?? "exreplay");
let exit = 0;
const Pm: Record<string, string> = {};
// EXAM_TRACE=Farhadi,Arya prints those parties' gold balance (21k grams, as the server gives it) after every event.
let lastCash = 0n;
let cashId = "";
const trace = async (name: string) => {
  if (process.env.EXAM_TRACE_CASH) {
    const a = (await ctx.try("sb_money.account.list", {})).v as { id: string; balance: { minor: string } }[];
    const c = BigInt(a.find((x) => x.id === cashId)?.balance?.minor ?? "0");
    if (c !== lastCash)
      log.push(`     cash ${c - lastCash >= 0n ? "+" : ""}${c - lastCash} after ${name.slice(0, 50)}`);
    lastCash = c;
  }

  for (const n of (process.env.EXAM_TRACE ?? "").split(",").filter(Boolean)) {
    if (!Pm[n]) continue;
    const r = JSON.stringify((await ctx.try("sb_gold.party.balance", { party_id: Pm[n] })).v);
    log.push(`     trace ${n} after ${name.slice(0, 40)}: ${r.slice(0, 120)}`);
  }
};
const ev = async (name: string, fn: () => Promise<unknown>) => {
  try {
    await fn();
    log.push(`ok   ${name}`);
  } catch (e) {
    log.push(`FAIL ${name}: ${String((e as Error).message ?? e).slice(-230)}`);
  }
  await trace(name);
};
try {
  await ctx.call("sb_setup.setup.complete", {
    company: { name: "Zarnegar" },
    profile: {
      preset: "iran",
      currency: "IRR",
      second_currency: "USD",
      calendar: "jalali",
      weight_unit: "gram",
      tax_rate_pct: "10",
      rounding_minor: 1,
      mithqal_grams: "4.608",
    },
    gold: true,
  });
  await ctx.call("sb_gold.settings.save", { karats: [18, 21, 24], default_wage_mode: "per_gram" });
  const gold750 = [105_000_000, 106_000_000, 104_000_000, 105_500_000, 107_000_000];
  for (let d = 1; d <= 5; d++) {
    const p = M(gold750[d - 1]!);
    await ctx
      .call("sb_gold.rate.set", {
        date: D(d),
        karats: [{ karat: 18, buy_minor: p, sell_minor: p }],
        metals: [],
        ounce_minor: "0",
      })
      .catch(() => 0);
  }

  const units = (await ctx.try("sb_ledger.unit.list", {})).v as { id: string; code: string }[] | undefined;
  const usd = (units ?? []).find((u) => u.code === "USD")?.id;
  const acct = async (name: string, kind: string, unit_id?: string) =>
    (await ctx.call("sb_money.account.save", { name, kind, ...(unit_id ? { unit_id } : {}) })) as { id: string };
  const cash = await acct("Cash IRR", "cash");
  cashId = cash.id;
  const cashUsd = await acct("Cash USD", "cash", usd);
  const melat = await acct("Melat", "bank");
  const melli = await acct("Melli", "bank");
  const party = async (name: string, kind: string) =>
    ((await ctx.call("sb_party.party.create", { name, kind })) as { id: string }).id;
  type PN =
    | "Rahimi"
    | "Moradi"
    | "Alfa"
    | "Parsezar"
    | "Negin"
    | "Karimi"
    | "Farhadi"
    | "Tavakoli"
    | "Salehi"
    | "Arya"
    | "Kimia"
    | "Naderi"
    | "Jalali";
  const P = Pm as Record<PN, string>;
  for (const [n, k] of [
    ["Rahimi", "supplier"],
    ["Moradi", "customer"],
    ["Alfa", "customer"],
    ["Parsezar", "supplier"],
    ["Negin", "supplier"],
    ["Karimi", "customer"],
    ["Farhadi", "supplier"],
    ["Tavakoli", "customer"],
    ["Salehi", "customer"],
    ["Jalali", "supplier"],
    ["Kimia", "customer"],
    ["Arya", "supplier"],
    ["Naderi", "customer"],
  ] as const)
    P[n] = await party(n, k);
  const lab = (await ctx.call("sb_gold.lab.save", { name: "Aria lab" }).catch(() => null)) as { id?: string } | null;

  const vch = (name: string, date: string, party_id: string, lines: Record<string, unknown>[]) =>
    ev(name, () => ctx.call("sb_gold.voucher.save", { party_id, date, note: name, lines }));
  const cheque = async (number: string) => {
    const l = (await ctx.call("sb_money.cheque.list", {})) as { id: string; number: string }[];
    const c = l.find((x) => x.number === number);
    if (!c) throw new Error(`cheque ${number} not found`);
    return c.id;
  };
  const tagId = async (t: string) => {
    const l = (await ctx.call("sb_gold.tag.list", {})) as { id: string; tag: string }[];
    const x = l.find((y) => y.tag === t);
    if (!x) throw new Error(`tag ${t} missing`);
    return x.id;
  };

  // ---------------- Openings (1 Dey) ----------------
  await ev("opening money + rial parties", () =>
    ctx.call("sb_ledger.opening.post", {
      date: D(1),
      lines: [
        { account_id: cash.id, amount_minor: "6000000000" },
        { account_id: melat.id, amount_minor: "9000000000" },
        { account_id: melli.id, amount_minor: "2000000000" },
        { party_id: P.Negin, side: "we_owe", amount_minor: "2000000000" },
        { party_id: P.Karimi, side: "owes_us", amount_minor: "150000000" },
      ],
    }),
  );
  await ev("opening USD cash 10000 + Alfa/Parsezar USD", () =>
    ctx.call("sb_ledger.opening.post", {
      date: D(1),
      lines: [
        { account_id: cashUsd.id, amount_minor: "1000000", base_minor: "10400000000" },
        { party_id: P.Alfa, side: "owes_us", unit: "USD", amount_minor: "400000", base_minor: "4160000000" },
        { party_id: P.Parsezar, side: "we_owe", unit: "USD", amount_minor: "250000", base_minor: "2600000000" },
      ],
    }),
  );
  await ev("opening gold (parties + made goods + ingots, 750 basis)", () =>
    ctx.call("sb_gold.opening.post", {
      lines: [
        { weight: "200", karat: 18, party_id: P.Rahimi, side: "we_owe" },
        { weight: "40", karat: 18, party_id: P.Moradi, side: "owes_us" },
        { weight: "400", karat: 18, note: "machine pattern" },
        { weight: "250", karat: 18, note: "Italian chain" },
        { weight: "100", karat: 18, note: "ingot 7101" },
        { weight: "148", karat: 18, note: "ingot 7102 (150 g at 740)" },
      ],
    }),
  );
  const coin = async (name: string, weight: string, buy: string, sell: string) =>
    (
      (await ctx.call("sb_gold.coin.save", { name, weight, purity: "900", buy_minor: buy, sell_minor: sell })) as {
        id: string;
      }
    ).id;
  let emami = "",
    half = "";
  await ev("coins: Emami 10 + half 6 opening", async () => {
    emami = await coin("Emami", "8.133", "1160000000", "1160000000");
    half = await coin("Half coin", "4.0665", "580000000", "580000000");
    await ctx.call("sb_gold.coin.move", {
      side: "opening",
      coin_id: emami,
      qty: 10,
      price_minor: "1100000000",
      date: D(1),
    });
    await ctx.call("sb_gold.coin.move", {
      side: "opening",
      coin_id: half,
      qty: 6,
      price_minor: "570000000",
      date: D(1),
    });
  });

  // ---------------- Day 1 ----------------
  await ev("E1 transfer Melat->Melli 1.5B", () =>
    ctx.call("sb_money.transfer.save", {
      from_account_id: melat.id,
      to_account_id: melli.id,
      date: D(1),
      amount_minor: "1500000000",
      memo: "E1",
    }),
  );
  await ev("E1 bank fee 200,000", () =>
    ctx.call("sb_money.expense.save", {
      kind: "expense",
      reason: "bank fee",
      account_id: melat.id,
      amount_minor: "200000",
      date: D(1),
    }),
  );
  await ev("E2 tag intake from Farhadi (35.7 g)", () =>
    ctx.call("sb_gold.tag.intake", {
      party_id: P.Farhadi,
      rows: [
        { tag: "8A", name: "8A", karat: 18, weight: "15.2", wage_mode: "percent", wage_percent: "15" },
        { tag: "9A", name: "9A", karat: 18, weight: "9.8", wage_mode: "percent", wage_percent: "12" },
        { tag: "10A", name: "10A", karat: 18, weight: "4.6", wage_mode: "percent", wage_percent: "20" },
        { tag: "11A", name: "11A", karat: 18, weight: "3.4", wage_mode: "percent", wage_percent: "18" },
        { tag: "12A", name: "12A", karat: 18, weight: "2.7", wage_mode: "percent", wage_percent: "25" },
      ],
    }),
  );
  await vch("E2 supplier premium 3% = 1.071 g owed", D(1), P.Farhadi, [{ kind: "debt", weight: "1.071", karat: 18 }]);
  await ev("E6 fare 18M", () =>
    ctx.call("sb_money.expense.save", {
      kind: "expense",
      reason: "fare",
      account_id: cash.id,
      amount_minor: "18000000",
      date: D(1),
    }),
  );

  // ---------------- Day 2 ----------------
  await vch("E3 pay Farhadi: Melli 1.05B + 10 g at 105M", D(2), P.Farhadi, [
    { kind: "money_out", amount_minor: "1050000000", account_id: melli.id },
    { kind: "to_weight", weight: "10", karat: 18, rate_minor: "105000000" },
  ]);
  // E4: no entry (a note only)
  await vch("E5 buy $2,500 @1,040,000 from Moradi; cash 1.55B; 10 g at 105M", D(2), P.Moradi, [
    { kind: "money_in", amount_minor: "250000", account_id: cashUsd.id, base_minor: "2600000000", settle_unit: "IRR" },
    { kind: "money_out", amount_minor: "1550000000", account_id: cash.id },
    { kind: "to_weight", weight: "10", karat: 18, rate_minor: "105000000" },
  ]);
  await ev("E7 fix 12A to 2.8 g", async () => {
    await ctx.call("sb_gold.tag.update", { id: await tagId("12A"), name: "12A", karat: 18, weight: "2.8" });
  });
  // the 3% supplier premium is a separate voucher here (E2), so the 0.1 g weight fix needs its 3% too: 0.003 g more owed
  await vch("E7 premium 3% on the 0.1 g fix = 0.003 g owed", D(2), P.Farhadi, [
    { kind: "debt", weight: "0.003", karat: 18 },
  ]);
  await ev("E8 counter: 8A to Karimi, scrap 20 g 705 (=18.8 g 750), card Melat 100M", async () =>
    ctx.call("sb_gold.counter.complete", {
      party_id: P.Karimi,
      lines: [
        {
          tag_id: await tagId("8A"),
          weight: "15.2",
          karat: 18,
          metal: "gold",
          rate_minor: "106000000",
          wage_minor: "241680000",
          stone_minor: "0",
          profit_minor: "129701600",
          discount_minor: "0",
        },
      ],
      trade_ins: [{ weight: "18.8", karat: 18, value_minor: "1992800000" }],
      payments: [{ method: "card", account_id: melat.id, amount_minor: "100000000" }],
      discount_minor: "0",
    }),
  );
  await ev("E9 Tavakoli buys 2 Emami @1.16B; cheque Sepah 520001 2.08B + Melli card 240M", async () => {
    await ctx.call("sb_gold.coin.move", {
      side: "sell",
      coin_id: emami,
      qty: 2,
      party_id: P.Tavakoli,
      price_minor: "1160000000",
      date: D(2),
      payments: [
        {
          method: "cheque",
          account_id: melli.id,
          amount_minor: "2080000000",
          cheque_number: "520001",
          cheque_bank: "Sepah",
          cheque_due_date: D(4),
        },
        { method: "card", account_id: melli.id, amount_minor: "240000000" },
      ],
    });
  });
  await vch("E10 Alfa $4,000 hawale to Parsezar (our debt)", D(2), P.Alfa, [
    { kind: "money_in", third_party_id: P.Parsezar, amount_minor: "400000", unit_id: usd, base_minor: "4160000000" },
  ]);
  await ev("E11 wholesale chain 60 g to Moradi (wage 6% in weight = 63.6 g)", () =>
    ctx.call("sb_gold.wholesale.tx", {
      party_id: P.Moradi,
      direction: "issue",
      weight: "63.6",
      karat: 18,
      wage_minor: "0",
      date: D(2),
    }),
  );
  await ev("E12 Jalali repairs 60M on credit (no box: owed to Jalali)", () =>
    ctx.call("sb_money.expense.save", {
      kind: "expense",
      reason: "repairs",
      amount_minor: "60000000",
      date: D(2),
      party_id: P.Jalali,
    }),
  );

  // ---------------- Day 3 ----------------
  await ev("E13 scrap 20 g of 705 out to lab Aria", () =>
    ctx.call("sb_gold.conversion.post", {
      kind: "out",
      account: "melt",
      lab_id: lab?.id,
      weight: "20",
      purity: "705",
      date: D(3),
    }),
  );
  await ev(
    "E14 conditional gold 19.5 g (claimed 721.5) packet 9901 (no party: counter side is gold_opening, hand-out is the E21 gold_out)",
    () =>
      ctx.call("sb_gold.assay.receive", {
        weight: "19.5",
        claimed: "721.5",
        lab_id: lab?.id,
        lab_ref: "9901",
        date: D(3),
      }),
  );
  await ev("E14 sample debt 0.040 g (voucher debt line to Aria)", async () =>
    ctx.call("sb_gold.voucher.save", {
      party_id: P.Arya,
      date: D(3),
      note: "E14 sample",
      lines: [{ kind: "note", note: "sample 0.040 g" }],
    }),
  );
  await ev("E14 melt and sampling 1.5M", () =>
    ctx.call("sb_money.expense.save", {
      kind: "expense",
      reason: "melt and sampling",
      account_id: cash.id,
      amount_minor: "1500000",
      date: D(3),
    }),
  );
  await ev("E15 endorse cheque 520001 to Rahimi + 20 g at 104M", async () => {
    await ctx.call("sb_money.cheque.endorse", { id: await cheque("520001"), party_id: P.Rahimi, date: D(3) });
    await ctx.call("sb_gold.voucher.save", {
      party_id: P.Rahimi,
      date: D(3),
      note: "E15",
      lines: [{ kind: "to_weight", weight: "20", karat: 18, rate_minor: "104000000" }],
    });
  });
  await ev("E16 buy 30 g @104M from Farhadi, no settlement = forward commitment (row 97)", async () => {
    await ctx.call("sb_gold.commitment.save", {
      direction: "buy",
      party_id: P.Farhadi,
      weight: "30",
      karat: 18,
      rate_minor: "104000000",
      date: D(3),
      due_date: D(5),
    });
    const open = (await ctx.call("sb_gold.commitment.list", {})) as { id: string }[];
    if (open.length !== 1) throw new Error("commitment register should hold one deal");
  });
  await vch("E17 Negin sells $1,500 @1,045,000, hawale to Kimia", D(3), P.Negin, [
    { kind: "money_out", third_party_id: P.Kimia, amount_minor: "1567500000" },
  ]);
  await ev("E17 hawale fee 2.5M (Negin)", () =>
    ctx.call("sb_money.expense.save", {
      kind: "income",
      reason: "hawale fee",
      amount_minor: "2500000",
      date: D(3),
      party_id: P.Negin,
    }),
  );

  // ---------------- Day 4 ----------------
  await vch("E18 Kimia: ingot 7101 100 g @$99.5, $5,000 cash, rest in rial 3.605B to Melat", D(4), P.Kimia, [
    { kind: "sell", weight: "100", karat: 18, rate_minor: "103977500" },
    { kind: "money_in", amount_minor: "500000", account_id: cashUsd.id, base_minor: "5225000000", settle_unit: "IRR" },
    { kind: "money_in", amount_minor: "3605250000", account_id: melat.id },
  ]);
  await ev("E20 assay result packet 9901 = 720", async () => {
    const l = (await ctx.call("sb_gold.assay.list", {})) as { id: string }[];
    await ctx.call("sb_gold.assay.result", { id: l[0]!.id, purity: "720", weight_after: "19.5", date: D(4) });
  });
  await vch("E21 deliver melted 18.72 g to Farhadi", D(4), P.Farhadi, [
    { kind: "gold_out", weight: "19.5", fineness: "720" },
  ]);
  await vch("E22 Naderi our demand 3 g", D(4), P.Naderi, [{ kind: "claim", weight: "3", karat: 18 }]);
  await ev("E23 Naderi: 3 half coins @580M, Melli 1.0B", () =>
    ctx.call("sb_gold.coin.move", {
      side: "buy",
      coin_id: half,
      qty: 3,
      party_id: P.Naderi,
      price_minor: "580000000",
      date: D(4),
      payments: [{ method: "transfer", account_id: melli.id, amount_minor: "1000000000" }],
    }),
  );
  await vch("E23 Naderi make-money 3 g @105.5M + cash 423.5M", D(4), P.Naderi, [
    { kind: "to_weight", weight: "3", karat: 18, rate_minor: "105500000" },
    { kind: "money_out", amount_minor: "423500000", account_id: cash.id },
  ]);
  await ev("E24 counter: 9A to Salehi, discount 9,528,336, cheque 600001 1B + Melat card 250M", async () => {
    await ctx.call("sb_gold.counter.complete", {
      party_id: P.Salehi,
      lines: [
        {
          tag_id: await tagId("9A"),
          weight: "9.8",
          karat: 18,
          metal: "gold",
          rate_minor: "105500000",
          wage_minor: "124068000",
          stone_minor: "0",
          profit_minor: "81057760",
          discount_minor: "0",
        },
      ],
      trade_ins: [],
      payments: [{ method: "card", account_id: melat.id, amount_minor: "250000000" }],
      discount_minor: "9528336",
    });
  });
  await ev("E24 cheque Tejarat 600001 1B from Salehi", () =>
    ctx.call("sb_money.payment.save", {
      kind: "receipt",
      party_id: P.Salehi,
      account_id: melat.id,
      amount_minor: "1000000000",
      date: D(4),
      method: "cheque",
      cheque_number: "600001",
      cheque_bank: "Tejarat",
      cheque_due_date: D(5),
    }),
  );
  await ev("E25 Rahimi: cheque 880001 from Melat 5.275B + 50 g @105.5M", async () => {
    await ctx.call("sb_money.payment.save", {
      kind: "payment",
      party_id: P.Rahimi,
      account_id: melat.id,
      amount_minor: "5275000000",
      date: D(4),
      method: "cheque",
      cheque_number: "880001",
      cheque_bank: "Melat",
      cheque_due_date: D(6),
    });
    await ctx.call("sb_gold.voucher.save", {
      party_id: P.Rahimi,
      date: D(4),
      note: "E25",
      lines: [{ kind: "to_weight", weight: "50", karat: 18, rate_minor: "105500000" }],
    });
  });
  await ev("E26 pay Jalali 40M from Melat", () =>
    ctx.call("sb_money.payment.save", {
      kind: "payment",
      party_id: P.Jalali,
      account_id: melat.id,
      amount_minor: "40000000",
      date: D(4),
      method: "transfer",
    }),
  );
  await vch("E27 Farhadi: ingot 8801 30 g @104M, pay 3.12B from Melat", D(4), P.Farhadi, [
    { kind: "buy", weight: "30", karat: 18, rate_minor: "104000000" },
    { kind: "money_out", amount_minor: "3120000000", account_id: melat.id },
  ]);

  // ---------------- Day 5 ----------------
  await ev("E28 cheque 600001 bounced", async () =>
    ctx.call("sb_money.cheque.set_status", { id: await cheque("600001"), status: "bounced" }),
  );
  await vch("E29 Tavakoli sells $600 @1,050,000", D(5), P.Tavakoli, [
    { kind: "money_in", amount_minor: "60000", account_id: cashUsd.id, base_minor: "630000000", settle_unit: "IRR" },
  ]);
  await ev("E29 counter: 10A to Tavakoli @107M, cash 15,963,280", async () =>
    ctx.call("sb_gold.counter.complete", {
      party_id: P.Tavakoli,
      lines: [
        {
          tag_id: await tagId("10A"),
          weight: "4.6",
          karat: 18,
          metal: "gold",
          rate_minor: "107000000",
          wage_minor: "98440000",
          stone_minor: "0",
          profit_minor: "41344800",
          discount_minor: "0",
        },
      ],
      trade_ins: [],
      payments: [{ method: "cash", account_id: cash.id, amount_minor: "15963280" }],
      discount_minor: "0",
    }),
  );
  await vch(
    "E30 Salehi brings Karimi's 76,919,760 in cash (key: cash in + hawale to Karimi; modelled as Karimi paying the box; a hawale with a box leg is not possible)",
    D(5),
    P.Karimi,
    [{ kind: "money_in", account_id: cash.id, amount_minor: "76919760" }],
  );
  await ev("E31/E35 Tavakoli repair income 3.5M (corrected)", () =>
    ctx.call("sb_money.expense.save", {
      kind: "income",
      reason: "repair and solder",
      account_id: cash.id,
      amount_minor: "3500000",
      date: D(5),
    }),
  );
  await vch("E32 Moradi: scrap 60 g 740 (ingot 6301), 20 g @$102 -> $2,040", D(5), P.Moradi, [
    { kind: "gold_in", weight: "60", fineness: "740" },
    { kind: "money_in", amount_minor: "204000", account_id: cashUsd.id, base_minor: "2142000000", settle_unit: "IRR" },
    { kind: "to_weight", weight: "20", karat: 18, rate_minor: "107100000" },
  ]);
  await ev("E33 cheque 880001 passed", async () =>
    ctx.call("sb_money.cheque.set_status", { id: await cheque("880001"), status: "paid", date: D(6) }),
  );

  // ---------------- Day 6 ----------------
  await ev("E34 Salehi pays 1B by Melat card, cheque handed back", async () => {
    await ctx.call("sb_money.payment.save", {
      kind: "receipt",
      party_id: P.Salehi,
      account_id: melat.id,
      amount_minor: "1000000000",
      date: D(6),
      method: "card",
    });
    // bounced -> returned is not an allowed move (see findings): the bounced cheque stays bounced
  });
  await ev("E36 expense 2M (fare)", () =>
    ctx.call("sb_money.expense.save", {
      kind: "expense",
      reason: "fare",
      account_id: cash.id,
      amount_minor: "2000000",
      date: D(5),
    }),
  );

  // ---------------- Finals ----------------
  const accs = (await ctx.call("sb_money.account.list", {})) as { id: string; balance: { minor: string } }[];
  const bal = (id: string) => accs.find((a) => a.id === id)?.balance?.minor ?? "?";
  const cmp = (item: string, key: string, actual: string, note = "") => {
    const ok = key === actual;
    rows.push({ item, key, actual, status: ok ? "ok" : "MISMATCH", note });
    if (!ok) exit = 1;
  };
  cmp("cash rial", "4101383040", bal(cash.id));
  cmp("cash USD (minor)", "2014000", bal(cashUsd.id));
  cmp("Melat", "4020050000", bal(melat.id));
  cmp("Melli", "1690000000", bal(melli.id));
  // gold balances: server gives 21k grams (negative = we owe); key basis is 750 g = w21 * 7/6
  const w750 = async (n: string) => {
    const r = JSON.stringify(await ctx.call("sb_gold.party.balance", { party_id: Pm[n] }));
    const m = [...r.matchAll(/"weight":"?(-?[0-9]+(?:\.[0-9]+)?)"?/g)].map((x) => x[1]!);
    if (!m.length) return r.slice(0, 60);
    // exact integer math (no floats): grams of 21k -> milligrams, x 7/6, rounded half away from zero
    const [ip, fp = ""] = m[0]!.replace("-", "").split(".");
    const q = (BigInt(ip! + (fp + "000").slice(0, 3)) * 14n + 6n) / 12n;
    return (
      (m[0]!.startsWith("-") && q !== 0n ? "-" : "") +
      (q / 1000n).toString() +
      "." +
      (q % 1000n).toString().padStart(3, "0")
    );
  };
  for (const [n, key] of [
    ["Rahimi", "-130.000"],
    ["Farhadi", "-8.154"],
    ["Moradi", "14.400"],
    ["Arya", "0.000"],
    ["Kimia", "0.000"],
    ["Naderi", "0.000"],
    ["Karimi", "0.000"],
    ["Tavakoli", "0.000"],
    ["Salehi", "0.000"],
  ] as const) {
    const got = await w750(n);
    const item = `${n} gold (750 g, - = we owe)`;
    if (got !== key && Math.abs(Number(got.replace(".", "")) - Number(key.replace(".", ""))) <= 1)
      rows.push({
        item,
        key,
        actual: got,
        status: "ok",
        note: "0.001 g: the server keeps 21k grams in mg, 130 g 750 = 111.429 g 21k",
      });
    else cmp(item, key, got);
  }
  const info = async (item: string, key: string, cap: string, input: unknown) => {
    const r = await ctx.try(cap, input);
    rows.push({ item, key, actual: JSON.stringify(r.v ?? r).slice(0, 160), status: "info", note: cap });
  };
  {
    const fb = ((await ctx.try("sb_party.party.foreign_balances", {})).v ?? []) as {
      party_id: string;
      balance?: { minor: string }[];
    }[];
    const usdBal = (n: string) => fb.find((x) => x.party_id === Pm[n])?.balance?.[0]?.minor ?? "0";
    cmp("Parsezar USD (minor, + = owes us)", "150000", usdBal("Parsezar"));
    cmp("Alfa USD (minor)", "0", usdBal("Alfa"));
    cmp("Kimia USD (minor)", "0", usdBal("Kimia"));
  }
  for (const [n, key] of [
    ["Parsezar", "$1,500 debtor"],
    ["Alfa", "0"],
    ["Kimia", "0"],
  ] as const) {
    const r = (await ctx.try("sb_party.party.foreign_balances", {})).v as
      | { party_id: string; balance?: unknown }[]
      | undefined;
    rows.push({
      item: `${n} foreign`,
      key,
      actual: JSON.stringify(
        (r ?? []).find((x: { party_id: string; balance?: unknown }) => x.party_id === Pm[n])?.balance ?? "none",
      ),
      status: "info",
      note: "USD minor, 2 dp",
    });
  }
  await info("VAT", "71,629,216", "sb_trade.report.vat", { from: "2027-03-01", to: "2027-04-30" });
  await info("coins", "Emami 8, half 9", "sb_gold.coin.list", {});
  await info("melted", "237.2 g", "sb_gold.report.melted", {});
  await info("stock by karat", "made goods 596.2 g", "sb_gold.report.stock_by_karat", {});
  await info("exchange position", "-", "sb_money.exchange.position", {});
} catch (e) {
  log.push(`FATAL ${String((e as Error).message ?? e).slice(0, 200)}`);
  exit = 2;
} finally {
  console.log(log.join("\n"));
  console.table(rows);
  await ctx.stop();
}
process.exit(exit);
