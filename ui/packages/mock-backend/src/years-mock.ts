import { type IsoDate, isoDate } from "@sarbast/client-core";
import type { Store } from "./store";
import { today } from "./store";

type Fail = (code: string, path?: string) => never;

const persian = new Intl.DateTimeFormat("en-US-u-ca-persian", { month: "numeric", day: "numeric", timeZone: "UTC" });

/** First day of the fiscal year that begins in Gregorian year `y`; 03-20 and 03-21 mean Nowruz. */
function startIn(monthDay: string, y: number): string {
  if (monthDay !== "03-20" && monthDay !== "03-21") return `${y}-${monthDay}`;
  const day = [19, 20, 21, 22].find((d) => persian.format(Date.UTC(y, 2, d, 12)) === "1/1") ?? 21;
  return `${y}-03-${day}`;
}

const before = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

function fiscalYears(store: Store, closings: ReadonlySet<string>) {
  const md = store.settings.company.fiscal_year_start || "01-01";
  const now: string = today(store);
  const dates = [...store.invoices.map((i) => i.date as string), ...store.journals.map((j) => j.date as string)];
  const first = dates.reduce((a, b) => (b < a ? b : a), now);
  const last = dates.reduce((a, b) => (b > a ? b : a), now);
  const lock = store.closedDays?.at(-1) ?? "";
  const years = [];
  for (let y = Number(first.slice(0, 4)) - 1; y <= Number(last.slice(0, 4)); y++) {
    const from = startIn(md, y);
    const to = before(startIn(md, y + 1));
    if (to < first || from > last) continue;
    years.unshift({
      from: isoDate(from),
      to: isoDate(to),
      closed: lock >= to,
      closing_due: to < now && ![...closings].some((d) => d >= to) && dates.some((d) => d <= to),
      drafts: store.invoices.filter((i) => i.status === "draft" && i.date <= to && i.date > lock).length,
    });
  }
  return { today: isoDate(now), years };
}

export function yearHandlers(store: Store, fail: Fail) {
  /** The last days of the years whose closing entry is written. */
  const closings = new Set<string>();
  return {
    "core.years.list": () => fiscalYears(store, closings),
    "core.years.close": ({ date }: { date: IsoDate }) => {
      const year = fiscalYears(store, closings).years.find((y) => y.to === date);
      if (!year || date >= today(store)) fail("validation", "date");
      if (year.drafts) fail("validation", "drafts");
      if (year.closing_due && store.periods.some((p) => p.status === "locked" && p.month.startsWith(date.slice(0, 7))))
        fail("period_closed");
      closings.add(date);
      store.closedDays = [...new Set([...(store.closedDays ?? []), date])].sort();
      return { ok: true, number: null };
    },
  };
}
