import {
  CapabilityError,
  capQuery,
  errorEnvelope,
  type FiscalYear,
  type IsoDate,
  useCoreClient,
} from "@sarbast/client-core";
import { dirOf, useCalendar, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  gregorianToJalali,
  setWorkingDate,
} from "@sarbast/ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarRange, History, Lock } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { setSaveGuard, useCoreQuery } from "./lib";
import { useClassic, useShop } from "./shop";

/*
 * Fiscal years of the Sales & Inventory edition. The server derives them from the company's year
 * start; this file remembers which one is being looked at, names it, and asks before a document is
 * dated outside the running one. Outside that edition everything here is inert.
 */

const KEY = "sarbast.fiscal-year";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const read = () => {
  try {
    return globalThis.sessionStorage?.getItem(KEY) ?? null;
  } catch {
    return null;
  }
};
const write = (from: string | null) => {
  try {
    if (from) globalThis.sessionStorage?.setItem(KEY, from);
    else globalThis.sessionStorage?.removeItem(KEY);
  } catch {
    /* storage blocked: the choice lasts until the next reload */
  }
  for (const fn of listeners) fn();
};

const holds = (year: FiscalYear, date: string) => date >= year.from && date <= year.to;

/** The years, the running one and the one being looked at; null outside the edition or while loading. */
export function useFiscalYears() {
  const shop = useShop();
  const data = useCoreQuery("core.years.list", {}, shop).data;
  const chosen = useSyncExternalStore(subscribe, read, () => null);
  if (!shop || !data?.years.length) return null;
  const current = data.years.find((y) => holds(y, data.today)) ?? (data.years[0] as FiscalYear);
  const selected = data.years.find((y) => y.from === chosen) ?? current;
  return { years: data.years, today: data.today, current, selected };
}

/** The range lists and reports start with: the year being looked at, or null outside the edition. */
export function useYearRange(): { from: IsoDate; to: IsoDate } | null {
  const selected = useFiscalYears()?.selected;
  return selected ? { from: selected.from, to: selected.to } : null;
}

/** "1404", or "2025/26" for a year that straddles two calendar years. */
export function useYearName(): (year: Pick<FiscalYear, "from" | "to">) => string {
  const fmt = useFormat();
  const locale = useLocale();
  const calendar = useCalendar();
  const jalali = (locale === "fa" || locale === "ckb") && calendar === "local";
  return ({ from, to }) => {
    const yearOf = (iso: string) => {
      const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
      return jalali ? gregorianToJalali(y, m, d).y : y;
    };
    const a = yearOf(from);
    const b = yearOf(to);
    return fmt.digits(a === b ? String(a) : `${a}/${String(b % 100).padStart(2, "0")}`);
  };
}

/** Look at another year: new documents and relative periods then count from its last day. */
export function useChooseYear() {
  const years = useFiscalYears();
  return useCallback(
    (from: string) => {
      const year = years?.years.find((y) => y.from === from);
      if (!years || !year) return;
      const current = year.from === years.current.from;
      write(current ? null : year.from);
      setWorkingDate(current ? null : year.to < years.today ? year.to : year.from);
    },
    [years],
  );
}

/** The one word for a year's state. A day lock alone does not make an ended year closed. */
export function yearState(year: FiscalYear, current: FiscalYear) {
  if (year.closed) return year.closing_due ? "core.years.unfinished" : "core.years.closed";
  return year.from === current.from ? "core.years.current" : "core.years.open";
}

export function YearSwitch() {
  const t = useT();
  const locale = useLocale();
  const years = useFiscalYears();
  const name = useYearName();
  const choose = useChooseYear();
  if (!years) return null;
  const { selected } = years;
  const Icon = selected.closed ? Lock : CalendarRange;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="min-h-touch gap-1.5 px-1.5 md:min-h-8 md:px-3"
            aria-label={t("core.years.switch", { year: name(selected) })}
          />
        }
        data-testid="year-switch"
      >
        <Icon aria-hidden className={selected.closed ? undefined : "hidden md:block"} />
        <span className="hidden md:inline">{t("core.years.fiscal")}</span>
        <span className="tabular-nums">{name(selected)}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" dir={dirOf(locale)} className="min-w-56">
        <DropdownMenuRadioGroup value={selected.from} onValueChange={(v: string) => choose(v)}>
          {years.years.map((y) => (
            <DropdownMenuRadioItem
              key={y.from}
              value={y.from}
              closeOnClick
              className="min-h-touch md:min-h-8"
              data-testid={`year-${y.from}`}
            >
              <span className="tabular-nums">{name(y)}</span>
              <span className="ms-auto ps-4 text-caption text-muted-foreground">{t(yearState(y, years.current))}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Saves that put a dated document in the books. */
const DATED_SAVES: ReadonlySet<string> = new Set([
  "core.invoice.save",
  "core.money.record",
  "core.money.save",
  "core.expense.save",
  "core.journal.post",
  "core.journal.draft_save",
  "core.transfer.save",
  "core.stocktransfer.save",
  "core.stockcount.save",
  "core.stockcount.quick",
  "core.instalment.create",
  "core.instalment.pay",
  "core.cashcount.save",
  "core.fx.revalue",
]);

interface Question {
  year: string;
  yes: () => void;
  no: () => void;
}

/**
 * The notice over a past or closed year, and the question before a document is dated outside the
 * running year. A date in a closed year is not asked about: the server refuses it.
 */
export function YearBanner() {
  const t = useT();
  const locale = useLocale();
  const years = useFiscalYears();
  const name = useYearName();
  const choose = useChooseYear();
  const client = useCoreClient();
  const queries = useQueryClient();
  const shop = useShop();
  const classic = useClassic();
  const fmt = useFormat();
  const [question, setQuestion] = useState<Question | null>(null);

  useEffect(() => {
    if (!shop) return;
    setSaveGuard((id, input) => {
      const date = (input as { date?: string } | undefined)?.date;
      if (!date || !DATED_SAVES.has(id)) return undefined;
      return queries.fetchQuery({ ...capQuery(client, "core.years.list", {}) }).then((data) => {
        const current = data.years.find((y) => holds(y, data.today));
        if (!current || holds(current, date) || data.years.some((y) => y.closed && holds(y, date))) return;
        return new Promise<void>((resolve, reject) => {
          const year = data.years.find((x) => holds(x, date));
          setQuestion({
            // a date before the first year has no year yet: name the calendar year it falls in
            year: name(year ?? { from: date as IsoDate, to: date as IsoDate }),
            yes: resolve,
            no: () => reject(new CapabilityError(errorEnvelope("year_cancelled", "conflict"))),
          });
        });
      });
    });
    return () => setSaveGuard(null);
  }, [shop, client, queries, name]);

  if (!years) return null;
  const { selected, current } = years;
  const answer = (yes: boolean) => {
    question?.[yes ? "yes" : "no"]();
    setQuestion(null);
  };
  return (
    <>
      {classic ? (
        // the old program's line: the year being worked in, on every page
        <p
          role="status"
          className="border-b bg-muted px-3 py-1.5 text-small md:px-4"
          data-testid={selected.from !== current.from || selected.closed ? "year-banner" : "year-line"}
        >
          {t(selected.closed ? "core.classic.office.line_closed" : "core.classic.office.line_open", {
            year: name(selected),
            from: fmt.date(selected.from),
            to: fmt.date(selected.to),
          })}
        </p>
      ) : selected.from !== current.from || selected.closed ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-warning/10 px-3 py-2 text-small md:px-4"
          data-testid="year-banner"
        >
          {selected.closed ? (
            <Lock aria-hidden className="size-4 shrink-0 text-warning" />
          ) : (
            <History aria-hidden className="size-4 shrink-0 text-warning" />
          )}
          <p className="min-w-56 flex-1">
            {t(selected.closed ? "core.years.banner_closed" : "core.years.banner_past", { year: name(selected) })}
          </p>
          {selected.from === current.from ? null : (
            <Button variant="outline" size="sm" className="min-h-touch md:min-h-8" onClick={() => choose(current.from)}>
              {t("core.years.back", { year: name(current) })}
            </Button>
          )}
        </div>
      ) : null}
      <Dialog open={question !== null} onOpenChange={(o) => !o && answer(false)}>
        <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>{t("core.years.ask_title")}</DialogTitle>
            <DialogDescription>{t("core.years.ask_text", { year: question?.year ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => answer(false)} data-testid="year-ask-no">
              {t("core.common.cancel")}
            </Button>
            <Button onClick={() => answer(true)} data-testid="year-ask-yes">
              {t("core.years.ask_yes")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
