import { useCalendar, useFormat, useLocale, useT } from "@sarbast/i18n";
import { useYearRange } from "../years";
import { Button, Popover, PopoverContent, PopoverTrigger, QueryState, Skeleton } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { Eye, EyeOff } from "lucide-react";
import { type ReactNode, useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, workingDate } from "../lib";
import { useBirthdayAlert, useChequeAlert, useDraftsAlert, useDueCheques } from "../screens/desk-parts";
import { SampleBanner, useCreateSample } from "../screens/sample-banner";
import { DateBox, TextField } from "../ui";
import { useShown } from "./charts";
import {
  BestSellers,
  CashAccounts,
  Counts,
  LatestInvoices,
  MoneyFlow,
  MonthCompare,
  Outlook,
  Pulse,
  SalesExpenses,
  SalesTrend,
  Statuses,
  StockValue,
} from "./panels";
import { HOME_PERIODS, type HomePeriod, homeRange, isBareShop } from "./period";
import { HeadTiles } from "./tiles";
import { Today } from "./today";

const PERIOD_KEY = "sarbast.shop.period";
const HIDE_KEY = "sarbast.shop.hide";

/** Today's dollar rate, changeable in one step. */
function RateChip({ rate, date, today }: { rate: string | null; date: string | null; today: string }) {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const save = useCoreMutation("core.rate.set");
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  return (
    <Popover
      open={open}
      onOpenChange={(next: boolean) => {
        setOpen(next);
        if (next) setValue(rate ?? "");
      }}
    >
      <PopoverTrigger render={<Button variant="outline" size="sm" data-testid="rate-chip" />}>
        {rate ? t("core.shophome.dollar", { rate: fmt.number(rate) }) : t("core.shophome.dollar_missing")}
        {rate && date !== today ? <span className="text-warning">{t("core.shophome.rate_old")}</span> : null}
      </PopoverTrigger>
      <PopoverContent>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = value.trim();
            if (!clean) return;
            void save.mutateAsync({ code: "USD", rate: clean, date: today } as never).then(() => setOpen(false));
          }}
        >
          <TextField label={t("core.shophome.rate_label")} value={value} onChange={setValue} inputMode="decimal" />
          <Button type="submit" disabled={save.isPending} data-testid="rate-save">
            {t("core.common.save")}
          </Button>
          {save.error ? (
            <p role="alert" className="text-small text-destructive">
              {errorText(save.error)}
            </p>
          ) : null}
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** A new shop: what to do first. */
function Welcome() {
  const t = useT();
  const sample = useCreateSample();
  const steps = [
    { to: "/items", search: { new: "1" }, label: "core.shophome.step_items" },
    { to: "/opening", search: {}, label: "core.shophome.step_opening" },
    { to: "/sales/new", search: {}, label: "core.shophome.step_sale" },
  ] as const;
  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4" data-testid="shop-welcome">
      <h2 className="text-h2 font-bold">{t("core.shophome.welcome")}</h2>
      <ol className="grid gap-2 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.to}>
            <Button
              variant="outline"
              className="h-auto min-h-touch w-full justify-start whitespace-normal py-3 text-start"
              render={<Link to={s.to} search={s.search} />}
            >
              <StepNumber n={i + 1} />
              {t(s.label)}
            </Button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" render={<Link to="/import/zhmeryar" />}>
          {t("core.shophome.bring_zhmeryar")}
        </Button>
        <Button variant="ghost" render={<Link to="/import-wizard" />}>
          {t("core.shophome.bring_excel")}
        </Button>
        <Button variant="ghost" disabled={sample.pending} onClick={() => void sample.run()} data-testid="shop-sample">
          {t("core.shophome.show_sample")}
        </Button>
      </div>
    </section>
  );
}

function StepNumber({ n }: { n: number }) {
  const fmt = useFormat();
  return (
    <span aria-hidden className="me-1 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-small">
      {fmt.number(String(n))}
    </span>
  );
}

/** Placeholders of the final sizes, so nothing jumps when the figures arrive. */
function Loading() {
  return (
    <div className="flex flex-col gap-3" data-testid="shop-loading">
      <div className="grid grid-cols-2 gap-2 md:gap-3 xl:grid-cols-3">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-40 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-xl" />
      <Skeleton className="h-72 rounded-xl" />
    </div>
  );
}

/** The home of the Sales & Inventory edition: the shop at a glance; every figure opens its list. */
export function ShopHome({ shortcuts }: { shortcuts?: ReactNode }) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const errorText = useErrorText();
  const today = todayIso();
  const [period, setPeriod] = useState<HomePeriod>(() => {
    const kept = localStorage.getItem(PERIOD_KEY) as HomePeriod | null;
    return kept && HOME_PERIODS.includes(kept) && kept !== "custom" ? kept : "month";
  });
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDE_KEY) === "1");
  const shown = useShown(hidden);
  // Persian months only for a Persian reader who keeps the local calendar, as in the reports
  const persian = useCalendar() === "local" && locale === "fa";
  const range = homeRange(workingDate(), period, locale, custom, persian, useYearRange()?.from);
  const dash = useCoreQuery("core.dashboard.shop", {
    ...range,
    calendar: persian ? "jalali" : "gregorian",
  });
  const desk = useCoreQuery("core.home.desk", {});
  const d = desk.data;
  const cheques = useDueCheques(d?.business_date);
  useChequeAlert(cheques, !!d);
  const parties = useCoreQuery("core.party.list", { kind: "all", born: true });
  useBirthdayAlert(parties.data, d?.business_date);
  useDraftsAlert(d ? Number(d.open_documents) : undefined);
  const data = dash.data;
  const fresh = data?.counts.invoices === 0;
  const bare = !!data && isBareShop(data);

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 p-3 md:p-6" data-testid="shop-home">
      <header className="flex flex-wrap items-center gap-2">
        <div className="me-auto min-w-0">
          <h1 className="text-h1 font-bold" data-testid="home-greeting">
            {t("core.shophome.title")}
          </h1>
          <p className="text-muted-foreground" data-testid="home-date">
            {fmt.date(today)}
          </p>
        </div>
        {data?.usd_rate ? <RateChip rate={data.usd_rate.rate} date={data.usd_rate.date} today={today} /> : null}
        <Button
          variant="outline"
          size="icon"
          aria-pressed={hidden}
          aria-label={t(hidden ? "core.shophome.show_amounts" : "core.shophome.hide_amounts")}
          title={t(hidden ? "core.shophome.show_amounts" : "core.shophome.hide_amounts")}
          data-testid="hide-amounts"
          onClick={() => {
            localStorage.setItem(HIDE_KEY, hidden ? "0" : "1");
            setHidden(!hidden);
          }}
        >
          {hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </Button>
      </header>
      {shortcuts}
      <SampleBanner />
      {fresh ? <Welcome /> : null}
      {bare ? null : (
        <>
          <div className="flex flex-wrap items-end gap-1" role="group" aria-label={t("core.shophome.period")}>
            {HOME_PERIODS.map((p) => (
              <Button
                key={p}
                variant={p === period ? "default" : "outline"}
                size="sm"
                aria-pressed={p === period}
                data-testid={`period-${p}`}
                onClick={() => {
                  localStorage.setItem(PERIOD_KEY, p);
                  setPeriod(p);
                }}
              >
                {t(`core.shophome.period_${p}`)}
              </Button>
            ))}
            {period === "custom" ? (
              <>
                <DateBox
                  aria-label={t("core.shophome.from")}
                  value={range.from}
                  onChange={(from: string) => setCustom((c) => ({ ...c, from }))}
                />
                <DateBox
                  aria-label={t("core.shophome.to")}
                  value={range.to}
                  onChange={(to: string) => setCustom((c) => ({ ...c, to }))}
                />
              </>
            ) : null}
          </div>
          {!data ? (
            dash.error ? (
              <QueryState pending={false} error={errorText(dash.error)} onRetry={() => void dash.refetch()}>
                {null}
              </QueryState>
            ) : (
              <Loading />
            )
          ) : (
            <>
              <HeadTiles data={data} range={range} shown={shown} />
              <Today data={data} drafts={Number(d?.open_documents ?? 0)} shown={shown} />
              <div className="grid gap-3 xl:grid-cols-3">
                <SalesTrend data={data} shown={shown} />
                <Outlook data={data} shown={shown} />
              </div>
              <div className="grid gap-3 xl:grid-cols-2">
                <Pulse data={data} shown={shown} />
                <Statuses data={data} range={range} shown={shown} />
              </div>
              <div className="grid gap-3 xl:grid-cols-2">
                <BestSellers data={data} range={range} shown={shown} />
                <MonthCompare data={data} shown={shown} />
              </div>
              <div className="grid gap-3 xl:grid-cols-3">
                <SalesExpenses data={data} shown={shown} />
                <StockValue data={data} shown={shown} />
              </div>
              <div className="grid gap-3 xl:grid-cols-2">
                <MoneyFlow data={data} shown={shown} />
                {data.can.sales ? <LatestInvoices shown={shown} /> : null}
              </div>
              {data.can.money ? <CashAccounts shown={shown} /> : null}
              <Counts counts={data.counts} />
            </>
          )}
        </>
      )}
    </div>
  );
}
