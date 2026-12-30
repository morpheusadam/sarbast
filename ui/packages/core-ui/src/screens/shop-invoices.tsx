import { decIsZero, decSub, type InvoiceKind, type InvoicePageQuery, type InvoiceSummary } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Input,
  QueryState,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  ToggleGroup,
  ToggleGroupItem,
} from "@sarbast/ui-kit";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Plus, Search, Undo2, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  addDaysIso,
  docStatusTone,
  iqdOf,
  payStatusTone,
  useCoreQuery,
  useErrorText,
  useMoney,
  workingDate,
} from "../lib";
import { DateBox, Screen, SelectField } from "../ui";
import { useYearName, useYearRange } from "../years";

type Kind = "sale" | "purchase";
const base = { sale: "/sales", purchase: "/purchases" } as const;
const KINDS = ["sale", "purchase"] as const;
const PAGE = 50;
const SUMS = ["total", "paid", "open"] as const;
const VIEWS = ["all", "open", "partial", "paid", "overdue", "draft", "void"] as const;
type View = (typeof VIEWS)[number];
const viewQuery: Record<View, Partial<InvoicePageQuery>> = {
  all: {},
  open: { pay: "open" },
  partial: { pay: "partial" },
  paid: { pay: "paid" },
  overdue: { pay: "overdue" },
  draft: { status: "draft" },
  void: { status: "void" },
};
/** Payment states a link may ask for on top of the views. */
const PAY = ["paid", "partial", "unpaid"] as const;
const PERIODS = ["year", "today", "7", "30", "365", "custom", "any"] as const;
type Period = (typeof PERIODS)[number];
/** Money still owed and unfinished drafts carry from one year into the next: these views show all years. */
const ENDS = ["from", "to"] as const;
const CARRIED: readonly View[] = ["open", "overdue", "draft"];

/** Is any of it still unpaid after the day it was promised? */
export const isOverdue = (r: InvoiceSummary) =>
  r.status === "posted" && r.pay_status !== "paid" && r.due_date < workingDate();

/** Sales or purchases of the shop edition: found, paged and summed by the server, so a large shop stays quick. */
export function ShopInvoiceList({ kind }: { kind: Kind }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const asked = useSearch({ strict: false }) as { from?: string; to?: string; view?: string; pay?: string };
  const pay = PAY.find((p) => p === asked.pay);
  const [view, setView] = useState<View>(() => VIEWS.find((v) => v === asked.view) ?? "all");
  const year = useYearRange();
  const yearName = useYearName();
  const [pickedPeriod, setPeriod] = useState<Period>(() => (asked.from || asked.to ? "any" : "year"));
  const [range, setRange] = useState({ from: "", to: "" });
  const period: Period = pickedPeriod === "year" && (!year || CARRIED.includes(view)) ? "any" : pickedPeriod;
  const [returns, setReturns] = useState(false);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(text.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [text]);

  const today = workingDate();
  const since = (days: string) => addDaysIso(today, 1 - Number(days));
  const bounds: { from?: string; to?: string } =
    period === "any"
      ? asked
      : period === "year"
        ? (year as NonNullable<typeof year>)
        : period === "custom"
          ? range
          : { from: period === "today" ? today : since(period) };
  const { from, to } = bounds;
  const listKind: InvoiceKind = returns ? `${kind}_return` : kind;
  const list = useCoreQuery("core.invoice.page", {
    kind: listKind,
    ...viewQuery[view],
    ...(pay && view === "all" ? { pay } : {}),
    ...(search ? { search } : {}),
    ...(from ? { from: from as InvoicePageQuery["from"] } : {}),
    ...(to ? { to: to as InvoicePageQuery["to"] } : {}),
    limit: PAGE,
    offset: page * PAGE,
  });
  const data = list.data;
  const rows = data?.rows ?? [];
  const pages = Math.max(1, Math.ceil((data?.count ?? 0) / PAGE));
  // the year the list opens on is not a filter the person chose
  const narrowed = view !== "all" || !!pay || !!search || returns || pickedPeriod !== "year";
  // an empty first year is not an empty shop: earlier years may hold documents
  const askEver = !narrowed && data?.count === 0;
  const ever = useCoreQuery("core.invoice.page", { kind: listKind, limit: 1, offset: 0 }, askEver);
  const fresh = askEver && ever.data?.count === 0;
  const pick = (change: () => void) => {
    change();
    setPage(0);
  };
  const chips = (r: InvoiceSummary) => (
    <span className="flex flex-wrap gap-1">
      {r.status === "posted" && !returns ? (
        isOverdue(r) ? (
          <StatusChip tone="warning">{t("core.shop.view.overdue")}</StatusChip>
        ) : (
          <StatusChip tone={payStatusTone[r.pay_status]}>{t(`core.pay_status.${r.pay_status}`)}</StatusChip>
        )
      ) : (
        <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>
      )}
      {r.delivery_pending && r.status !== "void" ? (
        <StatusChip tone="warning">{t("core.invoice.delivery_pending")}</StatusChip>
      ) : null}
      {r.edits ? <StatusChip tone="neutral">{t("core.shop.edited")}</StatusChip> : null}
    </span>
  );
  const rest = (r: InvoiceSummary) => {
    if (r.status !== "posted" || returns) return null;
    const left = iqdOf(decSub(r.total.minor, r.paid.minor));
    return decIsZero(left.minor) ? null : <Amount value={money.amount(left)} tone="debit" />;
  };
  const total = (r: InvoiceSummary) => (
    <span className="inline-flex flex-col items-end">
      <Amount value={money.amount(r.total)} className="font-medium" />
      {r.doc_total && r.doc_total.unit !== r.total.unit ? (
        <span className="text-caption text-muted-foreground">
          <bdi dir="ltr">{money.full(r.doc_total)}</bdi>
        </span>
      ) : null}
    </span>
  );
  const title = t(
    returns
      ? kind === "sale"
        ? "core.invoice.sales_returns_title"
        : "core.invoice.purchases_returns_title"
      : kind === "sale"
        ? "core.invoice.sales_title"
        : "core.invoice.purchases_title",
  );

  return (
    <Screen
      title={title}
      description={t(kind === "sale" ? "core.shop.sales_note" : "core.shop.purchases_note")}
      actions={
        <>
          <Button
            variant={returns ? "secondary" : "outline"}
            aria-pressed={returns}
            onClick={() => pick(() => setReturns(!returns))}
            data-testid="invoice-returns-toggle"
          >
            <Undo2 aria-hidden />
            {t("core.invoice.returns")}
          </Button>
          <Button render={<Link to={`${base[kind]}/new`} />} data-testid="invoice-new">
            <Plus aria-hidden />
            {t(kind === "sale" ? "core.action.new_sale" : "core.action.new_purchase")}
          </Button>
        </>
      }
      testId="shop-invoices"
    >
      <nav aria-label={t("core.shopmenu.invoices")} className="flex gap-1 self-start rounded-lg border bg-card p-1">
        {KINDS.map((k) => (
          <Link
            key={k}
            to={base[k]}
            aria-current={k === kind ? "page" : undefined}
            className="flex min-h-10 items-center rounded-md px-4 text-small text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
            data-testid={`invoices-${k}`}
          >
            {t(k === "sale" ? "core.nav.sales" : "core.nav.purchases")}
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap items-end gap-3">
        <label className="relative min-w-0 flex-1 basis-64">
          <span className="sr-only">{t("core.shop.find_invoice")}</span>
          <Search aria-hidden className="absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground" />
          <Input
            className="h-11 ps-9"
            value={text}
            placeholder={t("core.shop.find_invoice")}
            onChange={(e) => setText(e.target.value)}
            data-testid="invoice-search"
          />
        </label>
        <SelectField
          label={t("core.shop.period")}
          value={period}
          onChange={(v) => pick(() => setPeriod(v as Period))}
          options={PERIODS.filter((p) => p !== "year" || (year && !CARRIED.includes(view))).map((p) => ({
            value: p,
            label:
              p === "year"
                ? t("core.years.option", { year: year ? yearName(year) : "" })
                : p === "custom"
                  ? t("core.money.period_custom")
                  : p === "any"
                    ? t("core.period.all_years")
                    : t(`core.shop.period.${p}`),
          }))}
          testId="invoice-period"
        />
        {period === "custom"
          ? ENDS.map((k) => (
              <DateBox
                key={k}
                className="w-60"
                aria-label={t(k === "from" ? "core.money.date_from" : "core.money.date_to")}
                value={range[k]}
                onChange={(v) => pick(() => setRange({ ...range, [k]: v }))}
                data-testid={`invoice-${k}`}
              />
            ))
          : null}
      </div>
      <div className="overflow-x-auto">
        <ToggleGroup
          aria-label={t("core.invoice.status")}
          value={[view]}
          onValueChange={(v) => {
            const next = v.at(-1) as View | undefined;
            if (next) pick(() => setView(next));
          }}
        >
          {VIEWS.map((v) => (
            <ToggleGroupItem key={v} value={v} className="min-h-10 whitespace-nowrap px-3" data-testid={`view-${v}`}>
              {t(`core.shop.view.${v}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {(asked.from && period === "any") || pay ? (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => navigate({ to: base[kind], search: {}, replace: true })}
        >
          {pay ? t(`core.pay_status.${pay}`) : null}
          {asked.from ? (
            <span>
              {asked.to
                ? `${fmt.date(asked.from)} – ${fmt.date(asked.to)}`
                : t("core.common.since", { date: fmt.date(asked.from) })}
            </span>
          ) : null}
          <X aria-hidden />
        </Button>
      ) : null}

      <QueryState
        pending={list.isPending || (askEver && ever.isPending)}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        {rows.length === 0 ? (
          <div
            className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-10 text-center"
            data-testid="invoice-empty"
          >
            <p className="text-muted-foreground">
              {t(
                !fresh
                  ? "core.shop.none_match"
                  : kind === "sale"
                    ? "core.shop.no_sales_yet"
                    : "core.shop.no_purchases_yet",
              )}
            </p>
            {!fresh ? null : (
              <Button render={<Link to={`${base[kind]}/new`} />}>
                <Plus aria-hidden />
                {t(kind === "sale" ? "core.action.new_sale" : "core.action.new_purchase")}
              </Button>
            )}
          </div>
        ) : (
          <>
            <dl className="grid grid-cols-3 gap-3 rounded-xl border bg-card p-4" data-testid="invoice-totals">
              {SUMS.map((k) => (
                <div key={k} className="min-w-0">
                  <dt className="text-caption text-muted-foreground">{t(`core.shop.sum.${k}`)}</dt>
                  <dd className="truncate font-semibold">
                    <Amount
                      value={money.amount(data?.totals[k] ?? iqdOf("0"))}
                      tone={k === "open" && !decIsZero(data?.totals.open.minor ?? "0") ? "debit" : "neutral"}
                    />
                  </dd>
                </div>
              ))}
            </dl>
            <ul className="divide-y rounded-xl border bg-card md:hidden">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link
                    to={`${base[kind]}/${r.id}`}
                    className="flex items-start justify-between gap-3 p-4 hover:bg-muted/50"
                  >
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="truncate font-medium">{r.party_name}</span>
                      <span className="text-caption text-muted-foreground">
                        <bdi dir="ltr">{r.number}</bdi> · {fmt.date(r.date)}
                      </span>
                      {chips(r)}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      {total(r)}
                      <span className="text-small">{rest(r)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="overflow-x-auto rounded-xl border bg-card max-md:hidden">
              <Table data-testid="invoice-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("core.invoice.number")}</TableHead>
                    <TableHead>{t("core.invoice.date")}</TableHead>
                    <TableHead>{t(kind === "sale" ? "core.invoice.customer" : "core.invoice.supplier")}</TableHead>
                    <TableHead>{t("core.invoice.status")}</TableHead>
                    <TableHead className="text-end">{t("core.invoice.total")}</TableHead>
                    <TableHead className="text-end">{t("core.shop.sum.open")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow
                      key={r.id}
                      className="cursor-pointer"
                      onClick={() => navigate({ to: `${base[kind]}/${r.id}` })}
                    >
                      <TableCell>
                        <Link
                          to={`${base[kind]}/${r.id}`}
                          className="font-medium text-brand-text underline-offset-4 hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <bdi dir="ltr">{r.number}</bdi>
                        </Link>
                      </TableCell>
                      <TableCell>{fmt.date(r.date)}</TableCell>
                      <TableCell>{r.party_name}</TableCell>
                      <TableCell>{chips(r)}</TableCell>
                      <TableCell className="text-end">{total(r)}</TableCell>
                      <TableCell className="text-end">{rest(r)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {pages > 1 ? (
              <nav className="flex items-center justify-center gap-3" aria-label={t("core.shop.pages")}>
                <Button
                  variant="outline"
                  size="icon"
                  disabled={page === 0}
                  aria-label={t("core.shop.page_before")}
                  onClick={() => setPage(page - 1)}
                >
                  <ChevronRight aria-hidden className="ltr:rotate-180" />
                </Button>
                <span className="text-small">
                  {t("core.shop.page_of", { page: fmt.number(page + 1), pages: fmt.number(pages) })}
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  disabled={page + 1 >= pages}
                  aria-label={t("core.shop.page_after")}
                  onClick={() => setPage(page + 1)}
                  data-testid="page-next"
                >
                  <ChevronLeft aria-hidden className="ltr:rotate-180" />
                </Button>
              </nav>
            ) : null}
          </>
        )}
      </QueryState>
    </Screen>
  );
}
