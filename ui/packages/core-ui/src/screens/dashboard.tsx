import { decDiv, decMul, type IsoDate, isoDate, type Money } from "@sarbast/client-core";
import { useFormat, useLocale, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import { Amount, Button, ChartCard, cn, LineChart, QueryState, StatCard, useViewFocus } from "@sarbast/ui-kit";
import { Link, useSearch } from "@tanstack/react-router";
import { Banknote, Percent, TrendingUp, Wallet } from "lucide-react";
import { type ReactNode, useState } from "react";
import { addDaysIso, type Period, periodStart, todayIso, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Panel, Screen } from "../ui";
import { SampleBanner } from "./sample-banner";
import {
  GettingStarted,
  isBelowReorder,
  PanelList,
  rowClass,
  sumMoney,
  useDueCheques,
  useStartCard,
} from "./desk-parts";
import { useShop } from "../shop";
import { ShopHome } from "../shop-home/home";

const span = { sm: "", md: "xl:col-span-2", lg: "md:col-span-2 xl:col-span-4" } as const;
const PERIODS: readonly Period[] = ["today", "week", "month", "year"];

const negate = (minor: Money["minor"]) => String(-BigInt(minor)) as Money["minor"];

/** A number that opens the list behind it. */
function Drill({ to, search = {}, children }: { to: string; search?: Record<string, string>; children: ReactNode }) {
  return (
    <Link
      to={to}
      search={search}
      className="rounded-xl focus-visible:outline-2 focus-visible:outline-ring [&>div]:h-full hover:[&>div]:bg-muted"
    >
      {children}
    </Link>
  );
}

/** Owner dashboard: four numbers for the period, then what needs a decision. */
export function DashboardScreen() {
  return useShop() ? <ShopHome /> : <GeneralDashboard />;
}

function GeneralDashboard() {
  const t = useT();
  const locale = useLocale();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const registry = useModules();
  const { view } = useSearch({ strict: false }) as { view?: string };
  const [period, setPeriod] = useState<Period>("month");

  const desk = useCoreQuery("core.home.desk", {});
  const today = desk.data?.business_date ?? todayIso();
  const from = periodStart(today, period, locale);
  const dash = useCoreQuery("core.dashboard.get", {});
  const sales = useCoreQuery("core.invoice.list", { kind: "sale" });
  const profit = useCoreQuery("core.report.run", { id: "profit_loss", from: isoDate(from), to: isoDate(today) });
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const items = useCoreQuery("core.item.list", {});
  const cheques = useDueCheques(desk.data?.business_date);
  const d = dash.data;
  const widgets = registry.enabled.flatMap((m) => m.widgets ?? []).sort((a, b) => a.order - b.order);

  /* A Widgets menu leaf links to ?view=<widget id>: scroll to that widget and outline it. */
  useViewFocus(view, Boolean(d) && widgets.length > 0);

  const unit = d?.cash_and_bank.unit;
  const posted = (sales.data ?? []).filter((i) => i.status === "posted" && i.date <= today);
  const sold = unit
    ? sumMoney(
        posted.filter((i) => i.date >= from).map((i) => i.total),
        unit,
      )
    : null;
  const net = profit.data?.totals?.["amount"];
  const netMoney: Money | null = net && typeof net !== "string" ? net : null;
  const margin =
    netMoney && sold && sold.minor !== "0" ? decDiv(decMul(netMoney.minor, "100", 4), sold.minor, 1) : null;

  /* Short periods still need a line, so the chart always covers at least a week. */
  const weekBack = addDaysIso(today, -6);
  const chartFrom = from < weekBack ? from : weekBack;
  const byMonth = period === "year";
  const buckets = new Map<string, Money[]>();
  for (let day: string = chartFrom; day <= today; day = addDaysIso(day, 1)) {
    const key = byMonth ? periodStart(day, "month", locale) : day;
    if (!buckets.has(key)) buckets.set(key, []);
  }
  for (const inv of posted) {
    if (inv.date < chartFrom) continue;
    buckets.get(byMonth ? periodStart(inv.date, "month", locale) : inv.date)?.push(inv.total);
  }
  const trend = unit
    ? [...buckets].map(([date, list]) => {
        const total = sumMoney(list, unit);
        const label = byMonth ? fmt.month(date as IsoDate) : fmt.day(date as IsoDate);
        return { label, value: money.plot(total), display: money.amount(total) };
      })
    : [];

  const debtors = (parties.data ?? [])
    .filter((p) => BigInt(p.balance.minor) > 0n)
    .sort((a, b) => (BigInt(b.balance.minor) > BigInt(a.balance.minor) ? 1 : -1))
    .slice(0, 5);
  const low = (items.data ?? []).filter((i) => i.active && isBelowReorder(i.on_hand, i.reorder_level));
  const start = useStartCard();

  return (
    <Screen title={t("core.dashboard.title")} description={t("core.dashboard.description")} testId="dashboard">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("core.dashboard.period")}>
        {PERIODS.map((p) => (
          <Button
            key={p}
            size="sm"
            variant={period === p ? "default" : "outline"}
            aria-pressed={period === p}
            onClick={() => setPeriod(p)}
          >
            {t(`core.period.${p}`)}
          </Button>
        ))}
      </div>
      <QueryState
        pending={dash.isPending}
        error={dash.error ? errorText(dash.error) : null}
        onRetry={() => dash.refetch()}
        rows={6}
      >
        {d ? (
          <>
            <SampleBanner />
            {start.show ? <GettingStarted /> : null}
            <>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" data-testid="dashboard-kpis">
                <Drill to="/reports/profit_loss" search={{ from, to: today }}>
                  <StatCard
                    label={t("core.dashboard.profit")}
                    icon={Percent}
                    value={
                      netMoney ? (
                        <Amount value={money.amount(netMoney)} unit={fmt.currency(netMoney.unit)} tone="profit" />
                      ) : (
                        "…"
                      )
                    }
                    hint={margin ? t("core.dashboard.margin", { pct: fmt.number(margin) }) : undefined}
                  />
                </Drill>
                <Drill to="/sales" search={{ from }}>
                  <StatCard
                    label={t("core.dashboard.sales")}
                    icon={TrendingUp}
                    value={sold ? <Amount value={money.amount(sold)} unit={fmt.currency(sold.unit)} /> : "…"}
                  />
                </Drill>
                <Drill to="/reports/aged_receivables">
                  <StatCard
                    label={t("core.dashboard.receivables")}
                    icon={Banknote}
                    value={
                      <Amount
                        value={money.amount(d.receivables)}
                        unit={fmt.currency(d.receivables.unit)}
                        tone="debit"
                      />
                    }
                  />
                </Drill>
                <Drill to="/money">
                  <StatCard
                    label={t("core.dashboard.cash_and_bank")}
                    icon={Wallet}
                    value={<Amount value={money.amount(d.cash_and_bank)} unit={fmt.currency(d.cash_and_bank.unit)} />}
                  />
                </Drill>
              </div>

              <div className="grid gap-4 xl:grid-cols-3">
                <ChartCard
                  className="xl:col-span-2"
                  title={t("core.dashboard.sales_trend")}
                  headers={[t("core.report.col.date"), t("core.report.col.amount")]}
                  data={trend}
                  testId="chart-sales-trend"
                >
                  <LineChart data={trend} />
                </ChartCard>
                <Panel title={t("core.dashboard.due_cheques")}>
                  <PanelList empty={t("core.dashboard.no_due_cheques")}>
                    {cheques.slice(0, 6).map((c) => (
                      <li key={c.id}>
                        <Link to="/cheques" className={rowClass}>
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate">{c.party_name}</span>
                            <span className="text-caption text-muted-foreground">{fmt.date(c.due_date)}</span>
                          </span>
                          <Amount value={money.amount(c.amount)} className="font-medium" />
                        </Link>
                      </li>
                    ))}
                  </PanelList>
                </Panel>
                <Panel title={t("core.dashboard.top_debtors")} className="xl:col-span-2">
                  <PanelList empty={t("core.dashboard.no_debtors")}>
                    {debtors.map((p) => (
                      <li key={p.id}>
                        <Link to="/contacts/$id" params={{ id: p.id }} className={rowClass}>
                          <span className="truncate">{p.name}</span>
                          <Amount value={money.amount(p.balance)} tone="debit" className="font-medium" />
                        </Link>
                      </li>
                    ))}
                  </PanelList>
                </Panel>
                <Panel
                  title={t("core.dashboard.low_stock")}
                  actions={
                    <Button variant="ghost" size="sm" render={<Link to="/items" search={{ stock: "low" }} />}>
                      {t("core.common.view_all")}
                    </Button>
                  }
                >
                  <PanelList empty={t("core.dashboard.no_low_stock")}>
                    {low.slice(0, 6).map((i) => (
                      <li key={i.id}>
                        <Link to="/items" search={{ stock: "low" }} className={rowClass}>
                          <span className="truncate">{i.name}</span>
                          <bdi dir="ltr" className="font-medium">
                            {fmt.number(i.on_hand)}
                          </bdi>
                        </Link>
                      </li>
                    ))}
                  </PanelList>
                </Panel>
                <ChartCard
                  className="xl:col-span-3"
                  title={t("core.dashboard.cash_flow")}
                  description={t("core.dashboard.cash_flow_hint")}
                  headers={[t("core.report.col.month"), t("core.report.col.net")]}
                  data={d.cash_flow.map((c) => {
                    const flow = sumMoney([c.inflow, { ...c.outflow, minor: negate(c.outflow.minor) }], c.inflow.unit);
                    return { label: fmt.month(c.month), value: money.plot(flow), display: money.amount(flow) };
                  })}
                >
                  <CashFlowBars rows={d.cash_flow} />
                </ChartCard>
              </div>
            </>

            {widgets.length > 0 ? (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" data-testid="module-widgets">
                {widgets.map((w) => (
                  <div key={w.id} data-view={w.id} className={cn(span[w.size])}>
                    <w.component />
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </QueryState>
    </Screen>
  );
}

/** Paired in/out bars per month, plus a legend; geometry only, values come from the table view. */
export function CashFlowBars({
  rows,
}: {
  rows: { month: string; inflow: { unit: string; minor: string }; outflow: { unit: string; minor: string } }[];
}) {
  const t = useT();
  const fmt = useFormat();
  const max = Math.max(1, ...rows.flatMap((r) => [Number(r.inflow.minor), Number(r.outflow.minor)]));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-48 items-end gap-3">
        {rows.map((r) => (
          <div key={r.month} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <div className="flex h-full w-full items-end justify-center gap-1">
              <span
                className="w-1/3 rounded-t bg-profit"
                style={{ height: `${(Number(r.inflow.minor) / max) * 100}%` }}
              />
              <span
                className="w-1/3 rounded-t bg-loss/80"
                style={{ height: `${(Number(r.outflow.minor) / max) * 100}%` }}
              />
            </div>
            <span className="text-caption text-muted-foreground">{fmt.month(r.month)}</span>
          </div>
        ))}
      </div>
      <div className="flex gap-4 text-caption text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-sm bg-profit" />
          {t("core.report.col.inflow")}
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-sm bg-loss/80" />
          {t("core.report.col.outflow")}
        </span>
      </div>
    </div>
  );
}
