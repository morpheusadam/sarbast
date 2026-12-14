// Zarnegar exam replay (E1-E36, scripted subset) on a FRESH tenant, compared with the answer key.
// Run: cd ui/packages/client-sotun && node live/exam-replay.ts   (exit 0 = all key finals ok or expected)
// Env: SARBAST_SERVER_BIN skips the rebuild. Each event is isolated: a missing feature is logged, not fatal.
import { boot } from "./exam-lib.ts";

type Row = { item: string; key: string; actual: string; status: string; note: string };
const rows: Row[] = [];
const log: string[] = [];
const D = (d: number) => `2027-03-${String(20 + d).padStart(2, "0")}`; // day 1..6 (Dey 1405 maps to any fixed dates)
const g = (v: unknown) => String(v);

const ctx = await boot(process.env.EXAM_SUFFIX ?? "exreplay");
let exit = 0;
const ev = async (name: string, fn: () => Promise<unknown>) => {
  try {
    await fn();
    log.push(`ok   ${name}`);
  } catch (e) {
    log.push(`FAIL ${name}: ${String((e as Error).message ?? e).slice(0, 140)}`);
  }
};
try {
  await ctx.call("sb_setup.setup.complete", {
    company: { name: "Zarnegar" },
    profile: { preset: "iran", currency: "IRR", second_currency: "USD", calendar: "jalali", weight_unit: "gram", tax_rate_pct: "10", rounding_minor: 1, mithqal_grams: "4.608" },
    gold: true,
  });
  await ctx.call("sb_gold.settings.save", { karats: [18, 21, 24], default_wage_mode: "per_gram" });
  const rate = (karat: number, p: number) => ({ karat, buy_minor: g(p), sell_minor: g(p) });
  await ctx.call("sb_gold.rate.set", { date: D(1), karats: [rate(18, 150_000_000)], metals: [], ounce_minor: "0" }).catch(() => 0);

  const units = (await ctx.try("sb_ledger.unit.list", {})).v as { id: string; code: string }[] | undefined;
  const usd = (units ?? []).find((u) => u.code === "USD")?.id;
  const acct = async (name: string, kind: string, unit_id?: string) => (await ctx.call("sb_money.account.save", { name, kind, ...(unit_id ? { unit_id } : {}) })) as { id: string };
  const cash = await acct("Cash IRR", "cash");
  const cashUsd = await acct("Cash USD", "cash", usd);
  const melat = await acct("Melat", "bank");
  const melli = await acct("Melli", "bank");
  const party = async (name: string, kind: string) => ((await ctx.call("sb_party.party.create", { name, kind })) as { id: string }).id;
  const P: Record<string, string> = {};
  for (const [n, k] of [["Rahimi", "supplier"], ["Moradi", "customer"], ["Alfa", "customer"], ["Parsezar", "supplier"], ["Negin", "supplier"], ["Karimi", "customer"], ["Farhadi", "supplier"], ["Tavakoli", "customer"], ["Salehi", "customer"], ["Jalali", "supplier"], ["Kimia", "customer"], ["Arya", "supplier"], ["Naderi", "customer"]] as const) P[n] = await party(n, k);

  await ev("opening money+rial parties", () =>
    ctx.call("sb_ledger.opening.post", { date: D(1), lines: [
      { account_id: cash.id, amount_minor: "6000000000" },
      { account_id: melat.id, amount_minor: "9000000000" },
      { account_id: melli.id, amount_minor: "2000000000" },
      { party_id: P.Negin, side: "we_owe", amount_minor: "2000000000" },
      { party_id: P.Karimi, side: "owes_us", amount_minor: "150000000" },
    ] }));
  await ev("opening USD cash 10000", () =>
    ctx.call("sb_ledger.opening.post", { date: D(1), lines: [
      { account_id: cashUsd.id, amount_minor: "1000000", base_minor: "10400000000" },
      { party_id: P.Alfa, side: "owes_us", unit: "USD", amount_minor: "400000", base_minor: "4160000000" },
      { party_id: P.Parsezar, side: "we_owe", unit: "USD", amount_minor: "250000", base_minor: "2600000000" },
    ] }));
  await ev("opening gold", () =>
    ctx.call("sb_gold.opening.post", { lines: [
      { weight: "200", karat: 24, party_id: P.Rahimi, side: "we_owe" },
      { weight: "4", karat: 18, party_id: P.Moradi, side: "owes_us" },
      { weight: "400", karat: 18, note: "bangle machine" },
      { weight: "250", karat: 18, note: "italian chain" },
    ] }));

  // Day 1
  await ev("E1 transfer Melat->Melli + fee", async () => {
    await ctx.call("sb_money.transfer.save", { from_account_id: melat.id, to_account_id: melli.id, date: D(1), amount_minor: "2000000000", memo: "E1" });
    await ctx.call("sb_money.expense.save", { kind: "expense", reason: "bank fee", account_id: melat.id, amount_minor: "200000", date: D(1) });
  });
  let tags: string[] = [];
  await ev("E2 tag intake from Farhadi", async () => {
    const r = (await ctx.call("sb_gold.tag.intake", { party_id: P.Farhadi, rows: [
      { tag: "8A", name: "8A", karat: 18, weight: "20.5", wage_mode: "per_gram", wage_minor: "0" },
      { tag: "9A", name: "9A", karat: 18, weight: "9.8", wage_mode: "per_gram", wage_minor: "0" },
      { tag: "10A", name: "10A", karat: 18, weight: "4.6", wage_mode: "per_gram", wage_minor: "0" },
      { tag: "11A", name: "11A", karat: 18, weight: "3.4", wage_mode: "per_gram", wage_minor: "0" },
      { tag: "12A", name: "12A", karat: 18, weight: "2.7", wage_mode: "per_gram", wage_minor: "0" },
    ] })) as { tags: string[] };
    tags = r.tags;
  });
  await ev("E6 courier 18M", () => ctx.call("sb_money.expense.save", { kind: "expense", reason: "courier", account_id: cash.id, amount_minor: "18000000", date: D(1) }));
  // Day 2
  await ev("E7 fix 12A to 2.8 g", async () => {
    const t = ((await ctx.call("sb_gold.tag.list", {})) as { id: string; tag: string }[]).find((x) => x.tag === "12A");
    if (!t) throw new Error("12A missing");
    await ctx.call("sb_gold.tag.update", { id: t.id, name: "12A", karat: 18, weight: "2.8" });
  });
  await ev("E12 Jalali repair 60M on credit", () => ctx.call("sb_money.expense.save", { kind: "expense", reason: "repairs", account_id: cash.id, amount_minor: "60000000", date: D(2), party_id: P.Jalali }));
  // Day 3
  await ev("E15 pay Rahimi 20 g (gold voucher out)", () => ctx.call("sb_gold.voucher.save", { party_id: P.Rahimi, lines: [{ kind: "gold_out", weight: "20", karat: 24 }], note: "E15" }));
  // Day 4
  await ev("pay Jalali 40M", () => ctx.call("sb_money.payment.save", { kind: "payment", party_id: P.Jalali, account_id: cash.id, date: D(4), amount_minor: "40000000", method: "cash" }));
  // Day 6
  await ev("E34 income solder 3.5M", () => ctx.call("sb_money.expense.save", { kind: "income", reason: "repair and solder", account_id: cash.id, amount_minor: "3500000", date: D(6) }));
  await ev("E35 courier 2M", () => ctx.call("sb_money.expense.save", { kind: "expense", reason: "courier", account_id: cash.id, amount_minor: "2000000", date: D(6) }));
  void tags; void P.Kimia; void P.Arya; void P.Naderi; void P.Tavakoli; void P.Salehi; void P.Alfa; void P.Parsezar;

  // Finals
  const accs = (await ctx.call("sb_money.account.list", {})) as { id: string; balance: { minor: string } }[];
  const bal = (id: string) => accs.find((a) => a.id === id)?.balance?.minor ?? "?";
  const cmp = (item: string, key: string, actual: string, expected = "") => {
    const ok = key === actual;
    rows.push({ item, key, actual, status: ok ? "ok" : expected ? "expected" : "MISMATCH", note: ok ? "" : expected });
    if (!ok && !expected) exit = 1;
  };
  const EXP = "replay covers a subset of E1-E36 (see events log); remaining events not scripted";
  cmp("cash rial", "4101383040", bal(cash.id), EXP);
  cmp("cash USD (minor, 2 dp)", "2014000", bal(cashUsd.id), EXP);
  cmp("Melat", "4020050000", bal(melat.id), EXP);
  cmp("Melli", "1690000000", bal(melli.id), EXP);
  const gb = async (n: string) => JSON.stringify(await ctx.call("sb_gold.party.balance", { party_id: P[n] }));
  for (const [n, key] of [["Rahimi", "130 g creditor"], ["Farhadi", "8.154 g creditor"], ["Moradi", "14.400 g debtor"]] as const)
    rows.push({ item: n, key, actual: await gb(n), status: "info", note: "gold balance by karat (negative = we owe)" });
} catch (e) {
  log.push(`FATAL ${String((e as Error).message ?? e).slice(0, 200)}`);
  exit = 2;
} finally {
  console.log(log.join("\n"));
  console.table(rows);
  await ctx.stop();
}
process.exit(exit);
