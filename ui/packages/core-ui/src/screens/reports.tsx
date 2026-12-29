import { useYearName, useYearRange } from "../years";
import {
  decSum,
  type Money,
  type ReportCell,
  type ReportColumn,
  type ReportResult,
  isoDate,
} from "@sarbast/client-core";
import { type MessageKey, dirOf, isMessageKey, useCalendar, useFormat, useLocale, useT } from "@sarbast/i18n";
import { type ModuleReport, useModules } from "@sarbast/sdk";
import {
  cn,
  Amount,
  BarChart,
  Button,
  ChartCard,
  Checkbox,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Label,
  type ChartDatum,
  DirectionalIcon,
  DonutChart,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  downloadCsv,
  downloadXlsx,
  type XlsxCell,
  EmptyState,
  Input,
  isTypingTarget,
  LineChart,
  matchesText,
  matchKey,
  NativeSelect,
  PrintPortal,
  QueryState,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
  useToast,
} from "@sarbast/ui-kit";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ChevronDown,
  Columns3,
  Download,
  FileSpreadsheet,
  FileBarChart,
  FileClock,
  Printer,
  Settings2,
  Star,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import {
  bucketEnd,
  periodStart,
  reportDefaultTo,
  workingDate,
  seedNames,
  useCoreQuery,
  useDynamicT,
  useErrorText,
  useMoney,
  useStamp,
} from "../lib";
import { addRecent, sameView, toggleFavourite, toggleSavedView, useReportPrefs } from "../report-prefs";
import { useCompanyPrintGate } from "../print-lock";
import { useShop } from "../shop";
import { SHOP_ONLY_REPORTS, SHOP_REPORT_GROUPS } from "../shop-reports";
import { type PrintSettings, savePrintSettings, usePrintSettings } from "../report-print";
import { Panel, plainAmount, Screen, DateBox } from "../ui";
import { LINE_STYLE, ReportNotes } from "./report-shop-notes";
import { bookPath, PHONE_CARDS } from "./shop-books";

const TABS = ["favourites", "all", "recent", "saved"] as const;
type Tab = (typeof TABS)[number];
const PERIODS = ["today", "week", "month", "year", "custom"] as const;
type Period = (typeof PERIODS)[number];
const DEFAULT_PERIOD: Period = "year";
const CARD_LABELS =
  "max-md:[&_td[data-label]]:before:me-1 max-md:[&_td[data-label]]:before:text-muted-foreground max-md:[&_td[data-label]]:before:content-[attr(data-label)]";
const PAGE_WIDE = "@page { size: A4 landscape; margin: 12mm; }";
const PAGE_TALL = "@page { size: A4 portrait; margin: 12mm; }";

type Search = Record<string, string | undefined>;

/** Drops empty values, so the address only holds what differs from the default. */
function clean(search: Search): Record<string, string> {
  return Object.fromEntries(Object.entries(search).filter((e): e is [string, string] => Boolean(e[1])));
}

/** Filters kept in the address: back returns the same view, and a view can be shared. */
function useUrlFilters() {
  const search = useSearch({ strict: false }) as Search;
  const navigate = useNavigate();
  const set = (patch: Search) =>
    void navigate({ to: ".", search: clean({ ...search, ...patch }) as never, replace: true });
  return [search, set] as const;
}

/** `/` focuses the search box of the screen. */
function useFilterKey() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matchKey(e, "filter") || isTypingTarget(e.target)) return;
      e.preventDefault();
      ref.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return ref;
}

function periodLabel(t: ReturnType<typeof useT>, p: Period): string {
  return p === "custom" ? t("core.contact.period_custom") : t(`core.period.${p}`);
}

/** A hub row's description; a module may need live values in it (e.g. the reference karat).
 *  Give it a `key` per report: each module brings its own hooks, so one instance must not switch reports. */
function ReportDescription({ report }: { report: ModuleReport }) {
  const dt = useDynamicT();
  const params = report.useDescriptionParams?.();
  // a shop deals in no coins
  const shopCoins = useShop() && report.descriptionKey === "core.report.desc.currency_split";
  const key = shopCoins ? "core.shop.report.currency_split" : report.descriptionKey;
  return <>{dt(key, params)}</>;
}

/** All reports of the switched-on modules: favourites, all, recent and saved views. */
export function ReportsHubScreen() {
  const t = useT();
  const dt = useDynamicT();
  const fmt = useFormat();
  const navigate = useNavigate();
  const { enabled } = useModules();
  const shop = useShop();
  const reports = enabled.flatMap((m) => m.reports ?? []).filter((r) => shop || !SHOP_ONLY_REPORTS.includes(r.id));
  const byId = new Map(reports.map((r) => [r.id, r]));
  const prefs = useReportPrefs();
  const [search, setSearch] = useUrlFilters();
  const searchRef = useFilterKey();
  const tab: Tab = TABS.find((x) => x === search.tab) ?? "all";
  const q = search.q ?? "";
  // A description with a live value ({karat}) has no value here: drop the "undefined" it would print into the search text.
  const found = (r: ModuleReport) =>
    !q || matchesText(`${dt(r.titleKey)} ${dt(r.descriptionKey).replace(/undefined/g, "")}`, q);
  const pick = (ids: readonly string[]) => ids.flatMap((id) => byId.get(id) ?? []).filter(found);

  const row = (r: ModuleReport) => {
    const Icon = r.icon;
    const starred = prefs.favourites.includes(r.id);
    const starLabel = starred ? t("core.report.favourite_remove") : t("core.report.favourite_add");
    return (
      <li key={r.id} className="flex items-center gap-1 border-b last:border-b-0">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-pressed={starred}
          aria-label={`${starLabel}: ${dt(r.titleKey)}`}
          title={starLabel}
          data-testid={`report-star-${r.id}`}
          onClick={() => toggleFavourite(r.id)}
        >
          <Star aria-hidden className={starred ? "fill-brand text-brand" : "text-muted-foreground"} />
        </Button>
        <Link
          to={r.path}
          data-testid={`report-link-${r.id}`}
          onClick={() => addRecent(r.id)}
          className="group flex min-h-touch min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Icon aria-hidden className="size-4 shrink-0 text-brand-text" />
          <span className="flex min-w-0 flex-1 flex-col md:flex-row md:items-baseline md:gap-4">
            <span className="shrink-0 font-medium md:w-64">{dt(r.titleKey)}</span>
            <span className="truncate text-small text-muted-foreground">
              <ReportDescription key={r.id} report={r} />
            </span>
          </span>
          <DirectionalIcon
            icon={ArrowRight}
            mirror
            className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
          />
        </Link>
      </li>
    );
  };
  const list = (items: readonly ModuleReport[]) => (
    <Panel>
      <ul>{items.map(row)}</ul>
    </Panel>
  );
  const empty = (text: string) => <EmptyState icon={FileBarChart} title={q ? t("core.report.search_empty") : text} />;

  let body: ReactNode;
  if (tab === "saved") {
    const views = prefs.saved.flatMap((view) => {
      const r = byId.get(view.report);
      return r && found(r) ? [{ view, r }] : [];
    });
    body = views.length ? (
      <Panel>
        <ul>
          {views.map(({ view, r }) => {
            const s = view.search;
            const period = PERIODS.find((p) => p === s.period) ?? DEFAULT_PERIOD;
            const detail = [
              periodLabel(t, period),
              s.from ? `${fmt.date(s.from)} – ${fmt.date(s.to ?? workingDate())}` : "",
              s.q ?? "",
            ];
            return (
              <li key={JSON.stringify(view)} className="flex items-center gap-1 border-b last:border-b-0">
                <button
                  type="button"
                  data-testid={`report-saved-${r.id}`}
                  onClick={() => void navigate({ to: r.path, search: s as never })}
                  className="flex min-h-touch min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-start hover:bg-accent/40"
                >
                  <Bookmark aria-hidden className="size-4 shrink-0 text-brand-text" />
                  <span className="font-medium">{dt(r.titleKey)}</span>
                  <span className="truncate text-small text-muted-foreground">
                    {detail.filter(Boolean).join(" · ")}
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("core.report.remove_view")}
                  title={t("core.report.remove_view")}
                  onClick={() => toggleSavedView(view)}
                >
                  <X aria-hidden />
                </Button>
              </li>
            );
          })}
        </ul>
      </Panel>
    ) : (
      empty(t("core.report.saved_empty"))
    );
  } else if (tab === "all" && shop) {
    const groups = Object.entries(SHOP_REPORT_GROUPS)
      .map(([group, ids]) => [group, pick(ids)] as const)
      .filter(([, items]) => items.length);
    body = groups.length
      ? groups.map(([group, items]) => (
          <section key={group} className="flex flex-col gap-2" data-testid={`report-group-${group}`}>
            <h2 className="text-small font-semibold">{dt(`core.report.group.${group}`)}</h2>
            <p className="text-caption text-muted-foreground">{dt(`core.report.group_hint.${group}`)}</p>
            {list(items)}
          </section>
        ))
      : empty(t("core.report.empty"));
  } else if (tab === "all") {
    const groups = new Map<string, ModuleReport[]>();
    for (const r of reports.filter(found)) groups.set(r.groupKey, [...(groups.get(r.groupKey) ?? []), r]);
    body = groups.size
      ? [...groups.entries()].map(([group, items]) => (
          <section key={group} className="flex flex-col gap-2">
            <h2 className="text-small font-semibold text-muted-foreground">{dt(group)}</h2>
            {list(items)}
          </section>
        ))
      : empty(t("core.report.empty"));
  } else {
    const items = pick(tab === "recent" ? prefs.recent : prefs.favourites);
    body = items.length
      ? list(items)
      : empty(tab === "recent" ? t("core.report.recent_empty") : t("core.report.favourites_empty"));
  }

  return (
    <Screen title={t("core.report.title")} description={t("core.report.description")} testId="reports-hub">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={(v) => setSearch({ tab: v === "all" ? "" : String(v) })}>
          <TabsList>
            {TABS.map((x) => (
              <TabsTrigger key={x} value={x} data-testid={`report-tab-${x}`}>
                {t(`core.report.tab.${x}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Input
          ref={searchRef}
          type="search"
          className="w-full md:w-72"
          aria-label={t("core.report.search")}
          placeholder={`${t("core.report.search")}  /`}
          data-testid="report-search"
          value={q}
          onChange={(e) => setSearch({ q: e.target.value })}
          onKeyDown={(e) => {
            const first = reports.find(found);
            if (e.key !== "Enter" || !first) return;
            addRecent(first.id);
            void navigate({ to: first.path });
          }}
        />
      </div>
      {body}
    </Screen>
  );
}

/** Rows the server names itself (no account behind them), shown in the UI language. */
const SYNTHETIC_ROWS: Readonly<Record<string, MessageKey>> = {
  "Current earnings": "core.report.synthetic.current_earnings",
  "Gold inventory (at cost)": "core.report.synthetic.gold_inventory",
  "Gold owed by parties": "core.report.synthetic.gold_due_from",
  "Gold owed to parties": "core.report.synthetic.gold_due_to",
  "Gold opening capital (at value)": "core.report.synthetic.gold_capital",
  "Gold inventory offset (cost of sales)": "core.report.synthetic.gold_inventory_offset",
  "Change in gold inventory": "core.report.synthetic.gold_inventory_change",
  "Net sales": "core.report.synthetic.net_sales",
  "Gross profit": "core.report.synthetic.gross_profit",
  "Total expenses": "core.report.synthetic.total_expenses",
  "Net profit": "core.report.synthetic.net_profit",
  "Goods bought in this period": "core.report.synthetic.purchased",
};

function isMoney(cell: ReportCell | undefined): cell is Money {
  return typeof cell === "object" && cell !== null && "minor" in cell;
}

const isNumeric = (c: ReportColumn) => c.kind === "money" || c.kind === "qty" || c.kind === "pct";
const endClass = (c: ReportColumn) => (isNumeric(c) ? "text-end" : undefined);

type Row = ReportResult["rows"][number];
interface Group {
  title: string;
  rows: Row[];
}

/** Sum of a money column; `null` for other columns and for mixed currencies. */
function subtotal(rows: readonly Row[], col: ReportColumn): Money | null {
  if (col.kind !== "money") return null;
  const cells = rows.map((r) => r[col.key]).filter(isMoney);
  const first = cells[0];
  if (!first || cells.some((c) => c.unit !== first.unit)) return null;
  return { ...first, minor: decSum(cells.map((c) => c.minor)) as Money["minor"] };
}

interface Drill {
  to: string;
  search?: Record<string, string>;
}

/** Where the figures of a row come from. Report rows carry names, not ids, so records are matched by name. */
function useDrill(data: ReportResult | undefined, from: string, to: string) {
  const labels = new Set(data?.columns.map((c) => c.label));
  const accounts = useCoreQuery("core.account.list", {}, labels.has("account"));
  const items = useCoreQuery("core.item.list", {}, labels.has("item"));
  const partyReport = data?.id === "party_list";
  const parties = useCoreQuery(
    "core.party.list",
    { kind: "all" },
    labels.has("customer") || labels.has("party") || partyReport,
  );
  return (row: Row): Drill | null => {
    // a shop report says itself what a row is made of
    const own = (key: string) => (typeof row[key] === "string" ? row[key] : "");
    if (own("doc_type")) return bookPath(own("doc_type"), own("doc_id"), own("number"));
    if (own("account_id")) return { to: "/ledger", search: { account: own("account_id"), from, to } };
    if (own("open")) return { to: `/reports/${own("open")}`, search: { from, to } };
    for (const c of data?.columns ?? []) {
      const cell = row[c.key];
      if (typeof cell !== "string" || !cell) continue;
      if (c.label === "account") {
        const a = accounts.data?.find((x) => !x.is_group && (x.name === cell || seedNames(x).includes(cell)));
        if (a) return { to: "/ledger", search: { account: a.id, from, to } };
      } else if (c.label === "item") {
        const item = items.data?.find((x) => x.name === cell);
        if (item) return { to: `/items/${item.id}` };
      } else if (c.label === "customer" || c.label === "party" || (partyReport && c.key === "name")) {
        const party = parties.data?.find((x) => x.name === cell);
        if (party) return { to: `/contacts/${party.id}` };
      } else if (c.label === "month") {
        const [y, m] = cell.split("-").map(Number);
        if (y && m) {
          const starts = (data?.rows ?? []).map((r) => r[c.key]).filter((v): v is string => typeof v === "string");
          const end = bucketEnd(cell, starts[starts.indexOf(cell) + 1], to);
          return { to: "/documents", search: { from: cell, to: end } };
        }
      } else if (c.kind === "date") {
        const type: Record<string, string> = data?.id === "sales_daily" ? { type: "sale" } : {};
        return { to: "/documents", search: { ...type, from: cell, to: cell } };
      }
    }
    return null;
  };
}

/** One core report: period, filter, columns, grouping, drill-down, Excel and print. */
export function ReportViewScreen() {
  const t = useT();
  const shop = useShop();
  const dt = useDynamicT();
  const fmt = useFormat();
  const locale = useLocale();
  const money = useMoney();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const [search, setSearch] = useUrlFilters();
  const searchRef = useFilterKey();
  const prefs = useReportPrefs();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [printing, setPrinting] = useState(false);
  const [printOpts, setPrintOpts] = useState(false);
  const ps = usePrintSettings(id);
  const askPrint = useCompanyPrintGate();

  const period: Period =
    PERIODS.find((p) => p === search.period) ?? (search.from || search.to ? "custom" : DEFAULT_PERIOD);
  const closeState = useCoreQuery("core.close.get", {});
  const isDefaultPeriod = !search.period && !search.from && !search.to;
  const defaultTo = isDefaultPeriod
    ? reportDefaultTo(workingDate(), closeState.data?.latest_posted_date)
    : workingDate();
  const extended = defaultTo !== workingDate();
  // in the shop "year" is the fiscal year being looked at
  const fiscal = useYearRange();
  const yearName = useYearName();
  const year = period === "year" ? fiscal : null;
  const from = period === "custom" ? (search.from ?? "") : (year?.from ?? periodStart(workingDate(), period, locale));
  const to = period === "custom" ? (search.to ?? workingDate()) : year && year.to < defaultTo ? year.to : defaultTo;
  const validRange = !!from && !!to && from <= to;
  const liveCalendar = useCalendar();
  const calendar = liveCalendar === "local" && locale === "fa" ? "jalali" : "gregorian";
  const report = useCoreQuery(
    "core.report.run",
    { id, from: isoDate(from), to: isoDate(to), calendar },
    validRange && !!id,
  );
  const data = report.data;
  const drill = useDrill(data, from, to);
  const accounts = useCoreQuery("core.account.list", {}, !!data?.columns.some((c) => c.label === "account"));

  useEffect(() => {
    if (id) addRecent(id);
  }, [id]);

  // The print sheet is only in the page while printing; Ctrl+P prints it too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matchKey(e, "print")) return;
      e.preventDefault();
      askPrint(() => setPrinting(true));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [askPrint]);
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [printing]);

  // Titles come from the module that offers the report, so a plugin's report needs no core text.
  const meta = useModules()
    .enabled.flatMap((m) => m.reports ?? [])
    .find((x) => x.id === id);
  const title = meta && isMessageKey(meta.titleKey) ? dt(meta.titleKey) : t("core.report.title");
  const stamp = useStamp();
  const colLabel = (c: ReportColumn) => {
    const key = `core.report.col.${c.label}`;
    return isMessageKey(key) ? dt(key) : c.label;
  };
  const enumLabel = (value: string) => {
    const key = `core.report.value.${value}`;
    return isMessageKey(key) ? dt(key) : value;
  };
  // report rows carry the stored account name (seeded English or the raw key): show the UI-language name (F74)
  const accountText = (col: ReportColumn, cell: string): string => {
    if (col.label !== "account") return cell;
    const synthetic = SYNTHETIC_ROWS[cell];
    if (synthetic) return dt(synthetic);
    return accounts.data?.find((a) => !a.is_group && seedNames(a).includes(cell))?.name ?? cell;
  };
  const plain = (col: ReportColumn, cell: ReportCell | undefined): string => {
    if (cell === undefined || cell === "") return "";
    if (isMoney(cell)) return money.amount(cell);
    if (col.kind === "date") return fmt.date(cell);
    if (col.kind === "datetime") return stamp(cell);
    return col.kind === "enum" ? enumLabel(cell) : accountText(col, cell);
  };
  const render = (col: ReportColumn, cell: ReportCell | undefined): ReactNode => {
    if (cell === undefined || cell === "") return null;
    if (isMoney(cell)) return <Amount value={money.amount(cell)} />;
    if (col.kind === "date") return fmt.date(cell);
    if (col.kind === "datetime") return stamp(cell);
    if (col.kind === "enum") return enumLabel(cell);
    if (col.kind === "qty") return <bdi dir="ltr">{fmt.number(cell)}</bdi>;
    if (col.kind === "pct") return t("core.report.pct", { value: fmt.number(cell) });
    return <bdi dir="auto">{accountText(col, cell)}</bdi>;
  };

  const hidden = new Set((search.hide ?? "").split(",").filter(Boolean));
  const allColumns = data?.columns ?? [];
  const shown = allColumns.filter((c) => !hidden.has(c.key));
  const columns = shown.length ? shown : allColumns;
  const q = search.q ?? "";
  const textColumns = allColumns.filter((c) => !isNumeric(c));
  const rows = (data?.rows ?? []).filter(
    (r) => !q || matchesText(textColumns.map((c) => plain(c, r[c.key])).join(" "), q),
  );

  // Top-level account of a row, found by its account name.
  const accountGroup = (row: Row): string => {
    const col = allColumns.find((c) => c.label === "account");
    const list = accounts.data ?? [];
    let node = list.find(
      (a) =>
        !a.is_group &&
        (a.name === (col ? row[col.key] : undefined) || seedNames(a).includes(String(col ? row[col.key] : ""))),
    );
    while (node?.parent_id) {
      const parent = list.find((a) => a.id === node?.parent_id);
      if (!parent) break;
      node = parent;
    }
    return node?.name ?? t("core.common.none");
  };
  const groupOptions = [
    ...(data?.rows.some((r) => accountGroup(r) !== t("core.common.none"))
      ? [{ value: "account_group", label: t("core.report.group_account") }]
      : []),
    ...textColumns
      .filter((c) => new Set(data?.rows.map((r) => plain(c, r[c.key]))).size < (data?.rows.length ?? 0))
      .map((c) => ({ value: c.key, label: colLabel(c) })),
  ];
  // a grouped report (the balance sheet carries a `section` column) opens grouped until the user picks "none"
  const defaultGroup = allColumns.some((c) => c.key === "section") ? "section" : "";
  const groupBy = groupOptions.find((o) => o.value === (search.group ?? defaultGroup))?.value ?? "";
  const groups: Group[] = [];
  if (groupBy) {
    const col = allColumns.find((c) => c.key === groupBy);
    for (const row of rows) {
      const name = col ? plain(col, row[col.key]) : accountGroup(row);
      const group = groups.find((g) => g.title === name);
      if (group) group.rows.push(row);
      else groups.push({ title: name, rows: [row] });
    }
  }

  const exportRows = () => [...rows, ...(data?.totals && !q ? [data.totals] : [])];
  // Files keep ISO dates and plain digits so a spreadsheet can sort and add them up.
  const raw = (col: ReportColumn, cell: ReportCell | undefined): string => {
    if (cell === undefined) return "";
    if (isMoney(cell)) return plainAmount(cell);
    return col.kind === "enum" ? enumLabel(cell) : accountText(col, cell);
  };
  const exportCsv = () =>
    downloadCsv(`${id}-${from}-${to}`, [
      columns.map(colLabel),
      ...exportRows().map((row) => columns.map((c) => raw(c, row[c.key]))),
    ]);
  const exportXlsx = () =>
    downloadXlsx(
      `${id}-${from}-${to}`,
      [
        columns.map(colLabel),
        ...exportRows().map((row) =>
          columns.map((c): XlsxCell => {
            const value = raw(c, row[c.key]);
            return value && (c.kind === "money" || c.kind === "qty") ? { number: value } : value;
          }),
        ),
      ],
      { sheet: title, rtl: locale !== "en" && locale !== "tr" && locale !== "fr" /* fa, ckb, ar */ },
    );

  // Menu leaves: ?view=details|answers label the report, ?view=export downloads the Excel file once the data is in.
  const focus = search.view;
  const toast = useToast();
  const exported = useRef(false);
  useEffect(() => {
    if (focus !== "export" || !data || exported.current) return;
    exported.current = true;
    exportXlsx();
    toast.add({ title: t("core.report.export_started"), type: "success" });
    setSearch({ view: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, data]);

  const chartData: ChartDatum[] = [];
  const chart = data?.chart;
  const labelCol = allColumns.find((c) => c.key === chart?.label_key);
  const valueCol = allColumns.find((c) => c.key === chart?.value_key);
  if (chart && labelCol && valueCol) {
    for (const row of rows) {
      const v = row[chart.value_key];
      if (v === undefined) continue;
      const raw = row[chart.label_key];
      const label = labelCol.kind === "date" && typeof raw === "string" ? fmt.day(raw) : plain(labelCol, raw);
      chartData.push({ label, value: isMoney(v) ? money.plot(v) : Number(v), display: plain(valueCol, v) });
    }
  }

  const view = { report: id, search: clean({ ...search, tab: "" }) };
  const isSaved = prefs.saved.some((v) => sameView(v, view));
  const unavailable = (report.error as { envelope?: { code?: string } } | null)?.envelope?.code === "not_implemented";

  const dataRow = (row: Row, key: number, linked: boolean) => {
    const target = linked ? drill(row) : null;
    const open = () => target && void navigate({ to: target.to, search: (target.search ?? {}) as never });
    const linkKey = columns.find((c) => !isNumeric(c) && c.label !== "code")?.key ?? columns[0]?.key;
    return (
      <TableRow
        key={key}
        className={`${target ? "cursor-pointer" : ""} ${LINE_STYLE[String(row.style)] ?? ""}`}
        onClick={target ? open : undefined}
      >
        {columns.map((c) => (
          <TableCell key={c.key} className={endClass(c)} data-label={cardLabel(c, row[c.key])}>
            {target && c.key === linkKey ? (
              <button
                type="button"
                className="rounded text-start underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                data-testid="report-drill"
              >
                {render(c, row[c.key])}
              </button>
            ) : (
              render(c, row[c.key])
            )}
          </TableCell>
        ))}
      </TableRow>
    );
  };

  // on a phone a shop's rows are cards, so each figure names its column
  const cardLabel = (c: ReportColumn, cell: ReportCell | undefined) =>
    shop && isNumeric(c) && cell ? colLabel(c) : undefined;
  const table = (printed: boolean) => (
    <Table>
      <TableHeader className={printed ? undefined : "sticky top-0 z-10 bg-card"}>
        <TableRow>
          {columns.map((c) => (
            <TableHead key={c.key} className={endClass(c)}>
              {colLabel(c)}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {groupBy
          ? groups.map((g) => {
              const open = printed || !closed.has(g.title);
              return (
                <Fragment key={g.title}>
                  <TableRow className="bg-muted/40 font-semibold">
                    {columns.map((c, i) => {
                      const sum = subtotal(g.rows, c);
                      return (
                        <TableCell
                          key={c.key}
                          className={i === 0 ? undefined : endClass(c)}
                          data-label={i > 0 && sum ? colLabel(c) : undefined}
                        >
                          {i === 0 ? (
                            <button
                              type="button"
                              aria-expanded={open}
                              data-testid="report-group"
                              className="flex items-center gap-1 whitespace-nowrap"
                              onClick={() => {
                                const next = new Set(closed);
                                if (!next.delete(g.title)) next.add(g.title);
                                setClosed(next);
                              }}
                            >
                              {printed ? null : (
                                <ChevronDown aria-hidden className={open ? "size-4" : "size-4 rotate-90"} />
                              )}
                              <bdi dir="auto">{g.title}</bdi>
                            </button>
                          ) : sum ? (
                            <Amount value={money.amount(sum)} />
                          ) : null}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                  {open ? g.rows.map((row, i) => dataRow(row, i, !printed)) : null}
                </Fragment>
              );
            })
          : rows.map((row, i) => dataRow(row, i, !printed))}
      </TableBody>
      {data?.totals && (!printed || ps.totals) ? (
        <TableFooter className={printed ? undefined : "sticky bottom-0 bg-muted"}>
          <TableRow className="font-semibold">
            {columns.map((c, i) => (
              <TableCell key={c.key} className={endClass(c)} data-label={cardLabel(c, data.totals?.[c.key])}>
                {i === 0 && !isNumeric(c)
                  ? q
                    ? t("core.report.total_all")
                    : t("core.report.col.total")
                  : render(c, data.totals?.[c.key])}
              </TableCell>
            ))}
          </TableRow>
        </TableFooter>
      ) : null}
    </Table>
  );

  return (
    <Screen
      title={title}
      description={
        meta?.descriptionKey && isMessageKey(meta.descriptionKey) ? (
          <ReportDescription key={meta.id} report={meta} />
        ) : undefined
      }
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
          <Button variant="outline" aria-pressed={isSaved} onClick={() => toggleSavedView(view)}>
            <Bookmark aria-hidden className={isSaved ? "fill-current" : undefined} />
            {isSaved ? t("core.report.view_saved") : t("core.report.save_view")}
          </Button>
          <Button variant="outline" onClick={exportCsv} disabled={!data}>
            <Download aria-hidden />
            {t("core.report.export_csv")}
          </Button>
          <Button variant="outline" onClick={exportXlsx} disabled={!data}>
            <FileSpreadsheet aria-hidden />
            {t("core.report.export_xlsx")}
          </Button>
          <Button variant="outline" onClick={() => askPrint(() => setPrinting(true))} disabled={!data}>
            <Printer aria-hidden />
            {t("core.invoice.print")}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t("core.report.print_settings")}
            title={t("core.report.print_settings")}
            onClick={() => setPrintOpts(true)}
            data-testid="report-print-settings"
          >
            <Settings2 aria-hidden />
          </Button>
        </>
      }
      testId="report-view"
    >
      {focus === "details" || focus === "answers" ? (
        <p className="text-small font-medium" role="status" data-testid="report-view-focus">
          {t(focus === "details" ? "core.report.view.details" : "core.report.view.answers")}
        </p>
      ) : null}
      {extended ? (
        <p className="text-small text-fg-muted" role="status" data-testid="report-period-extended">
          {t("core.report.period_extended", { date: fmt.date(to) })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <fieldset className="flex flex-wrap gap-1" aria-label={t("core.report.period")}>
          {PERIODS.map((p) => (
            <Button
              key={p}
              size="sm"
              variant={p === period ? "secondary" : "ghost"}
              aria-pressed={p === period}
              data-testid={`report-period-${p}`}
              onClick={() => setSearch(p === "custom" ? { period: p, from, to } : { period: p, from: "", to: "" })}
            >
              {p === "year" && fiscal ? t("core.years.option", { year: yearName(fiscal) }) : periodLabel(t, p)}
            </Button>
          ))}
        </fieldset>
        <DateBox
          className="w-60"
          aria-label={t("core.report.from")}
          value={from}
          onChange={(v) => setSearch({ period: "custom", from: v, to })}
        />
        <DateBox
          className="w-60"
          aria-label={t("core.report.to")}
          value={to}
          onChange={(v) => setSearch({ period: "custom", from, to: v })}
        />
        <Input
          ref={searchRef}
          type="search"
          className="w-44"
          aria-label={t("core.report.filter")}
          placeholder={`${t("core.report.filter")}  /`}
          data-testid="report-filter"
          value={q}
          onChange={(e) => setSearch({ q: e.target.value })}
        />
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" data-testid="report-columns" />}>
            <Columns3 aria-hidden />
            {t("core.report.columns")}
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {allColumns.map((c) => (
              <DropdownMenuCheckboxItem
                key={c.key}
                checked={columns.includes(c)}
                disabled={columns.length === 1 && columns[0] === c}
                onCheckedChange={(on) => {
                  const next = new Set(hidden);
                  if (on) next.delete(c.key);
                  else next.add(c.key);
                  setSearch({ hide: [...next].join(",") });
                }}
              >
                {colLabel(c)}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {groupOptions.length ? (
          <div className="w-44">
            <NativeSelect
              aria-label={t("core.report.group_by")}
              data-testid="report-group-by"
              value={groupBy}
              onChange={(e) => setSearch({ group: e.target.value })}
            >
              <option value="">{t("core.report.group_none")}</option>
              {groupOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}
      </div>
      {!validRange ? (
        <p role="alert" className="text-small text-destructive">
          {t("core.report.range_error")}
        </p>
      ) : null}
      {unavailable ? (
        <EmptyState icon={FileClock} title={t("core.report.not_available")}>
          {t("core.report.not_available_hint")}
        </EmptyState>
      ) : (
        <QueryState
          pending={validRange && report.isPending}
          error={report.error ? errorText(report.error) : null}
          onRetry={() => report.refetch()}
          rows={8}
        >
          {data ? (
            <div className="grid gap-4 xl:grid-cols-3">
              <ReportNotes data={data} />
              <Panel className={chart ? "xl:col-span-2" : "xl:col-span-3"} testId="report-table">
                {rows.length === 0 ? (
                  <p className="py-6 text-center text-muted-foreground">{t("core.report.no_rows")}</p>
                ) : (
                  <div className={cn("[&>div]:max-h-[70vh] [&>div]:overflow-auto", shop && [PHONE_CARDS, CARD_LABELS])}>
                    {table(false)}
                  </div>
                )}
              </Panel>
              {chart && chartData.length > 0 && labelCol && valueCol ? (
                <ChartCard
                  title={title}
                  data={chartData}
                  headers={[colLabel(labelCol), colLabel(valueCol)]}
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
      )}
      {printing && data ? (
        <PrintPortal>
          <style>{columns.length > 4 ? PAGE_WIDE : PAGE_TALL}</style>
          <div className="mb-3">
            <h1 className="text-h2 font-bold">{ps.title.trim() || title}</h1>
            <p className="text-small">
              {fmt.date(from)} – {fmt.date(to)}
            </p>
          </div>
          {table(true)}
          {ps.footer.trim() ? <p className="mt-3 whitespace-pre-line text-small">{ps.footer}</p> : null}
        </PrintPortal>
      ) : null}
      {printOpts ? (
        <PrintSettingsDialog
          initial={ps}
          placeholder={title}
          onSave={(next) => {
            savePrintSettings(id, next);
            setPrintOpts(false);
          }}
          onClose={() => setPrintOpts(false)}
        />
      ) : null}
    </Screen>
  );
}

/** Title, footer line and totals row of this report's printed sheet; kept on this device. */
function PrintSettingsDialog({
  initial,
  placeholder,
  onSave,
  onClose,
}: {
  initial: PrintSettings;
  placeholder: string;
  onSave: (next: PrintSettings) => void;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [draft, setDraft] = useState(initial);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")} data-testid="report-print-dialog">
        <DialogHeader>
          <DialogTitle>{t("core.report.print_settings")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Label className="flex flex-col gap-1">
            {t("core.report.print_title")}
            <Input
              value={draft.title}
              placeholder={placeholder}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              data-testid="report-print-title"
            />
          </Label>
          <Label className="flex flex-col gap-1">
            {t("core.report.print_footer")}
            <Input
              example={t("core.example.print_footer")}
              value={draft.footer}
              onChange={(e) => setDraft({ ...draft, footer: e.target.value })}
              data-testid="report-print-footer"
            />
          </Label>
          <Label className="flex items-center gap-2">
            <Checkbox
              checked={draft.totals}
              onCheckedChange={(v) => setDraft({ ...draft, totals: v === true })}
              data-testid="report-print-totals"
            />
            {t("core.report.print_totals")}
          </Label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              {t("kit.close")}
            </Button>
            <Button onClick={() => onSave(draft)} data-testid="report-print-save">
              {t("core.report.print_save")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
