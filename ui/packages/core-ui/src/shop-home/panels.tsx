import type { Money, ShopDashboard, ShopSide, ShopStatus } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { StatusChip } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { docStatusTone, useCoreQuery } from "../lib";
import { rowClass } from "../screens/desk-parts";
import { warehouseName } from "../shop";
import { Panel } from "../ui";
import { BarList, type Column, ColumnChart, Donut, type Go, plot, Ring, type Shown } from "./charts";
import { Change } from "./tiles";

type Data = { data: ShopDashboard; shown: Shown };

const report = (id: string, from: string, to: string): Go => ({
  to: `/reports/${id}`,
  search: { period: "custom", from, to },
});

export function SalesTrend({ data, shown }: Data) {
  const t = useT();
  const fmt = useFormat();
  const series = data.series;
  if (!series) return null;
  const withProfit = data.can.cost;
  const columns: Column[] = series.rows.map((r) => {
    const day = series.by === "day";
    return {
      key: r.from,
      label: day ? fmt.date(r.from) : fmt.month(r.from),
      tick: day ? fmt.day(r.from) : fmt.month(r.from),
      values: withProfit ? [r.sales, r.profit] : [r.sales],
      go: report("sales_daily", r.from, r.to),
    };
  });
  return (
    <Panel title={t("core.shophome.trend")} className="min-w-0 xl:col-span-2">
      <ColumnChart
        testId="chart-trend"
        area
        shown={shown}
        columns={columns}
        series={[
          { label: t("core.shophome.sales"), color: "var(--chart-sales)" },
          ...(withProfit ? [{ label: t("core.shophome.profit"), color: "var(--chart-profit)" }] : []),
        ]}
      />
    </Panel>
  );
}

export function Outlook({ data, shown }: Data) {
  const t = useT();
  const fmt = useFormat();
  const outlook = data.outlook;
  if (!outlook) return null;
  const columns: Column[] = outlook.days.map((d) => ({
    key: d.date,
    label: fmt.date(d.date),
    tick: fmt.day(d.date),
    values: [d.balance],
    go: { to: "/cheques" },
  }));
  const short = outlook.days.find((d) => plot(d.balance) < 0);
  return (
    <Panel title={t("core.shophome.outlook")} className="min-w-0">
      <p className="text-small text-muted-foreground">{t("core.shophome.estimate")}</p>
      {short ? (
        <p className="text-small text-loss">{t("core.shophome.runs_short", { date: fmt.date(short.date) })}</p>
      ) : null}
      <ColumnChart
        testId="chart-outlook"
        shown={shown}
        columns={columns}
        series={[{ label: t("core.shophome.balance"), color: "var(--chart-sales)" }]}
      />
    </Panel>
  );
}

export function BestSellers({ data, shown, range }: Data & { range: { from: string; to: string } }) {
  const t = useT();
  const fmt = useFormat();
  if (!data.best) return null;
  return (
    <Panel title={t("core.shophome.best")} className="min-w-0">
      {data.best.length === 0 ? <p className="text-muted-foreground">{t("core.shophome.no_sales")}</p> : null}
      <BarList
        testId="chart-best"
        color="var(--chart-sales)"
        rows={data.best.map((b) => ({
          key: b.item_id,
          label: b.name,
          value: plot(b.amount),
          text: (
            <>
              <bdi>{shown.amount(b.amount)}</bdi>
              <span className="ms-3 font-normal text-muted-foreground">
                {t("core.shophome.sold", { qty: fmt.number(b.qty) })}
              </span>
            </>
          ),
          go: report("sales_by_item", range.from, range.to),
        }))}
      />
    </Panel>
  );
}

const MONTH_REPORT = { sales: "sales_daily", expenses: "profit_loss", profit: "profit_loss" } as const;

export function MonthCompare({ data, shown }: Data) {
  const t = useT();
  const fmt = useFormat();
  const month = data.month;
  if (!month) return null;
  const rows = (["sales", "expenses", "profit"] as const).filter((k) => month.this[k]);
  const zero = (s: ShopSide, k: (typeof rows)[number]) => s[k] as Money;
  return (
    <Panel title={t("core.shophome.month_compare")} className="min-w-0">
      <p className="text-small text-muted-foreground">
        {t("core.shophome.against", { from: fmt.date(month.last_from), to: fmt.date(month.last_to) })}
      </p>
      <ul className="flex flex-col divide-y" data-testid="month-compare">
        {rows.map((k) => (
          <li key={k}>
            <Link {...report(MONTH_REPORT[k], month.from, data.today)} className={rowClass}>
              <span className="flex min-w-0 flex-col">
                <span>{t(`core.shophome.month_${k}`)}</span>
                <span className="text-small">
                  <Change amount={zero(month.this, k)} prev={zero(month.last, k)} costly={k === "expenses"} />
                </span>
              </span>
              <span className="flex flex-col text-end tabular-nums">
                <span className="font-medium">{shown.full(zero(month.this, k))}</span>
                <span className="text-small text-muted-foreground">{shown.full(zero(month.last, k))}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function SalesExpenses({ data, shown }: Data) {
  const t = useT();
  const fmt = useFormat();
  if (!data.months) return null;
  const cost = data.can.cost;
  const columns: Column[] = data.months.map((m) => ({
    key: m.from,
    label: fmt.month(m.from),
    tick: fmt.month(m.from),
    values: cost ? [m.sales, m.expenses] : [m.sales],
    go: report("profit_loss", m.from, m.to),
  }));
  return (
    <Panel title={t("core.shophome.six_months")} className="min-w-0 xl:col-span-2">
      <ColumnChart
        testId="chart-months"
        shown={shown}
        columns={columns}
        series={[
          { label: t("core.shophome.sales"), color: "var(--chart-sales)" },
          ...(cost ? [{ label: t("core.shophome.expenses"), color: "var(--chart-expense)" }] : []),
        ]}
      />
    </Panel>
  );
}

export function StockValue({ data, shown }: Data) {
  const t = useT();
  const fmt = useFormat();
  const stock = data.stock;
  if (!stock) return null;
  return (
    <Panel title={t("core.shophome.stock_value")} className="min-w-0">
      <p className="font-bold tabular-nums">{[stock.total, ...stock.foreign].map((m) => shown.full(m)).join(" · ")}</p>
      <BarList
        testId="chart-stock"
        color="var(--chart-sales)"
        rows={stock.rows.map((r) => ({
          key: r.warehouse_id,
          label: `${warehouseName(r, t)} (${t("core.shophome.kinds", { count: fmt.number(String(r.items)) })})`,
          value: plot(r.value),
          text: shown.amount(r.value),
          go: { to: "/reports/stock_valuation" },
        }))}
      />
    </Panel>
  );
}

const STATUSES: readonly ShopStatus[] = ["paid", "partial", "unpaid", "overdue", "draft", "void"];
const STATUS_COLOR: Record<ShopStatus, string> = {
  paid: "var(--chart-profit)",
  partial: "var(--chart-sales)",
  unpaid: "var(--warning)",
  overdue: "var(--loss)",
  draft: "var(--muted-foreground)",
  void: "var(--border)",
};
/** How the sales list is asked for the invoices behind each bar. */
const STATUS_SEARCH: Record<ShopStatus, { view?: string; pay?: string }> = {
  paid: { pay: "paid" },
  partial: { pay: "partial" },
  unpaid: { pay: "unpaid" },
  overdue: { view: "overdue" },
  draft: { view: "draft" },
  void: { view: "void" },
};

export function MoneyFlow({ data, shown }: Data) {
  const t = useT();
  const fmt = useFormat();
  if (!data.flow) return null;
  return (
    <Panel title={t("core.shophome.money_flow")} className="min-w-0">
      <ColumnChart
        testId="chart-money-flow"
        shown={shown}
        columns={data.flow.map((m) => ({
          key: m.from,
          label: fmt.month(m.from),
          tick: fmt.month(m.from),
          values: [m.in, m.out],
          go: { to: "/money" },
        }))}
        series={[
          { label: t("core.shophome.money_in"), color: "var(--chart-sales)" },
          { label: t("core.shophome.money_out"), color: "var(--chart-expense)" },
        ]}
      />
    </Panel>
  );
}

/** The health of the shop in the chosen period: a few shares, each from figures already on the page. */
export function Pulse({ data, shown }: Data) {
  const t = useT();
  const fmt = useFormat();
  const { sales, expenses, profit, statuses } = data;
  const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
  const sold = plot(sales?.amount);
  const live = statuses ? statuses.paid + statuses.partial + statuses.unpaid + statuses.overdue : 0;
  const rings = (
    [
      ["settled", statuses ? share(statuses.paid, live) : null, "var(--chart-profit)"],
      ["growth", sales ? share(sold, plot(sales.prev)) : null, "var(--chart-sales)"],
      ["margin", profit ? share(plot(profit.amount), sold) : null, "var(--chart-profit)"],
      ["costs", expenses ? share(plot(expenses.amount), sold) : null, "var(--chart-expense)"],
    ] as const
  ).filter(([, percent]) => percent !== null);
  if (rings.length === 0) return null;
  return (
    <Panel title={t("core.shophome.pulse")} className="min-w-0">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4" data-testid="shop-pulse">
        {rings.map(([key, percent, color]) => (
          <Ring
            key={key}
            percent={shown.hidden ? 0 : (percent ?? 0)}
            color={color}
            text={shown.hidden ? "•••" : t("core.shophome.percent", { n: fmt.number(String(percent)) })}
            label={t(`core.shophome.pulse_${key}`)}
            hint={t(`core.shophome.pulse_${key}_hint`)}
          />
        ))}
      </div>
    </Panel>
  );
}

/** The newest sales invoices, one query of the invoice list. */
export function LatestInvoices({ shown }: { shown: Shown }) {
  const t = useT();
  const fmt = useFormat();
  const rows = useCoreQuery("core.invoice.page", { kind: "sale", limit: 8 }).data?.rows ?? [];
  if (rows.length === 0) return null;
  return (
    <Panel title={t("core.shophome.latest")} className="min-w-0">
      <ul className="flex flex-col" data-testid="latest-invoices">
        {rows.map((r) => (
          <li key={r.id}>
            <Link to={`/sales/${r.id}`} className={rowClass}>
              <span className="min-w-0 flex-1 truncate">
                {r.party_name}{" "}
                <span className="text-caption text-muted-foreground">
                  <bdi dir="ltr">{r.number}</bdi> · {fmt.date(r.date)}
                </span>
              </span>
              {r.status === "posted" ? null : (
                <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>
              )}
              <span className="font-medium tabular-nums">{shown.full(r.total)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function Statuses({ data, range }: Data & { range: { from: string; to: string } }) {
  const t = useT();
  const fmt = useFormat();
  const statuses = data.statuses;
  if (!statuses) return null;
  return (
    <Panel title={t("core.shophome.statuses")} className="min-w-0">
      <Donut
        testId="chart-statuses"
        total={fmt.number(String(STATUSES.reduce((n, s) => n + statuses[s], 0)))}
        caption={t("core.shophome.count.invoices")}
        rows={STATUSES.filter((s) => statuses[s] > 0).map((s) => ({
          key: s,
          color: STATUS_COLOR[s],
          label: t(`core.shophome.status.${s}`),
          value: statuses[s],
          text: fmt.number(String(statuses[s])),
          go: { to: "/sales", search: { from: range.from, to: range.to, ...STATUS_SEARCH[s] } },
        }))}
      />
    </Panel>
  );
}

/** Each cash box and bank with its own currency. */
export function CashAccounts({ shown }: { shown: Shown }) {
  const t = useT();
  const accounts = useCoreQuery("core.money.accounts", {});
  return (
    <Panel title={t("core.dashboard.cash_and_bank")} className="min-w-0">
      <ul className="flex flex-col divide-y" data-testid="shop-accounts">
        {(accounts.data ?? []).map((a) => (
          <li key={a.id}>
            <Link to="/money" className={rowClass}>
              <span className="truncate">{a.name}</span>
              <span className="font-medium tabular-nums">{shown.full(a.balance)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const COUNTS = [
  ["invoices", "/sales"],
  ["customers", "/contacts"],
  ["items", "/items"],
  ["warehouses", "/stock/by-warehouse"],
  ["accounts", "/accounts"],
] as const;

/** How many records the open company holds, each opening its list. */
export function Counts({ counts }: { counts: ShopDashboard["counts"] }) {
  const t = useT();
  const fmt = useFormat();
  return (
    <ul className="grid grid-cols-2 gap-2 md:grid-cols-5" data-testid="shop-counts">
      {COUNTS.map(([key, to]) =>
        counts[key] === undefined ? null : (
          <li key={key}>
            <Link to={to} className="flex min-h-touch flex-col rounded-xl border bg-card p-3 hover:border-primary/60">
              <span className="text-h2 font-bold tabular-nums">{fmt.number(String(counts[key]))}</span>
              <span className="text-small text-muted-foreground">{t(`core.shophome.count.${key}`)}</span>
            </Link>
          </li>
        ),
      )}
    </ul>
  );
}
