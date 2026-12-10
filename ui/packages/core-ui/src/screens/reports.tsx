import { isoDate, type Money, type ReportCell, type ReportColumn } from "@sarbast/client-core";
import { isMessageKey, useFormat, useT } from "@sarbast/i18n";
import { type ModuleReport, useModules } from "@sarbast/sdk";
import {
  Amount,
  BarChart,
  Button,
  ChartCard,
  type ChartDatum,
  DirectionalIcon,
  DonutChart,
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
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Download, FileBarChart, Printer } from "lucide-react";
import { type ReactNode, useState } from "react";
import { todayIso, useCoreQuery, useDynamicT, useErrorText, useMoney } from "../lib";
import { Panel, Screen, TextField } from "../ui";

function isMoney(cell: ReportCell | undefined): cell is Money {
  return typeof cell === "object" && cell !== null && "minor" in cell;
}

/** All reports of the switched-on modules, grouped by section. */
export function ReportsHubScreen() {
  const t = useT();
  const dt = useDynamicT();
  const { enabled } = useModules();
  const reports = enabled.flatMap((m) => m.reports ?? []);
  const groups = new Map<string, ModuleReport[]>();
  for (const r of reports) groups.set(r.groupKey, [...(groups.get(r.groupKey) ?? []), r]);

  return (
    <Screen title={t("core.report.title")} description={t("core.report.description")} testId="reports-hub">
      {reports.length === 0 ? (
        <EmptyState icon={FileBarChart} title={t("core.report.empty")} />
      ) : (
        [...groups.entries()].map(([group, list]) => (
          <section key={group} className="flex flex-col gap-3">
            <h2 className="text-small font-semibold text-muted-foreground">{dt(group)}</h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {list.map((r) => {
                const Icon = r.icon;
                return (
                  <Link
                    key={r.id}
                    to={r.path}
                    data-testid={`report-link-${r.id}`}
                    className="group flex min-h-touch items-start gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-brand/60 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand-text">
                      <Icon aria-hidden className="size-4" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-medium">{dt(r.titleKey)}</span>
                      <span className="text-small text-muted-foreground">{dt(r.descriptionKey)}</span>
                    </span>
                    <DirectionalIcon
                      icon={ArrowRight}
                      mirror
                      className="size-4 self-center text-muted-foreground group-hover:text-foreground"
                    />
                  </Link>
                );
              })}
            </div>
          </section>
        ))
      )}
    </Screen>
  );
}

function startOfYear(): string {
  return `${todayIso().slice(0, 4)}-01-01`;
}

/** One core report: date range, table with totals, optional chart, print and CSV export. */
export function ReportViewScreen() {
  const t = useT();
  const dt = useDynamicT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const search = useSearch({ strict: false }) as { from?: string; to?: string };
  const [from, setFrom] = useState<string>(search.from ?? startOfYear());
  const [to, setTo] = useState<string>(search.to ?? todayIso());
  const validRange = !!from && !!to && from <= to;
  const report = useCoreQuery("core.report.run", { id, from: isoDate(from), to: isoDate(to) }, validRange && !!id);
  const titleKey = `core.report.name.${id}`;
  const title = isMessageKey(titleKey) ? dt(titleKey) : t("core.report.title");

  const render = (col: ReportColumn, cell: ReportCell | undefined): ReactNode => {
    if (cell === undefined || cell === "") return null;
    if (isMoney(cell)) return <Amount value={money.amount(cell)} />;
    if (col.kind === "date") return fmt.date(cell);
    if (col.kind === "qty") return <bdi dir="ltr">{fmt.number(cell)}</bdi>;
    if (col.kind === "pct") return t("core.report.pct", { value: fmt.number(cell) });
    return <bdi dir="auto">{cell}</bdi>;
  };
  const plain = (col: ReportColumn, cell: ReportCell | undefined): string =>
    cell === undefined ? "" : isMoney(cell) ? money.amount(cell) : col.kind === "date" ? fmt.date(cell) : cell;
  const colLabel = (c: ReportColumn) => {
    const key = `core.report.col.${c.label}`;
    return isMessageKey(key) ? dt(key) : c.label;
  };

  const exportCsv = () => {
    const r = report.data;
    if (!r) return;
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = [r.columns.map((c) => esc(colLabel(c))).join(",")];
    for (const row of r.rows)
      lines.push(
        r.columns.map((c) => esc(isMoney(row[c.key]) ? (row[c.key] as Money).minor : plain(c, row[c.key]))).join(","),
      );
    const url = URL.createObjectURL(new Blob([`\uFEFF${lines.join("\n")}`], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${id}-${from}-${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const chartData: ChartDatum[] = [];
  const chart = report.data?.chart;
  if (report.data && chart) {
    const labelCol = report.data.columns.find((c) => c.key === chart.label_key);
    const valueCol = report.data.columns.find((c) => c.key === chart.value_key);
    for (const row of report.data.rows) {
      const v = row[chart.value_key];
      if (!labelCol || !valueCol || v === undefined) continue;
      const label =
        labelCol.kind === "date" && typeof row[chart.label_key] === "string"
          ? fmt.day(row[chart.label_key] as string)
          : plain(labelCol, row[chart.label_key]);
      chartData.push({ label, value: isMoney(v) ? money.plot(v) : Number(v), display: plain(valueCol, v) });
    }
  }

  return (
    <Screen
      title={title}
      description={isMessageKey(`core.report.desc.${id}`) ? dt(`core.report.desc.${id}`) : undefined}
      leading={
        <Button
          variant="ghost"
          size="icon-sm"
          render={<Link to="/reports" />}
          aria-label={t("core.report.back")}
          title={t("core.report.back")}
        >
          <DirectionalIcon icon={ArrowLeft} mirror className="size-4" />
        </Button>
      }
      actions={
        <>
          <Button variant="outline" onClick={exportCsv} disabled={!report.data}>
            <Download aria-hidden />
            {t("core.report.export_csv")}
          </Button>
          <Button variant="outline" onClick={() => window.print()} disabled={!report.data}>
            <Printer aria-hidden />
            {t("core.invoice.print")}
          </Button>
        </>
      }
      testId="report-view"
    >
      <Panel className="print:hidden">
        <div className="grid gap-4 md:grid-cols-3">
          <TextField
            label={t("core.report.from")}
            type="date"
            value={from}
            onChange={setFrom}
            error={validRange ? null : t("core.report.range_error")}
          />
          <TextField label={t("core.report.to")} type="date" value={to} onChange={setTo} />
        </div>
      </Panel>
      <QueryState
        pending={validRange && report.isPending}
        error={report.error ? errorText(report.error) : null}
        onRetry={() => report.refetch()}
        rows={8}
      >
        {report.data ? (
          <div className="grid gap-4 xl:grid-cols-3">
            <Panel className={chart ? "xl:col-span-2" : "xl:col-span-3"} testId="report-table">
              {report.data.rows.length === 0 ? (
                <p className="py-6 text-center text-muted-foreground">{t("core.report.no_rows")}</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {report.data.columns.map((c) => (
                          <TableHead
                            key={c.key}
                            className={
                              c.kind === "money" || c.kind === "qty" || c.kind === "pct" ? "text-end" : undefined
                            }
                          >
                            {colLabel(c)}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.data.rows.map((row, i) => (
                        <TableRow key={i}>
                          {report.data.columns.map((c) => (
                            <TableCell
                              key={c.key}
                              className={
                                c.kind === "money" || c.kind === "qty" || c.kind === "pct" ? "text-end" : undefined
                              }
                            >
                              {render(c, row[c.key])}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                    {report.data.totals ? (
                      <TableFooter>
                        <TableRow className="font-semibold">
                          {report.data.columns.map((c, i) => (
                            <TableCell
                              key={c.key}
                              className={
                                c.kind === "money" || c.kind === "qty" || c.kind === "pct" ? "text-end" : undefined
                              }
                            >
                              {i === 0 && report.data?.totals?.[c.key] === undefined
                                ? t("core.report.col.total")
                                : render(c, report.data?.totals?.[c.key])}
                            </TableCell>
                          ))}
                        </TableRow>
                      </TableFooter>
                    ) : null}
                  </Table>
                </div>
              )}
            </Panel>
            {chart && chartData.length > 0 ? (
              <ChartCard
                title={title}
                data={chartData}
                headers={[
                  colLabel(report.data.columns.find((c) => c.key === chart.label_key) ?? report.data.columns[0]!),
                  colLabel(report.data.columns.find((c) => c.key === chart.value_key) ?? report.data.columns[0]!),
                ]}
                className="print:hidden"
                testId="report-chart"
              >
                {chart.kind === "line" ? (
                  <LineChart data={chartData} />
                ) : chart.kind === "donut" ? (
                  <DonutChart data={chartData} />
                ) : (
                  <BarChart data={chartData} tone="brand" />
                )}
              </ChartCard>
            ) : null}
          </div>
        ) : null}
      </QueryState>
    </Screen>
  );
}
