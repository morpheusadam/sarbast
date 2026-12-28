import { decAbs, decCmp, decSum, type IsoDate, isoDate } from "@sarbast/client-core";
import { useFormat } from "@sarbast/i18n";
import {
  BarChart,
  ChartCard,
  DirectionalIcon,
  EmptyState,
  LineChart,
  QueryState,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@sarbast/ui-kit";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, FileQuestion } from "lucide-react";
import { type ReactNode, useState } from "react";
import { plot, workingDay, useGoldErrorText, useGoldFormat, useGoldQuery, useGoldT } from "./lib";
import { BalanceHeadsReport } from "./tafkik";
import { LookupField, Panel, Screen } from "./ui";

export const GOLD_REPORTS = ["box_status", "stock_by_karat", "rate_history", "unfixed", "balance_heads"] as const;
type ReportId = (typeof GOLD_REPORTS)[number];

function StockReport() {
  const t = useGoldT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const dash = useGoldQuery("gold.dashboard", {});
  const rows = dash.data?.stock_by_karat ?? [];
  const data = rows.map((r) => ({ label: g.karat(r.karat), value: Number(r.weight), display: g.grams(r.weight) }));
  return (
    <QueryState
      pending={dash.isPending}
      error={dash.error ? errorText(dash.error) : null}
      onRetry={() => dash.refetch()}
      rows={5}
    >
      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          title={t("gold.report.name.stock_by_karat")}
          headers={[t("gold.tags.karat"), t("gold.tags.weight")]}
          data={data}
        >
          <BarChart data={data} tone="brand" />
        </ChartCard>
        <Panel>
          <Table data-testid="report-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t("gold.tags.karat")}</TableHead>
                <TableHead className="text-end">{t("gold.consign.pieces")}</TableHead>
                <TableHead className="text-end">{t("gold.tags.weight")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.karat}>
                  <TableCell className="font-medium">{g.karat(r.karat)}</TableCell>
                  <TableCell className="text-end tabular-nums">{fmt.number(String(r.pieces))}</TableCell>
                  <TableCell className="text-end tabular-nums">{g.grams(r.weight)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>{t("gold.common.total")}</TableCell>
                <TableCell className="text-end tabular-nums">
                  {fmt.number(String(rows.reduce((s, r) => s + r.pieces, 0)))}
                </TableCell>
                <TableCell className="text-end tabular-nums">{g.grams(decSum(rows.map((r) => r.weight)))}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </Panel>
      </div>
    </QueryState>
  );
}

function RateReport() {
  const t = useGoldT();
  const fmt = useFormat();
  const errorText = useGoldErrorText();
  const dash = useGoldQuery("gold.dashboard", {});
  const rows = dash.data?.rate_history ?? [];
  const data = rows.map((h) => ({ label: fmt.day(h.date), value: plot(h.sell_21), display: fmt.amount(h.sell_21) }));
  return (
    <QueryState
      pending={dash.isPending}
      error={dash.error ? errorText(dash.error) : null}
      onRetry={() => dash.refetch()}
      rows={8}
    >
      <ChartCard
        title={t("gold.report.name.rate_history")}
        description={t("gold.rates.trend_hint")}
        headers={[t("gold.common.date"), t("gold.rates.sell_21")]}
        data={data}
      >
        <LineChart data={data} height={260} />
      </ChartCard>
      <Panel>
        <Table data-testid="report-table">
          <TableHeader>
            <TableRow>
              <TableHead>{t("gold.common.date")}</TableHead>
              <TableHead className="text-end">{t("gold.rates.sell_21")}</TableHead>
              <TableHead className="text-end">{t("gold.rates.buy_21")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...rows].reverse().map((h) => (
              <TableRow key={h.date}>
                <TableCell>{fmt.date(h.date)}</TableCell>
                <TableCell className="text-end tabular-nums">
                  <bdi dir="ltr">{fmt.amount(h.sell_21)}</bdi>
                </TableCell>
                <TableCell className="text-end tabular-nums">
                  <bdi dir="ltr">{fmt.amount(h.buy_21)}</bdi>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>
    </QueryState>
  );
}

function UnfixedReport() {
  const t = useGoldT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const book = useGoldQuery("gold.fixing.book", {});
  const rows = (book.data?.unfixed ?? []).filter((u) => decCmp(u.grams_21, "0") !== 0);
  return (
    <QueryState
      pending={book.isPending}
      error={book.error ? errorText(book.error) : null}
      onRetry={() => book.refetch()}
      rows={6}
    >
      <Panel>
        <Table data-testid="report-table">
          <TableHeader>
            <TableRow>
              <TableHead>{t("gold.fixing.party")}</TableHead>
              <TableHead>{t("gold.fixing.since")}</TableHead>
              <TableHead className="text-end">{t("gold.fixing.total_owed_us")}</TableHead>
              <TableHead className="text-end">{t("gold.fixing.total_we_owe")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((u) => {
              const owesUs = decCmp(u.grams_21, "0") > 0;
              return (
                <TableRow key={u.party_id}>
                  <TableCell className="font-medium">{u.party_name}</TableCell>
                  <TableCell>{fmt.date(u.since)}</TableCell>
                  <TableCell className="text-end tabular-nums text-debit">
                    {owesUs ? g.grams(u.grams_21) : null}
                  </TableCell>
                  <TableCell className="text-end tabular-nums text-credit">
                    {owesUs ? null : g.grams(decAbs(u.grams_21))}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2}>{t("gold.common.total")}</TableCell>
              <TableCell className="text-end tabular-nums">
                {g.grams(decSum(rows.filter((u) => decCmp(u.grams_21, "0") > 0).map((u) => u.grams_21)))}
              </TableCell>
              <TableCell className="text-end tabular-nums">
                {g.grams(decSum(rows.filter((u) => decCmp(u.grams_21, "0") < 0).map((u) => decAbs(u.grams_21))))}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </Panel>
    </QueryState>
  );
}

/** Days back from today where the weight result starts; `null` = since the beginning. */
const PERIODS = { month: 29, today: 0 } as const;
type Period = keyof typeof PERIODS | "all";

/** First day of each period, counted back from this device's `now`. */
const startDates = (now: number): Record<Period, IsoDate | undefined> => {
  const day = (back: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() - back);
    const two = (n: number) => String(n).padStart(2, "0");
    return isoDate(`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`);
  };
  return { all: undefined, month: day(PERIODS.month), today: day(PERIODS.today) };
};

/** Pieces in stock per group; each group opens to the pieces inside it. */
function GroupDrill() {
  const t = useGoldT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const tags = useGoldQuery("gold.tag.list", {});
  const [open, setOpen] = useState<string | null>(null);
  const stock = (tags.data ?? []).filter((x) => x.status === "in_stock");
  const groups = [...new Set(stock.map((x) => x.category))].sort();
  if (groups.length === 0) return null;
  const num = "text-end tabular-nums";
  return (
    <Panel>
      <Table aria-label={t("gold.box.groups")} data-testid="box-groups">
        <TableHeader>
          <TableRow>
            <TableHead>{t("gold.box.groups")}</TableHead>
            <TableHead className={num}>{t("gold.tags.in_stock")}</TableHead>
            <TableHead className={num}>{t("gold.tags.stock_weight")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.flatMap((c) => {
            const rows = stock.filter((x) => x.category === c);
            const isOpen = open === c;
            return [
              <TableRow key={c}>
                <TableCell>
                  <button
                    type="button"
                    className="font-medium underline-offset-4 hover:underline"
                    aria-expanded={isOpen}
                    aria-label={t("gold.box.drill") + " " + c}
                    data-testid={"box-group-" + c}
                    onClick={() => setOpen(isOpen ? null : c)}
                  >
                    {c || "—"}
                  </button>
                </TableCell>
                <TableCell className={num}>{fmt.number(String(rows.length))}</TableCell>
                <TableCell className={num}>
                  <bdi dir="ltr">{g.grams(decSum(rows.map((x) => x.weight)))}</bdi>
                </TableCell>
              </TableRow>,
              ...(isOpen
                ? rows.map((x) => (
                    <TableRow key={x.id} className="bg-muted/40" data-testid="box-group-piece">
                      <TableCell>
                        <bdi dir="ltr" className="font-mono text-small">
                          {x.tag}
                        </bdi>{" "}
                        {x.name}
                      </TableCell>
                      <TableCell className={num}>{g.karat(x.karat)}</TableCell>
                      <TableCell className={num}>
                        <bdi dir="ltr">{g.grams(x.weight)}</bdi>
                      </TableCell>
                    </TableRow>
                  ))
                : []),
            ];
          })}
        </TableBody>
      </Table>
    </Panel>
  );
}

function BoxReport() {
  const t = useGoldT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const [period, setPeriod] = useState<Period>("all");
  // Fixed when the screen opens, so a re-render never moves the period.
  const [starts] = useState(() => startDates(Date.parse(`${workingDay()}T12:00:00`)));
  const from = starts[period];
  const box = useGoldQuery("gold.box.status", from ? { from } : {});
  const d = box.data;
  const refKarat = String(useGoldQuery("gold.settings.get", {}).data?.ref_karat ?? 21);
  const num = "text-end tabular-nums";
  const line = (label: string, value: ReactNode, strong = false) => (
    <TableRow key={label}>
      <TableCell className={strong ? "font-semibold" : undefined}>{label}</TableCell>
      <TableCell className={strong ? `${num} font-semibold` : num}>
        <bdi dir="ltr">{value}</bdi>
      </TableCell>
    </TableRow>
  );
  const section = (title: string, children: ReactNode) => (
    <Panel>
      <Table aria-label={title}>
        <TableHeader>
          <TableRow>
            <TableHead>{title}</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </Panel>
  );
  return (
    <QueryState
      pending={box.isPending}
      error={box.error ? errorText(box.error) : null}
      onRetry={() => box.refetch()}
      rows={8}
    >
      {d ? (
        <div className="grid items-start gap-4 xl:grid-cols-3" data-testid="report-table">
          {section(
            t("gold.box.money"),
            d.money.length === 0
              ? line(t("gold.box.no_money"), "—")
              : d.money.map((m) => (
                  <TableRow key={`${m.account_id}-${m.balance.unit}`}>
                    <TableCell>{m.name}</TableCell>
                    <TableCell className={num}>
                      <bdi dir="ltr">{fmt.amount(m.balance)}</bdi> {m.balance.unit}
                    </TableCell>
                  </TableRow>
                )),
          )}
          {section(
            t("gold.box.metal"),
            <>
              {line(t("gold.box.stock"), g.grams(d.stock_21), true)}
              {line(t("gold.box.bulk", { karat: g.karat(Number(refKarat) as never) }), g.grams(d.bulk_21))}
              {d.tags_by_karat.map((r) => line(`${t("gold.box.tags")} ${g.karat(r.karat)}`, g.grams(r.weight)))}
              {line(t("gold.fixing.total_owed_us"), g.grams(d.owed_to_us_21))}
              {line(t("gold.fixing.total_we_owe"), g.grams(d.we_owe_21))}
            </>,
          )}
          <div className="grid gap-2">
            <LookupField
              label={t("gold.box.period")}
              value={period}
              onChange={(v) => setPeriod(v as Period)}
              options={(["all", "month", "today"] as const).map((p) => ({
                value: p,
                label: t(`gold.box.period.${p}`),
              }))}
            />
            {section(
              t("gold.box.result"),
              <>
                {line(t("gold.box.money_profit"), `${fmt.amount(d.money_profit)} ${d.money_profit.unit}`)}
                {line(t("gold.box.money_net"), `${fmt.amount(d.money_net)} ${d.money_net.unit}`)}
                {line(t("gold.box.gold_profit"), g.grams(d.gold_profit_21))}
                {line(t("gold.rates.sell_21"), d.rate_21 ? fmt.amount(d.rate_21) : "—")}
                {line(t("gold.box.total"), d.result_21 === null ? "—" : g.grams(d.result_21), true)}
              </>,
            )}
            {d.result_21 === null ? <p className="text-muted-foreground text-sm">{t("gold.box.no_rate")}</p> : null}
          </div>
          <div className="xl:col-span-3">
            <GroupDrill />
          </div>
        </div>
      ) : null}
    </QueryState>
  );
}

const isReport = (id: string): id is ReportId => (GOLD_REPORTS as readonly string[]).includes(id);

/** Gold reports opened from the reports hub. */
export function GoldReportScreen() {
  const t = useGoldT();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const back = (
    <Link
      to="/reports"
      aria-label={t("gold.report.back")}
      className="grid size-9 place-items-center rounded-lg hover:bg-accent"
    >
      <DirectionalIcon icon={ArrowLeft} mirror className="size-4" />
    </Link>
  );
  if (!isReport(id)) {
    return (
      <Screen title={t("gold.report.unknown")} leading={back}>
        <EmptyState icon={FileQuestion} title={t("gold.report.unknown")}>
          {t("gold.report.unknown_hint")}
        </EmptyState>
      </Screen>
    );
  }
  return (
    <Screen
      title={t(`gold.report.name.${id}`)}
      description={t(`gold.report.desc.${id}`)}
      leading={back}
      testId={`gold-report-${id}`}
    >
      {id === "box_status" ? (
        <BoxReport />
      ) : id === "stock_by_karat" ? (
        <StockReport />
      ) : id === "rate_history" ? (
        <RateReport />
      ) : id === "balance_heads" ? (
        <BalanceHeadsReport />
      ) : (
        <UnfixedReport />
      )}
    </Screen>
  );
}
