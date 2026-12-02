import { decDiv, decMul, decSub, isDecimal } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import {
  Amount,
  BarChart,
  ChartCard,
  cn,
  DonutChart,
  LineChart,
  QueryState,
  StatCard,
  type Tone,
} from "@sarbast/ui-kit";
import { Banknote, Landmark, Percent, TrendingUp, Wallet } from "lucide-react";
import { useCoreQuery, useErrorText, useMoney } from "../lib";
import { Screen } from "../ui";

const span = { sm: "", md: "xl:col-span-2", lg: "md:col-span-2 xl:col-span-4" } as const;

/** Month-over-month change as a percentage string with one decimal; null without a base. */
function changePct(current: string, previous: string): string | null {
  if (!isDecimal(previous) || previous === "0") return null;
  return decDiv(decMul(decSub(current, previous), "100", 4), previous, 1);
}

/** Owner dashboard: KPIs, trends and the widgets of every switched-on module. */
export function DashboardScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const registry = useModules();
  const dash = useCoreQuery("core.dashboard.get", {});
  const d = dash.data;
  const widgets = registry.enabled.flatMap((m) => m.widgets ?? []).sort((a, b) => a.order - b.order);

  const change = d ? changePct(d.revenue_month.minor, d.revenue_prev_month.minor) : null;
  const changeTone: Tone = change?.startsWith("-") ? "loss" : "profit";
  const amountHeader = t("core.report.col.amount");

  return (
    <Screen title={t("core.dashboard.title")} description={t("core.dashboard.description")} testId="dashboard">
      <QueryState
        pending={dash.isPending}
        error={dash.error ? errorText(dash.error) : null}
        onRetry={() => dash.refetch()}
        rows={6}
      >
        {d ? (
          <>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5" data-testid="dashboard-kpis">
              <StatCard
                label={t("core.dashboard.revenue_month")}
                icon={TrendingUp}
                value={<Amount value={money.amount(d.revenue_month)} unit={fmt.currency(d.revenue_month.unit)} />}
                delta={
                  change
                    ? { text: t("core.dashboard.vs_prev", { pct: fmt.number(change) }), tone: changeTone }
                    : undefined
                }
              />
              <StatCard
                label={t("core.dashboard.gross_profit")}
                icon={Percent}
                value={
                  <Amount value={money.amount(d.gross_profit)} unit={fmt.currency(d.gross_profit.unit)} tone="profit" />
                }
                hint={t("core.dashboard.margin", { pct: fmt.number(d.gross_margin_pct) })}
              />
              <StatCard
                label={t("core.dashboard.cash_and_bank")}
                icon={Wallet}
                value={<Amount value={money.amount(d.cash_and_bank)} unit={fmt.currency(d.cash_and_bank.unit)} />}
              />
              <StatCard
                label={t("core.dashboard.receivables")}
                icon={Banknote}
                value={
                  <Amount value={money.amount(d.receivables)} unit={fmt.currency(d.receivables.unit)} tone="debit" />
                }
              />
              <StatCard
                label={t("core.dashboard.payables")}
                icon={Landmark}
                value={<Amount value={money.amount(d.payables)} unit={fmt.currency(d.payables.unit)} tone="credit" />}
              />
            </div>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <ChartCard
                className="md:col-span-2 xl:col-span-3"
                title={t("core.dashboard.sales_trend")}
                description={t("core.dashboard.sales_trend_hint")}
                headers={[t("core.report.col.date"), amountHeader]}
                data={d.sales_trend.map((p) => ({
                  label: fmt.day(p.date),
                  value: money.plot(p.amount),
                  display: money.amount(p.amount),
                }))}
                testId="chart-sales-trend"
              >
                <LineChart
                  data={d.sales_trend.map((p) => ({
                    label: fmt.day(p.date),
                    value: money.plot(p.amount),
                    display: money.amount(p.amount),
                  }))}
                />
              </ChartCard>
              <ChartCard
                title={t("core.dashboard.by_category")}
                headers={[t("core.dashboard.category"), amountHeader]}
                data={d.by_category.map((c) => ({
                  label: c.label,
                  value: money.plot(c.amount),
                  display: money.amount(c.amount),
                }))}
              >
                <DonutChart
                  data={d.by_category.map((c) => ({
                    label: c.label,
                    value: money.plot(c.amount),
                    display: money.amount(c.amount),
                  }))}
                  centerLabel={t("core.dashboard.revenue_month")}
                  centerValue={money.amount(d.revenue_month)}
                />
              </ChartCard>
              <ChartCard
                className="md:col-span-2"
                title={t("core.dashboard.top_customers")}
                headers={[t("core.report.col.customer"), amountHeader]}
                data={d.top_customers.map((c) => ({
                  label: c.name,
                  value: money.plot(c.amount),
                  display: money.amount(c.amount),
                }))}
              >
                <BarChart
                  data={d.top_customers.map((c) => ({
                    label: c.name,
                    value: money.plot(c.amount),
                    display: money.amount(c.amount),
                  }))}
                  tone="brand"
                />
              </ChartCard>
              <ChartCard
                className="md:col-span-2"
                title={t("core.dashboard.cash_flow")}
                description={t("core.dashboard.cash_flow_hint")}
                headers={[t("core.report.col.month"), t("core.report.col.net")]}
                data={d.cash_flow.map((c) => {
                  const net = {
                    unit: c.inflow.unit,
                    minor: decSub(c.inflow.minor, c.outflow.minor),
                  } as typeof c.inflow;
                  return { label: fmt.month(c.month), value: money.plot(net), display: money.amount(net) };
                })}
              >
                <CashFlowBars rows={d.cash_flow} />
              </ChartCard>
            </div>

            {widgets.length > 0 ? (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" data-testid="module-widgets">
                {widgets.map((w) => (
                  <div key={w.id} className={cn(span[w.size])}>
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
function CashFlowBars({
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
