import { decAbs, decCmp, decSum, type Money } from "@sarbast/client-core";

/** One balance head: what parties owe us, what we owe them, and the net (positive = they owe us). */
export interface Head<T> {
  key: T;
  owed: string;
  owe: string;
  net: string;
  parties: number;
}

export interface WeightRow {
  party_id: string;
  karat: number;
  weight: string;
}

/** Weight heads (Tahesab «راس مانده وزنی»): totals per karat across every party. */
export function weightHeads(rows: readonly WeightRow[]): Head<number>[] {
  const karats = [...new Set(rows.map((r) => r.karat))].sort((a, b) => b - a);
  return karats.map((k) => {
    const mine = rows.filter((r) => r.karat === k && decCmp(r.weight, "0") !== 0);
    const owed = decSum(mine.filter((r) => decCmp(r.weight, "0") > 0).map((r) => r.weight));
    const owe = decSum(mine.filter((r) => decCmp(r.weight, "0") < 0).map((r) => decAbs(r.weight)));
    return {
      key: k,
      owed,
      owe,
      net: decSum([owed, `-${owe}`]),
      parties: new Set(mine.map((r) => r.party_id)).size,
    };
  });
}

export interface MoneyParty {
  balance: Money;
}

/** Money heads (Tahesab «راس مانده مالي»): totals per currency; `unit` "" keeps every currency. */
export function moneyHeads(parties: readonly MoneyParty[], unit: string): Head<string>[] {
  const units = [...new Set(parties.map((p) => p.balance.unit))].filter((u) => unit === "" || u === unit).sort();
  return units.map((u) => {
    const mine = parties.filter((p) => p.balance.unit === u && BigInt(p.balance.minor) !== 0n);
    const owed = mine.reduce((s, p) => (BigInt(p.balance.minor) > 0n ? s + BigInt(p.balance.minor) : s), 0n);
    const owe = mine.reduce((s, p) => (BigInt(p.balance.minor) < 0n ? s - BigInt(p.balance.minor) : s), 0n);
    return { key: u, owed: String(owed), owe: String(owe), net: String(owed - owe), parties: mine.length };
  });
}

export interface BreakdownRow {
  party_id: string;
  name: string;
  weights: { karat: number; weight: string }[];
  money: Money | null;
}

/** Sub-account breakdown (Tahesab «تفکیک ته حساب»): one line per party; `hideZero` drops settled parties. */
export function breakdown(
  parties: readonly { id: string; name: string; balance: Money }[],
  weights: readonly WeightRow[],
  opts: { hideZero: boolean; unit: string },
): BreakdownRow[] {
  const out: BreakdownRow[] = parties.map((p) => ({
    party_id: p.id,
    name: p.name,
    weights: weights
      .filter((w) => w.party_id === p.id && decCmp(w.weight, "0") !== 0)
      .sort((a, b) => b.karat - a.karat)
      .map((w) => ({ karat: w.karat, weight: w.weight })),
    money: BigInt(p.balance.minor) !== 0n && (opts.unit === "" || p.balance.unit === opts.unit) ? p.balance : null,
  }));
  return out.filter((r) => !opts.hideZero || r.weights.length > 0 || r.money !== null);
}
