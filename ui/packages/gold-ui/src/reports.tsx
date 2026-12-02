import { decAbs, decCmp, decSum } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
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
import { plot, useGoldErrorText, useGoldFormat, useGoldQuery } from "./lib";
import { Panel, Screen } from "./ui";

export const GOLD_REPORTS = ["stock_by_karat", "rate_history", "unfixed"] as const;
type ReportId = (typeof GOLD_REPORTS)[number];

function StockReport() {
  const t = useT();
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
  const t = useT();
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
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...rows].reverse().map((h) => (
              <TableRow key={h.date}>
                <TableCell>{fmt.date(h.date)}</TableCell>
                <TableCell className="text-end tabular-nums">
                  <bdi dir="ltr">{fmt.amount(h.sell_21)}</bdi>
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
  const t = useT();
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

const isReport = (id: string): id is ReportId => (GOLD_REPORTS as readonly string[]).includes(id);

/** Gold reports opened from the reports hub. */
export function GoldReportScreen() {
  const t = useT();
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
      {id === "stock_by_karat" ? <StockReport /> : id === "rate_history" ? <RateReport /> : <UnfixedReport />}
    </Screen>
  );
}
