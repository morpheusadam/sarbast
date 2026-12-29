import type { ShopDashboard } from "@sarbast/client-core";
import type { IsoDate } from "@sarbast/client-core";
import { addDaysIso, periodStart } from "../lib";

export const HOME_PERIODS = ["today", "week", "month", "year", "custom"] as const;
export type HomePeriod = (typeof HOME_PERIODS)[number];

export interface HomeRange {
  from: IsoDate;
  to: IsoDate;
  prev_from: IsoDate;
  prev_to: IsoDate;
}

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * The chosen period and the one before it, compared like with like: the same number of days from the start of the
 * earlier week, month or year. Today is compared with the same weekday a week ago.
 */
export function homeRange(
  today: IsoDate,
  period: HomePeriod,
  locale: string,
  custom: { from: string; to: string },
  persian = locale === "fa",
  /** First day of the running fiscal year: what "year" counts from, in place of the calendar year. */
  yearStart?: IsoDate,
): HomeRange {
  if (period === "custom") {
    const to = (custom.to || today) as IsoDate;
    const from = (custom.from && custom.from <= to ? custom.from : to) as IsoDate;
    const prev_to = addDaysIso(from, -1);
    return { from, to, prev_from: addDaysIso(prev_to, -days(from, to)), prev_to };
  }
  if (period === "today") {
    const before = addDaysIso(today, -7);
    return { from: today, to: today, prev_from: before, prev_to: before };
  }
  const fiscal = period === "year" && yearStart && yearStart <= today ? yearStart : null;
  const from = fiscal ?? (periodStart(today, period, locale, persian) as IsoDate);
  const prev_from = fiscal
    ? addDaysIso(fiscal, -365)
    : (periodStart(addDaysIso(from, -1), period, locale, persian) as IsoDate);
  const same = addDaysIso(prev_from, days(from, today));
  const end = addDaysIso(from, -1);
  return { from, to: today, prev_from, prev_to: same < end ? same : end };
}

/** Change against the earlier period in whole percent; null when there is nothing to compare with. */
export function change(amountMinor: string, prevMinor: string): number | null {
  const now = BigInt(amountMinor);
  const before = BigInt(prevMinor);
  if (before === 0n) return null;
  const base = before < 0n ? -before : before;
  return Number(((now - before) * 100n) / base);
}

/** About how many US cents an amount of the base currency is at today's rate (base units for one dollar). */
export function dollarCents(amountMinor: string, rate: string, scale: number): string | null {
  const [whole = "0", part = ""] = rate.split(".");
  const micro = BigInt(whole + part.padEnd(6, "0").slice(0, 6));
  if (micro <= 0n) return null;
  return String((BigInt(amountMinor) * 100n * 1_000_000n) / (micro * 10n ** BigInt(scale)));
}

/**
 * Nothing at all to show yet: no sale, no goods and no money anywhere. A shop that has only opening balances,
 * purchases or cheques already has figures.
 */
export function isBareShop(d: ShopDashboard): boolean {
  const { counts, cash, received, cheques, debts, bills, expenses } = d;
  const zero = (m?: { minor: string }) => !m || m.minor === "0";
  return (
    counts.invoices === 0 &&
    !counts.items &&
    zero(cash?.amount) &&
    !cash?.foreign.length &&
    zero(received?.amount) &&
    zero(expenses?.amount) &&
    !debts?.count &&
    !bills?.count &&
    !(cheques && [cheques.received, cheques.issued].some((s) => s.overdue.count + s.today.count + s.week.count > 0))
  );
}
