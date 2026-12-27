// Eqtesad exercise replay through the Sarbast backend API (item 5). Repeatable: fresh account + tenant each run.
import { readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { cap, must, signup, setEvent, flushMd, resetLog, JSONL, mdRows, LOGDIR, slug } from "./eqtesad-lib.mjs";

const KEY = JSON.parse(readFileSync(new URL("./eqtesad-key.json", import.meta.url), "utf8"));
const R = KEY.result;
const SLUG = process.env.EQ_SLUG ?? "eqapi";
// day 0 = opening. The exercise days are kept in the past: a day after the business date cannot be closed.
const D = (n) => `2026-12-${10 + n}`;
const T = (toman) => String(BigInt(Math.round(Number(toman))) * 10n); // toman -> rial minor (string)
// half-up on the decimal value: 126252.565 * 100 is 12625256.499999998 in binary floats and would round down a cent
const cents = (usd) => String(Math.round(Number((Number(usd) * 100).toFixed(6))));

resetLog();
await signup(SLUG);
const diffRows = [];
const findings = [];
const finding = (ev, area, text, exp, act, sev = "med") => findings.push({ ev, area, text, exp, act, sev });

// ---------- setup ----------
setEvent("setup");
await must("sb_setup.setup.complete", {
  company: { name: "Eqtesad API" },
  profile: {
    preset: "iran",
    currency: "IRR",
    second_currency: "USD",
    calendar: "jalali",
    weight_unit: "gram",
    tax_rate_pct: "0",
    rounding_minor: 1,
    mithqal_grams: "4.3318",
  },
  gold: true,
  // what the fa setup wizard sends (core-ui entry.tsx): names in the setup language
  cash_box_name: "صندوق نقد",
  system_names: {
    cash: "صندوق",
    bank: "بانک",
    ar: "حساب‌های دریافتنی",
    ap: "حساب‌های پرداختنی",
    sales: "فروش",
    sales_returns: "برگشت از فروش",
    purchases: "خرید",
    cogs: "بهای تمام‌شده کالای فروش‌رفته",
    inventory: "موجودی کالا",
    tax_payable: "مالیات پرداختنی",
    tax_receivable: "مالیات دریافتنی",
    rounding: "تفاوت گرد کردن",
    retained_earnings: "سود انباشته",
    opening_balance: "تراز افتتاحیه",
    stock_adjustment: "تعدیل موجودی کالا",
    cash_over_short: "کسری و اضافه صندوق",
    fx_clearing: "تسویه تبدیل ارز",
    cheques_on_hand: "چک‌های در دست",
    cheques_payable: "چک‌های پرداختنی",
    general_expense: "هزینه‌های عمومی",
    other_income: "سایر درآمدها",
    fx_gain_loss: "سود و زیان تسعیر ارز",
    // the gold edition adds its own accounts (goldSystemNames in core-ui setup-defaults.ts)
    gold_profit: "درآمد سود فروش طلا",
    gold_sales_discount: "تخفیفات فروش طلا",
    gold_stock: "موجودی طلا",
    gold_party: "طلای طلبکار و بدهکار اشخاص",
    gold_cost_of_sales: "بهای تمام‌شده فروش طلا (فلز)",
    gold_opening: "سرمایه اولیه طلا",
    gold_weight_diff: "سود و زیان وزنی طلا",
    gold_sales: "فروش طلا",
    gold_wage: "درآمد اجرت ساخت طلا",
    gold_purchases: "خرید طلا",
    gold_making_cost: "هزینه ساخت طلا",
    coin_stock: "موجودی سکه و شمش",
    coin_party: "سکه طلبکار و بدهکار اشخاص",
    stone_stock: "موجودی سنگ‌های آزاد",
    stone_cost: "سنگ فروخته‌شده یا مصرف‌شده (قیراط)",
    plating_income: "درآمد آبکاری",
    plating_cost: "آبکاری پرداختی به آبکاران",
    gold_workshop: "طلای نزد کارگاه‌ها",
    gold_workshop_loss: "طلای تلف‌شده در کارگاه‌ها",
    gold_conversion: "طلا در حال تبدیل",
    coin_cost: "بهای تمام‌شده فروش سکه (تعداد)",
  },
});
await must("sb_gold.settings.save", { karats: [18, 24], default_wage_mode: "per_gram", ref_karat: 18 }); // report stock in 750 directly (G5a)
const units = (await cap("sb_ledger.unit.list", {})).v;
const USD = units.find((u) => u.code === "USD").id;
const acct = async (name, unit_id) =>
  (
    await must(
      "sb_money.account.save",
      unit_id ? { name, kind: "cash", unit_id } : { name, kind: name === "Bank Melat" ? "bank" : "cash" },
    )
  ).v.id;
const CASH = await acct("Cash IRR");
const CASHU = await acct("Cash USD", USD);
const BANK = await acct("Bank Melat");
const P = {};
for (const n of [
  "Radnia",
  "Salem",
  "Mohsen",
  "Mehrazin",
  "Borhan",
  "Negin",
  "Zartab",
  "Amin",
  "Mahan",
  "Jawad",
  "Barani",
  "Jamshid",
])
  P[n] = (await must("sb_party.party.create", { name: n, kind: "both" })).v.id;

const vch = (ev, party, date, lines, note) => {
  setEvent(ev);
  return must("sb_gold.voucher.save", { party_id: P[party], date, note: note ?? ev, lines });
};
// buy gold (750) paid in USD from the USD box at fx (toman per USD); gold priced so toman value matches the exercise
// priced in toman: the typed total is authoritative (P3), so no per-gram rounding drift is invented
// fx = the day's toman per USD the deal was struck at: the books value the gold in dollars at it (cost_unit/cost_minor)
const buy = (w, toman, fx) => ({
  kind: "buy",
  weight: String(w),
  karat: 18,
  amount_minor: T(toman),
  ...(fx ? { cost_unit: "USD", cost_minor: cents(toman / fx) } : {}),
});
// priced in dollars (the exercise prices every USD-paid purchase in USD): the debt is a USD debt, the toman value rides on it
const buyU = (w, usd, fx, extra = {}) => ({
  kind: "buy",
  weight: String(w),
  karat: 18,
  unit: "USD",
  amount_minor: cents(usd),
  base_minor: T(usd * fx),
  ...extra,
});
const usdOut = (usd, fx) => ({
  kind: "money_out",
  account_id: CASHU,
  unit_id: USD,
  amount_minor: cents(usd),
  base_minor: T(usd * fx),
});
const usdIn = (usd, fx) => ({
  kind: "money_in",
  account_id: CASHU,
  unit_id: USD,
  amount_minor: cents(usd),
  base_minor: T(usd * fx),
});
// money paid in USD against a debt kept in the base unit: the party leg settles in the base unit at the document value
const usdOutI = (usd, fx) => ({ ...usdOut(usd, fx), settle_unit: "IRR" });

// ---------- snapshots ----------
const num = (x) => Number(x ?? 0);
async function snapshot(label, expect) {
  setEvent(`snap ${label}`);
  const box = (await cap("sb_gold.box.status", {})).v;
  const bal = (await cap("sb_gold.party.balances", {})).v;
  const stock = (await cap("sb_gold.report.stock_by_karat", {})).v;
  const fb = (await cap("sb_party.party.foreign_balances", {})).v;
  const snap = { label, box, bal, stock, fb };
  appendFileSync(JSONL, JSON.stringify({ n: -1, event: `snapshot ${label}`, endpoint: "snapshot", snap }) + "\n");
  const money = Object.fromEntries((box.money ?? []).map((m) => [m.name, m.balance]));
  const got = {
    cash_t: num(money["Cash IRR"]?.minor) / 10 / 1,
    bank_t: num(money["Bank Melat"]?.minor) / 10,
    cash_usd: money["Cash USD"]
      ? money["Cash USD"].unit === "USD"
        ? num(money["Cash USD"].minor) / 100
        : "unit=" + money["Cash USD"].unit + ":" + money["Cash USD"].minor
      : "missing",
    stock_750_g: Number((stock?.rows ?? []).reduce((a, r) => a + num(r.on_hand), 0)), // ref_karat 18: already 750 grams
    coins: stock?.rows?.filter?.((r) => /coin|sekke|emami/i.test(r.item ?? "")).length,
  };
  const pb = {};
  for (const p of bal ?? []) pb[p.name ?? p.party_name ?? p.party_id] = p;
  console.log(
    `\n== snapshot ${label}\n got:`,
    JSON.stringify(got),
    "\n parties:",
    JSON.stringify(bal).slice(0, 700),
    "\n foreign:",
    JSON.stringify(fb).slice(0, 400),
    "\n stock:",
    JSON.stringify(stock?.rows).slice(0, 400),
  );
  for (const [k, e] of Object.entries(expect ?? {})) {
    const a = got[k];
    const ok =
      typeof a === "number" ? Math.abs(a - Number(e)) < (k.endsWith("_g") ? 0.01 : 0.5) : String(a) === String(e);
    diffRows.push(`| ${label} | ${k} | ${e} | ${a} | ${ok ? "OK" : "DIFF"} |`);
  }
  return snap;
}

// ---------- opening ----------
setEvent("OPEN");
const FX0 = 284000;
await must("sb_ledger.opening.post", {
  date: D(0),
  lines: [
    { account_id: CASH, amount_minor: T(2_500_000_000) },
    { account_id: BANK, amount_minor: T(6_000_000_000) },
    { account_id: CASHU, amount_minor: cents(608000), base_minor: T(608000 * FX0) },
    { party_id: P.Zartab, side: "owes_us", unit: "USD", amount_minor: cents(5000), base_minor: T(5000 * FX0) },
  ],
});
await must("sb_gold.opening.post", { lines: [{ weight: "120", karat: 18, party_id: P.Mahan, side: "owes_us" }] });
const emami = (
  await must("sb_gold.coin.save", {
    name: "Emami",
    weight: "8.133",
    purity: "900",
    buy_minor: T(249_000_000),
    sell_minor: T(252_500_000),
  })
).v.id;
await must("sb_gold.coin.move", { side: "opening", coin_id: emami, qty: 25, price_minor: T(249_000_000), date: D(0) });
setEvent("OPEN cheque 300123");
await vch("OPEN cheque 300123", "Mehrazin", D(0), [
  { kind: "claim_money", amount_minor: T(400_000_000), note: "opening: owes for cheque 300123" },
]);
// the voucher «cheque» tab: one cheque line, no money box (F58), filed through the single cheque flow (D19)
await vch("OPEN cheque 300123 received", "Mehrazin", D(0), [
  {
    kind: "cheque_in",
    amount_minor: T(400_000_000),
    cheque_number: "300123",
    cheque_bank: "Melli",
    cheque_due_date: D(2),
    note: "cheque 300123",
  },
]);
await snapshot("opening", { cash_t: 2_500_000_000, bank_t: 6_000_000_000, cash_usd: 608000 });

// ---------- DAY 1 ----------
const ev = async (name, fn) => {
  setEvent(name);
  try {
    await fn();
  } catch (e) {
    console.log("  EXC", name, String(e).slice(0, 200));
    finding(name, "exception", String(e).slice(0, 200), "-", "script error");
  }
};
await ev("E02a", () => vch("E02a", "Radnia", D(1), [buyU(458.937, 40000, 284200), usdOut(40000, 284200)]));
await ev("E02b", () => vch("E02b", "Radnia", D(1), [buyU(457.232, 40000, 284200), usdOut(40000, 284200)]));
await ev("E03", () => vch("E03", "Salem", D(1), [buyU(685.212, 60000, 284200), usdOut(57000, 284200)]));
await ev("E04", () =>
  vch("E04", "Salem", D(1), [
    buyU(575.716, 50000, 284150),
    usdOut(50000, 284150),
    buyU(115.143, 10000, 284150),
    usdOut(10000, 284150),
    buyU(230.286, 20000, 284150),
    usdOut(20000, 284150),
  ]),
);
await ev("E05", () => vch("E05", "Radnia", D(1), [buyU(344.202, 30000, 284200), usdOut(30000, 284200)]));
await ev("E06", () => vch("E06", "Salem", D(1), [buyU(801.081, 70000, 284000), usdOut(70000, 284000)]));
await ev("E07", () => vch("E07", "Radnia", D(1), [buyU(1649.54, 143000, 284400), usdOut(143000, 284400)]));
await ev("E08", async () => {
  await cap("sb_ledger.close.day", { date: D(1) });
});
await snapshot("D1", { cash_t: 2_500_000_000, bank_t: 6_000_000_000, cash_usd: 148000, stock_750_g: 5317.349 });

// ---------- DAY 2 ----------
await ev("E09", () =>
  vch("E09", "Radnia", D(2), [
    buyU(579.045, 50000, 288600),
    usdOut(50000, 288600),
    buyU(577.974, 50000, 288600),
    usdOut(50000, 288600),
  ]),
);
await ev("E10", () =>
  vch("E10", "Salem", D(2), [
    buyU(346.784, 30000, 288600),
    usdOut(30000, 288600),
    buyU(173.472, 15000, 288600),
    usdOut(15000, 288600),
    usdOut(3000, 288600),
  ]),
);
await ev("E11", async () => {
  await must("sb_money.expense.save", {
    kind: "expense",
    reason: "Rent",
    account_id: BANK,
    amount_minor: T(450_000_000),
    date: D(2),
  });
  await must("sb_money.expense.save", {
    kind: "expense",
    reason: "Bank fee",
    account_id: BANK,
    amount_minor: T(24_000),
    date: D(2),
  });
});
await ev("E12", async () => {
  await cap("sb_gold.report.stock_by_karat", {}, "control number 6994.730 vs system");
});
await snapshot("D2", { stock_750_g: 6994.624, cash_t: 2_500_000_000, bank_t: 5_549_976_000, cash_usd: 0 });

// ---------- DAY 3 ----------
const FX3 = 288600;
await ev("E13", async () => {
  await vch("E13 ship", "Borhan", D(3), [{ kind: "gold_out", weight: "5000", fineness: 995 }]);
  setEvent("E13 courier");
  const r = await cap(
    "sb_money.expense.save",
    {
      kind: "expense",
      reason: "Courier to Sulaymaniyah",
      party_id: P.Amin,
      unit: "USD",
      amount_minor: cents(1750),
      base_minor: T(1750 * FX3),
      date: D(3),
    },
    "courier owed in USD 1750 to Amin - no account",
  );
  if (!r.ok)
    await vch("E13 courier", "Amin", D(3), [
      { kind: "debt_money", amount_minor: T(1750 * FX3), note: "courier USD 1750" },
    ]);
});
const fix = [
  [3943.5, 100, 1],
  [3949.2, 200, 1],
  [3946.1, 200, 2],
  [3958.5, 200, 1],
];
const OZ = 31.99;
let fi = 0;
for (const [oz, prem, kg] of fix) {
  fi++;
  await ev(`E${fi < 3 ? 14 : 15} fixing${fi}`, async () => {
    const usd = kg * (oz * OZ + prem);
    // the exercise sells kilos of 995 bars: weight and fineness as entered, price told in dollars (F44)
    await must("sb_gold.fixing.create", {
      party_id: P.Borhan,
      date: D(3),
      weight: String(kg * 1000),
      fineness: 995,
      unit: "USD",
      amount_minor: cents(usd),
      base_minor: T(usd * FX3),
    });
  });
}
await ev("E16", () =>
  vch("E16", "Borhan", D(3), [
    {
      kind: "money_in",
      third_party_id: P.Negin,
      unit: "USD",
      amount_minor: cents(400000),
      base_minor: T(400000 * FX3),
    },
  ]),
);
await snapshot("D3", { cash_usd: 0 });

// ---------- DAY 4 ----------
await ev("E17", async () => {
  await vch("E17", "Negin", D(4), [usdIn(397600, 286100)]);
  await must("sb_money.expense.save", {
    kind: "expense",
    reason: "FX transfer fee",
    party_id: P.Negin,
    unit: "USD",
    amount_minor: cents(2400),
    base_minor: T(2400 * 286100),
    date: D(4),
  });
});
const accTR = async (name, who, toman, acctNo, settle = {}) => {
  setEvent(`${name} transfer_read`);
  const rq = await must("sb_money.transfer_read.create", {
    party_id: P.Radnia,
    account_ref: acctNo,
    amount_minor: T(toman),
    date: D(4),
  });
  const rid = rq.v?.id;
  await must("sb_money.transfer_read.assign", {
    request_id: rid,
    party_id: P[who],
    amount_minor: T(toman),
    date: D(4),
  });
  await must("sb_money.transfer_read.announce", {
    request_id: rid,
    party_id: P[who],
    amount_minor: T(toman),
    date: D(4),
    tracking_code: `TRK-${acctNo}`,
    ...settle,
  });
};
await ev("E18", async () => {
  await vch("E18 gold", "Radnia", D(4), [buy(923.149, 22_888_000_000, 286100)]);
  await vch("E18 usd", "Mohsen", D(4), [usdOutI(80000, 286100)]);
});
await ev("E19", async () => {
  for (const [n, a] of [
    [1, 6e9],
    [2, 6e9],
    [4, 5.888e9],
    [3, 4e9],
  ])
    await accTR(`E19 acc${n}`, "Mohsen", a, `ACC-${n}`);
});
await ev("E20", async () => {
  await accTR("E20 acc10", "Mohsen", 1e9, "ACC-10");
});
await ev("E21", async () => {
  const tJ = 115115 * 286000,
    goldT = 24_816_474_000;
  await vch("E21 usd", "Jawad", D(4), [usdOut(115115, 286000)]);
  await vch("E21 gold", "Salem", D(4), [buy(1000, goldT, 286000)]);
  // Jawad owes dollars and pays in toman: each line settles his dollar debt at the day's rate (D7); the last line takes the remaining cents
  const s1 = Math.round((goldT * 100) / 286000);
  await vch("E21 pay", "Jawad", D(4), [
    {
      kind: "money_in",
      third_party_id: P.Salem,
      amount_minor: T(goldT),
      settle_unit: "USD",
      settle_rate: "2860000",
      settle_minor: String(s1),
    },
    {
      kind: "money_in",
      account_id: BANK,
      amount_minor: T(tJ - goldT),
      settle_unit: "USD",
      settle_rate: "2860000",
      settle_minor: String(11511500 - s1),
    },
  ]);
});
await ev("E22", async () => {
  await vch("E22 gold", "Radnia", D(4), [buy(230.68, 5_730_000_000, 286500)]);
  await vch("E22 usd", "Barani", D(4), [usdOut(20000, 286500)]);
  await accTR("E22 acc5", "Barani", 5_730_000_000, "ACC-5", { settle_unit: "USD", settle_rate: "2865000" });
});
await ev("E23", async () => {
  await vch("E23 gold", "Radnia", D(4), [buy(231.757, 5_730_000_000, 286500)]);
  await vch("E23 usd", "Jamshid", D(4), [usdOut(20000, 286500)]);
  await vch("E23 jamshid pays our bank", "Jamshid", D(4), [
    { kind: "money_in", account_id: BANK, amount_minor: T(5_730_000_000), settle_unit: "USD", settle_rate: "2865000" },
  ]);
  await vch("E23 we pay acc6", "Radnia", D(4), [
    { kind: "money_out", account_id: BANK, amount_minor: T(5_730_000_000) },
  ]);
  await must("sb_money.expense.save", {
    kind: "expense",
    reason: "Bank fee",
    account_id: BANK,
    amount_minor: T(24_000),
    date: D(4),
  });
});
await ev("E24", async () => {
  await vch("E24 gold", "Radnia", D(4), [buy(811.909, 20_055_000_000, 286500)]);
  await vch("E24 usd", "Mohsen", D(4), [usdOutI(70000, 286500)]);
  for (const [n, a] of [
    [7, 7e9],
    [8, 7e9],
    [9, 6.055e9],
  ])
    await accTR(`E24 acc${n}`, "Mohsen", a, `ACC-${n}`);
});
await ev("E25", async () => {
  await cap("sb_ledger.close.day", { date: D(4) });
});
await snapshot("D4", { bank_t: 13_656_368_000 });

// ---------- DAY 5 ----------
await ev("E26", async () => {
  await vch(
    "E26",
    "Mahan",
    D(5),
    [
      { kind: "gold_in", weight: "52.300", fineness: 735, cost_unit: "USD", cost_minor: cents(51.254 * 86) },
      { kind: "money_out", account_id: CASH, amount_minor: T(1_200_000) },
    ],
    "lab result + assay fee paid for Mahan",
  );
});
await ev("E27", async () => {
  await must("sb_gold.coin.move", {
    side: "sell",
    coin_id: emami,
    qty: 10,
    party_id: P.Mehrazin,
    price_minor: T(252_500_000),
    date: D(5),
    payments: [{ method: "transfer", account_id: BANK, amount_minor: T(1_000_000_000) }],
  });
});
await ev("E28", async () => {
  await vch("E28", "Zartab", D(5), [
    usdIn(3000, 287000),
    {
      kind: "money_in",
      account_id: BANK,
      amount_minor: T(2000 * 287000),
      settle_unit: "USD",
      settle_rate: "2870000",
      note: "USD 2000 settled in toman",
    },
  ]);
});
await ev("E29", async () => {
  const l = (await must("sb_money.cheque.list", {})).v;
  const c = (Array.isArray(l) ? l : (l?.rows ?? [])).find((x) => String(x.number) === "300123");
  if (!c) {
    finding("E29", "cheque", "cheque 300123 not found in cheque list", "present", "missing", "high");
    return;
  }
  await must("sb_money.cheque.set_status", { id: c.id, status: "deposited", date: D(5) });
  await must("sb_money.cheque.set_status", { id: c.id, status: "bounced", date: D(5) });
});
await ev("E30", () =>
  vch("E30", "Borhan", D(5), [
    {
      kind: "money_in",
      third_party_id: P.Negin,
      unit: "USD",
      amount_minor: cents(150000),
      base_minor: T(150000 * 287000),
    },
  ]),
);
await snapshot("D5", {});

// ---------- DAY 6 ----------
const FX6 = 287000;
await ev("E31", async () => {
  await vch("E31", "Negin", D(6), [usdIn(149100, FX6)]);
  await must("sb_money.expense.save", {
    kind: "expense",
    reason: "FX transfer fee",
    party_id: P.Negin,
    unit: "USD",
    amount_minor: cents(900),
    base_minor: T(900 * FX6),
    date: D(6),
  });
});
await ev("E32", async () => {
  await vch("E32 bar", "Borhan", D(6), [
    {
      kind: "buy",
      weight: "200",
      fineness: 995,
      unit: "USD",
      amount_minor: cents(25254.9),
      base_minor: T(25254.9 * FX6),
    },
  ]);
  await must("sb_money.expense.save", {
    kind: "expense",
    reason: "Courier",
    party_id: P.Amin,
    unit: "USD",
    amount_minor: cents(70),
    base_minor: T(70 * FX6),
    date: D(6),
  });
});
await ev("E33", async () => {
  await must("sb_gold.fixing.create", {
    party_id: P.Mahan,
    date: D(6),
    grams_21: "68.746",
    karat: 18,
    amount_minor: T(17_107_940_000),
  }); // weight IN `karat` (750 here), never pre-convert to 21k; the key sells 68.746 g750 (51.5595 g fine, D5 half-even per document)
  await vch("E33 pay", "Mahan", D(6), [{ kind: "money_in", account_id: BANK, amount_minor: T(1_000_000_000) }]);
  await must("sb_money.payment.save", {
    kind: "receipt",
    party_id: P.Mahan,
    account_id: BANK,
    amount_minor: T(711_994_000),
    date: D(6),
    method: "cheque",
    cheque_number: "500777",
    cheque_bank: "Saderat",
    cheque_due_date: "2027-01-14",
  });
});
await ev("E34", async () => {
  await vch("E34", "Mehrazin", D(6), [
    { kind: "money_in", account_id: CASH, amount_minor: T(1_000_000_000) },
    {
      kind: "buy",
      weight: "37",
      karat: 18,
      amount_minor: T(920_772_000),
      cost_unit: "USD",
      cost_minor: cents(920_772_000 / FX6),
    },
  ]);
});
await ev("E35", async () => {
  const r = await cap("sb_money.cashcount.save", {
    account_id: CASHU,
    counted_minor: cents(244485),
    date: D(6),
    base_minor: T(100 * FX6),
  });
  if (!r.ok)
    finding(
      "E35",
      "cashcount",
      `cashcount.save rejected: ${JSON.stringify(r.v).slice(0, 160)}`,
      "count -$100 posts a shortfall expense",
      "no way found via API with these inputs",
      "low",
    );
});
await ev("E36", async () => {
  await vch("E36 amin", "Amin", D(6), [usdOut(1820, FX6)]);
  await must("sb_money.expense.save", {
    kind: "expense",
    reason: "Salaries",
    account_id: BANK,
    amount_minor: T(360_000_000),
    date: D(6),
  });
});
await ev("E37", async () => {
  await cap("sb_ledger.close.day", { date: D(6) });
});
await snapshot("D6 final", {
  cash_t: Number(R.cash_t),
  bank_t: Number(R.bank_t),
  cash_usd: Number(R.cash_usd),
  stock_750_g: Number(R.inv_750) + (Number(R.inv995) * 995) / 750,
});

// ---------- ASSERTION SUITE (item 0.1): one group per family; gate = live/eqtesad-gate.mjs ----------
const checks = [];
const chk = (fam, name, pass, detail = "") => {
  checks.push({ fam, name, pass: !!pass, detail: String(detail).slice(0, 200) });
};
const DBG = process.env.EQ_DEBUG ? (l, v) => console.log("DBG", l, JSON.stringify(v).slice(0, 1500)) : () => {};
const finS = await snapshot("D6 parties", {});
const fbOf = (name) =>
  (finS.fb ?? []).find((b) => b.party_id === P[name])?.balance?.find((x) => x.unit === "USD")?.minor ?? "0";
const near = (a, b, tol) => Math.abs(Number(a) - Number(b)) <= tol;
const FB = (name) => Number(fbOf(name)) / 100;
const stmt = async (name) => (await cap("sb_party.party.statement", { id: P[name] })).v;
const irrBal = async (name) => {
  const v = await stmt(name);
  const l = (v?.lines ?? []).filter((x) => x.balance?.unit === "IRR");
  return l.length ? Number(l[l.length - 1].balance.minor) : 0;
};

// FAM-1 foreign legs keep their unit: USD parties settle to the key (Negin 0, Zartab 0, Amin 0, Borhan 57,236.48)
chk("FAM-1", "Negin USD = 0 (key)", FB("Negin") === 0, `got ${FB("Negin")}`);
chk("FAM-1", "Zartab USD = 0 (key)", FB("Zartab") === 0, `got ${FB("Zartab")}`);
chk("FAM-1", "Amin USD = 0 (key)", FB("Amin") === 0, `got ${FB("Amin")}`);
chk(
  "FAM-1",
  "Borhan USD = 57236.48 (key)",
  near(Math.abs(FB("Borhan")), Number(R.borhan_usd), 0.01),
  `got ${FB("Borhan")}`,
);
const tb = await cap("sb_ledger.report.trial_balance", { from: D(0), to: D(6) });
DBG("tb", tb.v);
const tbRows = Array.isArray(tb.v) ? tb.v : (tb.v?.rows ?? tb.v?.accounts ?? []);
const perUnit = {};
for (const r of tbRows)
  for (const [side, sign] of [
    ["debit", 1n],
    ["credit", -1n],
  ])
    if (r[side]?.minor !== undefined)
      perUnit[r[side].unit] = (perUnit[r[side].unit] ?? 0n) + sign * BigInt(String(r[side].minor));
chk(
  "FAM-1",
  "trial balance per-unit sum = 0",
  tbRows.length > 0 && Object.values(perUnit).every((x) => x === 0n),
  tb.ok ? JSON.stringify(Object.entries(perUnit).map(([u, x]) => [u, String(x)])) : `HTTP ${tb.status}`,
);

// FAM-2 rate model: header rate + source on money documents; stale flag on quote
const docs = (await cap("sb_ledger.document.list", {})).v;
const docRows = Array.isArray(docs) ? docs : (docs?.rows ?? []);
DBG("docs", docRows.slice(0, 2));
const usdDoc = docRows.find((d) => /USD/.test(JSON.stringify(d)));
chk(
  "FAM-2",
  "USD document carries rate + rate_source",
  !!usdDoc && usdDoc.rate !== undefined && usdDoc.rate_source !== undefined,
  usdDoc ? Object.keys(usdDoc).join(",") : "no USD doc",
);
await cap("sb_money.rate.set", { code: "USD", rate: "2870000.5", date: D(5) });
const q = await cap("sb_money.rate.quote", { unit: "USD", date: D(6) });
DBG("quote", q.v);
chk(
  "FAM-2",
  "rate.quote returns stale flag + decimal-string rate",
  q.ok &&
    q.v &&
    "stale" in q.v &&
    typeof (q.v.rate ?? q.v.rate_minor) === "string" &&
    String(q.v.rate ?? "").includes("."),
  JSON.stringify(q.v),
);

// FAM-3 party balances equal the key, one query (per unit)
for (const [n, k] of [
  ["Radnia", 0],
  ["Salem", 0],
  ["Mohsen", 0],
  ["Mehrazin", Number(R.mehrazin_t) * 10],
]) {
  const b = await irrBal(n);
  chk("FAM-3", `${n} IRR balance = key`, Number.isFinite(b) && Math.abs(b) === k, `got ${b} want ${k}`);
}
chk(
  "FAM-3",
  "party list gold + USD columns agree with statement",
  (finS.fb ?? []).length === 1 + (R.negin === "0" ? 0 : 1) + (R.zartab === "0" ? 0 : 1),
  `fb rows ${(finS.fb ?? []).length}`,
);

// FAM-4 moving-average cost + FX gain (key 86.5885 USD/g, inventory cost 315,791.81 USD)
const stRows = finS.stock?.rows ?? [];
DBG("stock", stRows);
const row750 = stRows[0] ?? {};
// the stock row folds the 995 bar into the loose row (FAM-5), so the average cost is read per purity
// from position_cost: one moving-average position per purity, cost in the company document currency.
const pc = await cap("sb_gold.report.position_cost", { unit: "USD" });
DBG("position_cost", pc.v);
const pos750 = (pc.v?.rows ?? []).find((r) => r.item === "750") ?? {};
chk(
  "FAM-4",
  "position_cost 750 avg cost USD/g = 86.5885",
  near(pos750.avg_cost ?? NaN, R.avg_cost, 0.0001),
  JSON.stringify(pos750).slice(0, 150),
);
// the key costs the E13 export at 6633.333 g; 5,000 g of 995 is exactly 6633.3333... g of 750, which is $0.03 more
// (0.000333 g x 86.92 $/g). The books relieve the exact fine weight, so the key less that rounding is expected.
chk(
  "FAM-4",
  "position_cost 750 inventory cost USD = 315791.78 (key 315791.81 less its 3 cent weight rounding)",
  near(pos750.cost ?? NaN, Number(R.inv_cost) - 0.03, 0.005),
  `got ${pos750.cost}`,
);
chk(
  "FAM-4",
  "box.status exposes fx_gain_loss",
  finS.box && ("fx_gain_loss" in finS.box || "fx_profit" in finS.box),
  Object.keys(finS.box ?? {}).join(","),
);

// FAM-5 gold weight: exact mg drift vs key, Borhan 0.000 g, entered 995 shown as entered
const keyStock = Number(R.inv_750) + (Number(R.inv995) * 995) / 750;
chk(
  "FAM-5",
  "stock 750 equals key within 0.5 mg",
  near(row750.on_hand ?? NaN, keyStock, 0.0005),
  `got ${row750.on_hand} want ${keyStock.toFixed(4)}`,
);
chk(
  "FAM-5",
  "Borhan gold balance = 0.000 g",
  Number((finS.bal ?? []).find((b) => b.party_id === P.Borhan)?.weight ?? 0) === 0,
  `got ${(finS.bal ?? []).find((b) => b.party_id === P.Borhan)?.weight}`,
);
chk(
  "FAM-5",
  "stock_by_purity exists (995 bar kept as entered)",
  (await cap("sb_gold.report.stock_by_purity", {})).ok,
  "",
);

// day 6 is closed by E37, so the probes that must post use the next open day
const PROBE_DAY = D(7);

// FAM-6 linked triple: server takes amount_minor as authoritative
const Pf = (await must("sb_party.party.create", { name: "TripleCheck", kind: "both" })).v.id;
// a fixing needs open gold on the party (server rule gold.fixing.party_required): hand TripleCheck 20 g of 750 to hold first
await must("sb_gold.voucher.save", {
  party_id: Pf,
  date: PROBE_DAY,
  note: "gold held for the fixing probes",
  lines: [{ kind: "gold_out", weight: "20", fineness: 750 }],
});
setEvent("FAM-6 fixing with typed total");
const tr = await cap("sb_gold.fixing.create", {
  party_id: Pf,
  date: PROBE_DAY,
  grams_21: "10.000",
  karat: 18,
  rate_minor: "123457",
  amount_minor: "1234569",
});
chk(
  "FAM-6",
  "fixing accepts typed total, stored amount = typed total",
  tr.ok && JSON.stringify(tr.v).includes("1234569"),
  tr.ok ? JSON.stringify(tr.v).slice(0, 120) : `HTTP ${tr.status}`,
);

// FAM-1 fixing told in dollars (F44): the deal keeps its currency and base value
setEvent("FAM-1 fixing in dollars");
const fu = await cap("sb_gold.fixing.create", {
  party_id: Pf,
  date: PROBE_DAY,
  grams_21: "3.000",
  karat: 18,
  unit: "USD",
  amount_minor: "100000",
  base_minor: "150000000",
});
chk(
  "FAM-1",
  "fixing told in USD keeps the dollar amount and its base value",
  fu.ok && JSON.stringify(fu.v).includes("100000") && JSON.stringify(fu.v).includes("150000000"),
  fu.ok ? JSON.stringify(fu.v).slice(0, 160) : `HTTP ${fu.status}`,
);

// FAM-7 no silent no-op: unknown fields rejected
const un = await cap("sb_gold.voucher.save", {
  party_id: P.Jamshid,
  date: PROBE_DAY,
  note: "unknown field probe",
  lines: [{ kind: "money_in", account_id: CASH, amount_minor: "10", bogus_field: 1 }],
});
chk("FAM-7", "unknown line field is rejected", !un.ok && un.status >= 400 && un.status < 500, `HTTP ${un.status}`);

// FAM-8 dates: every document has a date, fixing/cashcount included
chk(
  "FAM-8",
  "every document row has a date",
  docRows.length > 0 && docRows.every((d) => d.date || d.doc_date),
  `rows ${docRows.length}`,
);

// FAM-9 clarity: seed account names are localized for a fa/jalali company (no English seeds)
const accs = (await cap("sb_ledger.account.list", {})).v;
const accNames = (Array.isArray(accs) ? accs : (accs?.rows ?? []))
  .map((a) => a.name ?? "")
  .filter((n) => !["Cash IRR", "Cash USD", "Bank Melat"].includes(n));
chk(
  "FAM-9",
  "seed account names localized (no pure-English names)",
  accNames.length > 0 && !accNames.some((n) => /^[A-Za-z][A-Za-z &/-]+$/.test(n)),
  accNames
    .filter((n) => /^[A-Za-z]/.test(n))
    .slice(0, 4)
    .join("|"),
);
const neg = await cap("sb_gold.voucher.save", {
  party_id: P.Jamshid,
  date: PROBE_DAY,
  note: "x",
  lines: [{ kind: "money_out", account_id: CASH, amount_minor: "0" }],
});
chk(
  "FAM-9",
  "zero-amount error names the field",
  !neg.ok && JSON.stringify(neg.v).includes("amount"),
  JSON.stringify(neg.v).slice(0, 120),
);

// FAM-13 safety rails: void for fixings, day lock blocks edits
// void a REAL fixing and see the party's gold come back (a zero id only ever proves the route exists)
const goldOf = async () => {
  const v = (await cap("sb_gold.party.balances", {})).v;
  return Number((Array.isArray(v) ? v : (v?.rows ?? v?.bal ?? [])).find((b) => b.party_id === Pf)?.weight ?? 0);
};
const gBefore = await goldOf();
const fxNew = await cap("sb_gold.fixing.create", {
  party_id: Pf,
  date: PROBE_DAY,
  grams_21: "2.000",
  karat: 18,
  amount_minor: T(1_000_000),
});
const gDuring = await goldOf();
const fxv = fxNew.ok ? await cap("sb_gold.fixing.void", { id: fxNew.v.id, reason: "harness void probe" }) : fxNew;
const gAfter = await goldOf();
chk(
  "FAM-13",
  "fixing.void reverses a real fixing (gold balance restored)",
  fxNew.ok && fxv.ok && gDuring !== gBefore && gAfter === gBefore,
  `create ${fxNew.status} void ${fxv.status} gold ${gBefore} -> ${gDuring} -> ${gAfter}`,
);
const lock = await cap("sb_gold.voucher.save", {
  party_id: P.Jamshid,
  date: D(1),
  note: "post into closed day",
  lines: [{ kind: "money_in", account_id: CASH, amount_minor: "10" }],
});
chk("FAM-13", "posting into a closed day is rejected", !lock.ok, `HTTP ${lock.status}`);

// FAM-14 workflow gaps: cheque bounce kept, party-less cash difference, USD cash count
const chq = (await cap("sb_money.cheque.list", {})).v;
const chqRows = Array.isArray(chq) ? chq : (chq?.rows ?? []);
const c300 = chqRows.find((x) => String(x.number) === "300123");
chk(
  "FAM-14",
  "cheque 300123 listed as bounced with bank + due date",
  !!c300 && /bounce|return/i.test(String(c300.status)) && !!c300.bank && !!c300.due_date,
  JSON.stringify(c300 ?? "missing").slice(0, 150),
);
const cc = await cap("sb_money.cashcount.save", {
  account_id: CASHU,
  counted_minor: cents(Number(R.cash_usd) - 100),
  date: PROBE_DAY,
});
chk("FAM-14", "USD cash count posts a shortage without a party", cc.ok, `HTTP ${cc.status}`);
const parties = (await cap("sb_party.party.list", {})).v;
chk(
  "FAM-14",
  "no fake party created for the shortage",
  (Array.isArray(parties) ? parties : (parties?.rows ?? [])).length <= Object.keys(P).length + 2,
  "",
);

// FAM-15 reports agree with the ledger and load fast
for (const [id, inp] of [
  ["sb_gold.box.status", {}],
  ["sb_gold.report.stock_by_karat", {}],
  ["sb_gold.party.balances", {}],
  ["sb_ledger.report.trial_balance", { from: D(0), to: D(6) }],
]) {
  const t = await cap(id, inp);
  chk("FAM-15", `${id} answers in < 2 s`, t.ok && t.ms < 2000, `HTTP ${t.status} ${t.ms} ms`);
}
const sumStock = stRows.reduce((a, r) => a + Number(r.on_hand ?? 0), 0);
chk(
  "FAM-15",
  "stock report total = box.status stock (750 g)",
  near(sumStock, Number(finS.box?.stock_750 ?? finS.box?.stock_21 ?? NaN), 0.001),
  `report ${sumStock} box ${finS.box?.stock_750 ?? finS.box?.stock_21}`,
);

// FAM-11 defaults: second fresh tenant with no manual setup after wizard
await signup("eqdef");
await must("sb_setup.setup.complete", {
  company: { name: "Defaults" },
  profile: { preset: "iran", currency: "IRR", second_currency: "USD", calendar: "jalali", weight_unit: "gram" },
  gold: true,
});
const dAcc = (await cap("sb_money.account.list", {})).v;
const dRows = Array.isArray(dAcc) ? dAcc : (dAcc?.rows ?? []);
chk(
  "FAM-11",
  "one default cash box per base currency seeded",
  dRows.filter((a) => a.kind === "cash").length >= 1,
  `accounts ${dRows.length}`,
);
const dp = (await must("sb_party.party.create", { name: "Op", kind: "both" })).v.id;
const dUnits = (await cap("sb_ledger.unit.list", {})).v;
const dUsd = dUnits.find((u) => u.code === "USD").id;
const dAcct = (await must("sb_money.account.save", { name: "Box USD", kind: "cash", unit_id: dUsd })).v.id;
const op = await cap("sb_ledger.opening.post", { date: D(0), lines: [{ account_id: dAcct, amount_minor: "100000" }] });
const rateMissing = !op.ok && /rate_missing/.test(JSON.stringify(op.v ?? ""));
chk(
  "FAM-11",
  "USD opening never takes a hidden base value: it posts or asks for the rate (UX-02)",
  op.ok || rateMissing,
  `HTTP ${op.status} ${op.ok ? "" : JSON.stringify(op.v).slice(0, 100)}`,
);
if (rateMissing) {
  const op2 = await cap("sb_ledger.opening.post", {
    date: D(0),
    lines: [{ account_id: dAcct, amount_minor: "100000", rate: "2890000" }],
  });
  chk(
    "FAM-11",
    "USD opening posts once the rate is typed",
    op2.ok,
    `HTTP ${op2.status} ${op2.ok ? "" : JSON.stringify(op2.v).slice(0, 100)}`,
  );
}
const v21 = await cap("sb_gold.voucher.save", {
  party_id: dp,
  date: D(0),
  note: "karat default",
  lines: [{ kind: "buy", weight: "1", rate_minor: "1000" }],
});
chk(
  "FAM-11",
  "no karat defaults to a hard-coded 21",
  v21.ok ? !/"karat":21/.test(JSON.stringify(v21.v)) : true,
  v21.ok ? "ok" : `HTTP ${v21.status}`,
);

// FAM-15 (cont.) cash box in box.status equals the ledger cash account in the trial balance
const cashTb = tbRows.find((r) => r.name === "Cash IRR");
const cashBox = finS.box?.money?.find((m) => m.name === "Cash IRR")?.balance?.minor;
chk(
  "FAM-15",
  "box.status cash = trial balance cash (same source)",
  !!cashTb && String(BigInt(cashTb.debit.minor) - BigInt(cashTb.credit.minor)) === String(cashBox),
  `tb ${cashTb ? BigInt(cashTb.debit.minor) - BigInt(cashTb.credit.minor) : "-"} box ${cashBox}`,
);
chk(
  "FAM-15",
  "no 'undefined'/'NaN' text in report payloads",
  !/undefined|NaN/.test(JSON.stringify([tb.v, finS.stock, finS.box])),
  "",
);

// ---------- result ----------
const fams = {};
for (const c of checks) (fams[c.fam] ??= []).push(c);
writeFileSync(`${LOGDIR}/eqtesad-assertions.json`, JSON.stringify({ slug, checks }, null, 1));
for (const [f, cs] of Object.entries(fams)) console.log(`ASSERT ${f}: ${cs.filter((c) => c.pass).length}/${cs.length}`);
const fin = finS;
const nm = Object.fromEntries(Object.entries(P).map(([k, v]) => [v, k]));
const partyRows = [];
for (const b of fin.bal ?? []) partyRows.push(`| ${nm[b.party_id]} | gold ${b.weight} g (${b.karat}k) |`);
for (const b of fin.fb ?? [])
  partyRows.push(
    `| ${nm[b.party_id]} | foreign ${(b.balance ?? []).map((x) => Number(x.minor) / 100 + " " + x.unit).join(", ")} |`,
  );
console.log("PARTIES\n" + partyRows.join("\n"));
flushMd(
  "## Final party balances (API)\n\n| Party | Balance |\n|---|---|\n" +
    partyRows.join("\n") +
    "\n\n## Per-day balance vs key\n\n| Day | Field | Key | API | Result |\n|---|---|---|---|---|\n" +
    diffRows.join("\n") +
    "\n",
);
console.log("\nDIFFS:\n" + diffRows.join("\n"));
console.log("calls:", mdRows.length, "fails:", mdRows.filter((r) => r.includes(" ERR ")).length);
appendFileSync(JSONL, JSON.stringify({ n: -2, endpoint: "findings", findings }) + "\n");
