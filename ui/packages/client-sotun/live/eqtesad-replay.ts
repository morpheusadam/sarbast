// Eqtesad exercise replay through the Sarbast backend API (item 5). Repeatable: fresh account + tenant each run.
import { readFileSync, appendFileSync } from "node:fs";
import { cap, must, signup, setEvent, flushMd, resetLog, JSONL, mdRows } from "./eqtesad-lib.mjs";

const KEY = JSON.parse(readFileSync(new URL("./eqtesad-key.json", import.meta.url), "utf8"));
const R = KEY.result;
const SLUG = process.env.EQ_SLUG ?? "eqapi";
const D = (n) => `2026-12-${25 + n}`; // 0 = opening 25 Dec; day 1..6 = 5..10 Dey 1405 = 26..31 Dec
const T = (toman) => String(BigInt(Math.round(Number(toman))) * 10n); // toman -> rial minor (string)
const rial = (toman) => BigInt(String(toman).split(".")[0]) * 10n;
const cents = (usd) => String(Math.round(Number(usd) * 100));
const f3 = (x) => Number(x).toFixed(3);

resetLog();
await signup(SLUG);
const diffRows = [];
const findings = [];
const finding = (ev, area, text, exp, act, sev = "med") => findings.push({ ev, area, text, exp, act, sev });

// ---------- setup ----------
setEvent("setup");
await must("sb_setup.setup.complete", { company: { name: "Eqtesad API" }, profile: { preset: "iran", currency: "IRR", second_currency: "USD", calendar: "jalali", weight_unit: "gram", tax_rate_pct: "0", rounding_minor: 1, mithqal_grams: "4.3318" }, gold: true });
await must("sb_gold.settings.save", { karats: [18, 24], default_wage_mode: "per_gram", ref_karat: 18 }); // report stock in 750 directly (G5a)
const units = (await cap("sb_ledger.unit.list", {})).v;
const USD = units.find((u) => u.code === "USD").id;
const acct = async (name, unit_id) => (await must("sb_money.account.save", unit_id ? { name, kind: "cash", unit_id } : { name, kind: name === "Bank Melat" ? "bank" : "cash" })).v.id;
const CASH = await acct("Cash IRR");
const CASHU = await acct("Cash USD", USD);
const BANK = await acct("Bank Melat");
const P = {};
for (const n of ["Radnia", "Salem", "Mohsen", "Mehrazin", "Borhan", "Negin", "Zartab", "Amin", "Mahan", "Jawad", "Barani", "Jamshid"]) P[n] = (await must("sb_party.party.create", { name: n, kind: "both" })).v.id;

const vch = (ev, party, date, lines, note) => { setEvent(ev); return must("sb_gold.voucher.save", { party_id: P[party], date, note: note ?? ev, lines }); };
// buy gold (750) paid in USD from the USD box at fx (toman per USD); gold priced so toman value matches the exercise
const buy = (w, toman) => ({ kind: "buy", weight: String(w), karat: 18, rate_minor: String(Math.round(Number(rial(toman)) / Number(w))) });
const usdOut = (usd, fx) => ({ kind: "money_out", account_id: CASHU, unit_id: USD, amount_minor: cents(usd), base_minor: T(usd * fx) });
const usdIn = (usd, fx) => ({ kind: "money_in", account_id: CASHU, unit_id: USD, amount_minor: cents(usd), base_minor: T(usd * fx) });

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
    cash_usd: money["Cash USD"] ? (money["Cash USD"].unit === "USD" ? num(money["Cash USD"].minor) / 100 : "unit=" + money["Cash USD"].unit + ":" + money["Cash USD"].minor) : "missing",
    stock_750_g: Number((stock?.rows ?? []).reduce((a, r) => a + num(r.on_hand), 0)), // ref_karat 18: already 750 grams
    coins: stock?.rows?.filter?.((r) => /coin|sekke|emami/i.test(r.item ?? "")).length,
  };
  const pb = {};
  for (const p of bal ?? []) pb[p.name ?? p.party_name ?? p.party_id] = p;
  console.log(`\n== snapshot ${label}\n got:`, JSON.stringify(got), "\n parties:", JSON.stringify(bal).slice(0, 700), "\n foreign:", JSON.stringify(fb).slice(0, 400), "\n stock:", JSON.stringify(stock?.rows).slice(0, 400));
  for (const [k, e] of Object.entries(expect ?? {})) {
    const a = got[k];
    const ok = typeof a === "number" ? Math.abs(a - Number(e)) < (k.endsWith("_g") ? 0.01 : 0.5) : String(a) === String(e);
    diffRows.push(`| ${label} | ${k} | ${e} | ${a} | ${ok ? "OK" : "DIFF"} |`);
  }
  return snap;
}

// ---------- opening ----------
setEvent("OPEN");
const FX0 = 284000;
await must("sb_ledger.opening.post", { date: D(0), lines: [{ account_id: CASH, amount_minor: T(2_500_000_000) }, { account_id: BANK, amount_minor: T(6_000_000_000) }, { account_id: CASHU, amount_minor: cents(608000), base_minor: T(608000 * FX0) }, { party_id: P.Zartab, side: "owes_us", unit: "USD", amount_minor: cents(5000), base_minor: T(5000 * FX0) }] });
await must("sb_gold.opening.post", { lines: [{ weight: "120", karat: 18, party_id: P.Mahan, side: "owes_us" }] });
const emami = (await must("sb_gold.coin.save", { name: "Emami", weight: "8.133", purity: "900", buy_minor: T(249_000_000), sell_minor: T(252_500_000) })).v.id;
await must("sb_gold.coin.move", { side: "opening", coin_id: emami, qty: 25, price_minor: T(249_000_000), date: D(0) });
setEvent("OPEN cheque 300123");
await vch("OPEN cheque 300123", "Mehrazin", D(0), [{ kind: "claim_money", amount_minor: T(400_000_000), note: "opening: owes for cheque 300123" }]);
await must("sb_money.payment.save", { kind: "receipt", party_id: P.Mehrazin, account_id: BANK, amount_minor: T(400_000_000), date: D(0), method: "cheque", cheque_number: "300123", cheque_bank: "Melli", cheque_due_date: D(2) });
await snapshot("opening", { cash_t: 2_500_000_000, bank_t: 6_000_000_000, cash_usd: 608000 });

// ---------- DAY 1 ----------
const ev = async (name, fn) => { setEvent(name); try { await fn(); } catch (e) { console.log("  EXC", name, String(e).slice(0, 200)); finding(name, "exception", String(e).slice(0, 200), "-", "script error"); } };
await ev("E02a", () => vch("E02a", "Radnia", D(1), [buy(458.937, 11_368_000_000), usdOut(40000, 284200)]));
await ev("E02b", () => vch("E02b", "Radnia", D(1), [buy(457.232, 11_368_000_000), usdOut(40000, 284200)]));
await ev("E03", () => vch("E03", "Salem", D(1), [buy(685.212, 17_052_000_000), usdOut(57000, 284200)]));
await ev("E04", () => vch("E04", "Salem", D(1), [buy(575.716, 50000 * 284150), usdOut(50000, 284150), buy(115.143, 10000 * 284150), usdOut(10000, 284150), buy(230.286, 20000 * 284150), usdOut(20000, 284150)]));
await ev("E05", () => vch("E05", "Radnia", D(1), [buy(344.202, 8_526_000_000), usdOut(30000, 284200)]));
await ev("E06", () => vch("E06", "Salem", D(1), [buy(801.081, 19_880_000_000), usdOut(70000, 284000)]));
await ev("E07", () => vch("E07", "Radnia", D(1), [buy(1649.54, 40_669_200_000), usdOut(143000, 284400)]));
await ev("E08", async () => { await cap("sb_ledger.close.day", { date: D(1) }); });
await snapshot("D1", { cash_t: 2_500_000_000, bank_t: 6_000_000_000, cash_usd: 148000, stock_750_g: 5317.349 });

// ---------- DAY 2 ----------
await ev("E09", () => vch("E09", "Radnia", D(2), [buy(579.045, 14_430_000_000), usdOut(50000, 288600), buy(577.974, 14_430_000_000), usdOut(50000, 288600)]));
await ev("E10", () => vch("E10", "Salem", D(2), [buy(346.784, 8_658_000_000), usdOut(30000, 288600), buy(173.472, 4_329_000_000), usdOut(15000, 288600), usdOut(3000, 288600)]));
await ev("E11", async () => {
  await must("sb_money.expense.save", { kind: "expense", reason: "Rent", account_id: BANK, amount_minor: T(450_000_000), date: D(2) });
  await must("sb_money.expense.save", { kind: "expense", reason: "Bank fee", account_id: BANK, amount_minor: T(24_000), date: D(2) });
});
await ev("E12", async () => { await cap("sb_gold.report.stock_by_karat", {}, "control number 6994.730 vs system"); });
await snapshot("D2", { stock_750_g: 6994.624, cash_t: 2_500_000_000, bank_t: 5_549_976_000, cash_usd: 0 });

// ---------- DAY 3 ----------
const FX3 = 288600;
await ev("E13", async () => {
  await vch("E13 ship", "Borhan", D(3), [{ kind: "gold_out", weight: "5000", fineness: 995 }]);
  setEvent("E13 courier");
  const r = await cap("sb_money.expense.save", { kind: "expense", reason: "Courier to Sulaymaniyah", party_id: P.Amin, amount_minor: T(1750 * FX3), date: D(3) }, "courier on credit to Amin (USD 1750) - no account");
  if (!r.ok) await vch("E13 courier", "Amin", D(3), [{ kind: "debt_money", amount_minor: T(1750 * FX3), note: "courier USD 1750" }]);
});
const fix = [[3943.5, 100, 1], [3949.2, 200, 1], [3946.1, 200, 2], [3958.5, 200, 1]];
const OZ = 31.99;
let fi = 0;
for (const [oz, prem, kg] of fix) {
  fi++;
  await ev(`E${fi < 3 ? 14 : 15} fixing${fi}`, async () => {
    const usd = kg * (oz * OZ + prem);
    const g = (kg * 1326.666).toFixed(3);
    await must("sb_gold.fixing.create", { party_id: P.Borhan, date: D(3), grams_21: g, karat: 18, rate_minor: String(Math.round((usd * FX3 * 10) / Number(g))) });
  });
}
await ev("E16", () => vch("E16", "Borhan", D(3), [{ kind: "money_in", third_party_id: P.Negin, unit: "USD", amount_minor: cents(400000), base_minor: T(400000 * FX3) }]));
await snapshot("D3", { cash_usd: 0 });

// ---------- DAY 4 ----------
await ev("E17", async () => {
  await vch("E17", "Negin", D(4), [usdIn(397600, 286100)]);
  await must("sb_money.expense.save", { kind: "expense", reason: "FX transfer fee", party_id: P.Negin, amount_minor: T(2400 * 286100), date: D(4) });
});
const accTR = async (name, who, toman, acctNo) => {
  setEvent(`${name} transfer_read`);
  const rq = await must("sb_money.transfer_read.create", { party_id: P.Radnia, account_ref: acctNo, amount_minor: T(toman), date: D(4) });
  const rid = rq.v?.id;
  await must("sb_money.transfer_read.assign", { request_id: rid, party_id: P[who], amount_minor: T(toman), date: D(4) });
  await must("sb_money.transfer_read.announce", { request_id: rid, party_id: P[who], amount_minor: T(toman), date: D(4), tracking_code: `TRK-${acctNo}` });
};
await ev("E18", async () => {
  await vch("E18 gold", "Radnia", D(4), [buy(923.149, 22_888_000_000)]);
  await vch("E18 usd", "Mohsen", D(4), [usdOut(80000, 286100)]);
});
await ev("E19", async () => { for (const [n, a] of [[1, 6e9], [2, 6e9], [4, 5.888e9], [3, 4e9]]) await accTR(`E19 acc${n}`, "Mohsen", a, `ACC-${n}`); });
await ev("E20", async () => { await accTR("E20 acc10", "Mohsen", 1e9, "ACC-10"); });
await ev("E21", async () => {
  const tJ = 115115 * 286000, goldT = 24_816_474_000;
  await vch("E21 usd", "Jawad", D(4), [usdOut(115115, 286000)]);
  await vch("E21 gold", "Salem", D(4), [{ kind: "buy", weight: "1000", karat: 18, rate_minor: String(Math.round((goldT * 10) / 1000)) }]);
  await vch("E21 pay", "Jawad", D(4), [{ kind: "money_in", third_party_id: P.Salem, amount_minor: T(goldT) }, { kind: "money_in", account_id: BANK, amount_minor: T(tJ - goldT) }]);
});
await ev("E22", async () => {
  await vch("E22 gold", "Radnia", D(4), [buy(230.68, 5_730_000_000)]);
  await vch("E22 usd", "Barani", D(4), [usdOut(20000, 286500)]);
  await accTR("E22 acc5", "Barani", 5_730_000_000, "ACC-5");
});
await ev("E23", async () => {
  await vch("E23 gold", "Radnia", D(4), [buy(231.757, 5_730_000_000)]);
  await vch("E23 usd", "Jamshid", D(4), [usdOut(20000, 286500)]);
  await vch("E23 jamshid pays our bank", "Jamshid", D(4), [{ kind: "money_in", account_id: BANK, amount_minor: T(5_730_000_000) }]);
  await vch("E23 we pay acc6", "Radnia", D(4), [{ kind: "money_out", account_id: BANK, amount_minor: T(5_730_000_000) }]);
  await must("sb_money.expense.save", { kind: "expense", reason: "Bank fee", account_id: BANK, amount_minor: T(24_000), date: D(4) });
});
await ev("E24", async () => {
  await vch("E24 gold", "Radnia", D(4), [buy(811.909, 20_055_000_000)]);
  await vch("E24 usd", "Mohsen", D(4), [usdOut(70000, 286500)]);
  for (const [n, a] of [[7, 7e9], [8, 7e9], [9, 6.055e9]]) await accTR(`E24 acc${n}`, "Mohsen", a, `ACC-${n}`);
});
await ev("E25", async () => { await cap("sb_ledger.close.day", { date: D(4) }); });
await snapshot("D4", { bank_t: 13_656_368_000 });

// ---------- DAY 5 ----------
await ev("E26", async () => {
  await vch("E26", "Mahan", D(5), [{ kind: "gold_in", weight: "52.300", fineness: 735 }, { kind: "money_out", account_id: CASH, amount_minor: T(1_200_000) }], "lab result + assay fee paid for Mahan");
});
await ev("E27", async () => {
  await must("sb_gold.coin.move", { side: "sell", coin_id: emami, qty: 10, party_id: P.Mehrazin, price_minor: T(252_500_000), date: D(5), payments: [{ method: "transfer", account_id: BANK, amount_minor: T(1_000_000_000) }] });
});
await ev("E28", async () => {
  await vch("E28", "Zartab", D(5), [usdIn(3000, 287000), { kind: "money_in", account_id: BANK, amount_minor: T(2000 * 287000), note: "USD 2000 settled in toman" }]);
});
await ev("E29", async () => {
  const l = (await must("sb_money.cheque.list", {})).v;
  const c = (Array.isArray(l) ? l : l?.rows ?? []).find((x) => String(x.number) === "300123");
  if (!c) { finding("E29", "cheque", "cheque 300123 not found in cheque list", "present", "missing", "high"); return; }
  await must("sb_money.cheque.set_status", { id: c.id, status: "deposited", date: D(5) });
  await must("sb_money.cheque.set_status", { id: c.id, status: "bounced", date: D(5) });
});
await ev("E30", () => vch("E30", "Borhan", D(5), [{ kind: "money_in", third_party_id: P.Negin, unit: "USD", amount_minor: cents(150000), base_minor: T(150000 * 287000) }]));
await snapshot("D5", {});

// ---------- DAY 6 ----------
const FX6 = 287000;
await ev("E31", async () => {
  await vch("E31", "Negin", D(6), [usdIn(149100, FX6)]);
  await must("sb_money.expense.save", { kind: "expense", reason: "FX transfer fee", party_id: P.Negin, amount_minor: T(900 * FX6), date: D(6) });
});
await ev("E32", async () => {
  await vch("E32 bar", "Borhan", D(6), [{ kind: "buy", weight: "200", fineness: 995, rate_minor: String(Math.round((25254.9 * FX6 * 10) / 200)) }]);
  await vch("E32 courier", "Amin", D(6), [{ kind: "debt_money", amount_minor: T(70 * FX6), note: "courier USD 70" }]);
});
await ev("E33", async () => {
  await must("sb_gold.fixing.create", { party_id: P.Mahan, date: D(6), grams_21: "68.745", karat: 18, rate_minor: String(Math.round(17_107_940_000 / 68.745)) }); // grams_21 = weight IN `karat` (750 here), never pre-convert to 21k; 68.746 g750 is 1 mg above the 51559 mg fine balance after half-up rounding (G2), 68.745 clears it exactly
  await vch("E33 pay", "Mahan", D(6), [{ kind: "money_in", account_id: BANK, amount_minor: T(1_000_000_000) }]);
  await must("sb_money.payment.save", { kind: "receipt", party_id: P.Mahan, account_id: BANK, amount_minor: T(711_994_000), date: D(6), method: "cheque", cheque_number: "500777", cheque_bank: "Saderat", cheque_due_date: "2027-01-14" });
});
await ev("E34", async () => {
  await vch("E34", "Mehrazin", D(6), [{ kind: "money_in", account_id: CASH, amount_minor: T(1_000_000_000) }, { kind: "buy", weight: "37", karat: 18, rate_minor: String(Math.round((920_772_000 * 10) / 37)) }]);
});
await ev("E35", async () => {
  const r = await cap("sb_money.cashcount.save", { account_id: CASHU, counted_minor: cents(244485), date: D(6), base_minor: T(100*FX6) });
  if (!r.ok) finding("E35", "cashcount", `cashcount.save rejected: ${JSON.stringify(r.v).slice(0, 160)}`, "count -$100 posts a shortfall expense", "no way found via API with these inputs", "low");
});
await ev("E36", async () => {
  await vch("E36 amin", "Amin", D(6), [usdOut(1820, FX6)]);
  await must("sb_money.expense.save", { kind: "expense", reason: "Salaries", account_id: BANK, amount_minor: T(360_000_000), date: D(6) });
});
await ev("E37", async () => { await cap("sb_ledger.close.day", { date: D(6) }); });
await snapshot("D6 final", { cash_t: Number(R.cash_t), bank_t: Number(R.bank_t), cash_usd: Number(R.cash_usd), stock_750_g: Number(R.inv_750) + Number(R.inv995) * 995 / 750 });

const fin = await snapshot("D6 parties", {});
const nm = Object.fromEntries(Object.entries(P).map(([k, v]) => [v, k]));
const partyRows = [];
for (const b of fin.bal ?? []) partyRows.push(`| ${nm[b.party_id]} | gold ${b.weight} g (${b.karat}k) |`);
for (const b of fin.fb ?? []) partyRows.push(`| ${nm[b.party_id]} | foreign ${(b.balance ?? []).map((x) => Number(x.minor) / 100 + " " + x.unit).join(", ")} |`);
console.log("PARTIES\n" + partyRows.join("\n"));
flushMd("## Final party balances (API)\n\n| Party | Balance |\n|---|---|\n" + partyRows.join("\n") + "\n\n## Per-day balance vs key\n\n| Day | Field | Key | API | Result |\n|---|---|---|---|---|\n" + diffRows.join("\n") + "\n");
console.log("\nDIFFS:\n" + diffRows.join("\n"));
console.log("calls:", mdRows.length, "fails:", mdRows.filter((r) => r.includes(" ERR ")).length);
appendFileSync(JSONL, JSON.stringify({ n: -2, endpoint: "findings", findings }) + "\n");
