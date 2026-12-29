import { useYearName, useYearRange } from "../years";
import { type PaymentDoc, type ShopMoneyQuery, type ShopPaymentDoc } from "@sarbast/client-core";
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
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Printer, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { addDaysIso, docStatusTone, iqdOf, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { SelectField, TextField } from "../ui";
import { CHEQUE_TONE } from "./cheque-tone";
import { METHODS } from "./settle";
import { useSeesCost } from "./staff";

const PAGE = 50;
const PERIODS = ["any", "today", "7", "30", "365", "custom"] as const;
type Period = (typeof PERIODS)[number];
const KINDS = ["receipt", "payment", "transfer"] as const;
const ENDS = ["from", "to"] as const;
const SUMS = ["received", "paid"] as const;

/** The shop's money in and out: found, paged and summed by the server. */
export function ShopMoneyList({
  asked,
  account,
  onPrint,
  onVoid,
  onCorrect,
}: {
  /** What a link from the home asks for: one kind of movement in one period. */
  asked: { from?: string; to?: string; kind?: string };
  account: string;
  onPrint: (doc: PaymentDoc) => void;
  onVoid: (doc: PaymentDoc) => void;
  onCorrect: (doc: ShopPaymentDoc) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const full = useSeesCost();
  const money = useMoney();
  const yearName = useYearName();
  const errorText = useErrorText();
  // the shop starts on the fiscal year being looked at, unless a link asks for its own days
  const year = useYearRange();
  const [pick, setPeriod] = useState<Period | "year" | null>(asked.from || asked.to ? "custom" : null);
  const period = pick ?? (year ? "year" : "any");
  const [range, setRange] = useState({ from: asked.from ?? "", to: asked.to ?? "" });
  const [kind, setKind] = useState(asked.kind ?? "");
  const [method, setMethod] = useState("");
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const today = workingDate();
  const fiscal = period === "year" ? year : null;
  const from =
    period === "any" || period === "year"
      ? (fiscal?.from ?? "")
      : period === "custom"
        ? range.from
        : period === "today"
          ? today
          : addDaysIso(today, 1 - Number(period));
  const to = period === "custom" ? range.to : (fiscal?.to ?? "");
  const filters = [account, from, to, kind, method, search].join("|");
  // any change of filter starts again at the first page
  const [shown, setShown] = useState(filters);
  if (shown !== filters) {
    setShown(filters);
    setPage(0);
  }
  const list = useCoreQuery("core.money.page", {
    ...(account ? { account_id: account } : {}),
    ...(from ? { from: from as ShopMoneyQuery["from"] } : {}),
    ...(to ? { to: to as ShopMoneyQuery["to"] } : {}),
    ...(kind ? { kind: kind as ShopMoneyQuery["kind"] } : {}),
    ...(method ? { method: method as ShopMoneyQuery["method"] } : {}),
    ...(search ? { search } : {}),
    limit: PAGE,
    offset: page * PAGE,
  });
  const rows = list.data?.rows ?? [];
  const pages = Math.max(1, Math.ceil((list.data?.count ?? 0) / PAGE));

  const amount = (r: ShopPaymentDoc) => (
    <>
      <Amount
        value={money.amount(r.amount)}
        unit={fmt.currency(r.amount.unit)}
        tone={r.kind === "receipt" ? "profit" : r.kind === "payment" ? "loss" : "neutral"}
        className="font-medium"
      />
      {r.received ? (
        <span className="block text-caption text-muted-foreground" data-testid="money-received">
          {money.full(r.amount)} ← {money.full(r.received)}
        </span>
      ) : null}
    </>
  );
  const invoice = (r: ShopPaymentDoc) =>
    r.invoice_id && r.invoice_number ? (
      <Link
        to={`${r.invoice_kind?.startsWith("purchase") ? "/purchases" : "/sales"}/${r.invoice_id}`}
        className="font-medium text-brand-text underline-offset-4 hover:underline"
        data-testid="money-invoice"
      >
        <bdi dir="ltr">{r.invoice_number}</bdi>
      </Link>
    ) : null;
  const chips = (r: ShopPaymentDoc) => (
    <span className="flex flex-wrap items-center gap-1">
      {r.cheque_status ? (
        <span data-testid="money-cheque">
          <StatusChip tone={CHEQUE_TONE[r.cheque_status]}>
            {t("core.money.cheque_state", { state: t(`core.cheque.status.${r.cheque_status}`) })}
          </StatusChip>
        </span>
      ) : null}
      {r.status === "posted" ? null : (
        <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>
      )}
    </span>
  );
  const actions = (r: ShopPaymentDoc) => (
    <span className="flex justify-end gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${t("core.invoice.print")}: ${r.number}`}
        onClick={() => onPrint(r)}
        data-testid="money-print"
      >
        <Printer aria-hidden />
      </Button>
      {full && r.status === "posted" ? (
        <>
          <Button variant="ghost" size="sm" onClick={() => onCorrect(r)} data-testid="money-correct">
            {t("core.money.correct")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onVoid(r)} data-testid="money-void">
            {t("core.invoice.void")}
          </Button>
        </>
      ) : null}
    </span>
  );
  const kindChip = (r: ShopPaymentDoc) => (
    <StatusChip tone={r.kind === "receipt" ? "profit" : r.kind === "payment" ? "loss" : "info"}>
      {t(`core.doc_type.${r.kind}`)}
    </StatusChip>
  );
  const who = (r: ShopPaymentDoc) => r.party_name || r.account_name;

  return (
    <section className="flex flex-col gap-3" data-testid="money-list">
      <div className="flex flex-wrap items-end gap-3">
        <label className="relative min-w-0 flex-1 basis-64">
          <span className="sr-only">{t("core.money.find")}</span>
          <Search aria-hidden className="absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground" />
          <Input
            className="h-11 ps-9"
            value={text}
            placeholder={t("core.money.find")}
            onChange={(e) => setText(e.target.value)}
            data-testid="money-search"
          />
        </label>
        <SelectField
          label={t("core.shop.period")}
          value={period}
          onChange={(v) => setPeriod(v as Period | "year")}
          options={[
            ...(year ? [{ value: "year", label: t("core.years.option", { year: yearName(year) }) }] : []),
            ...PERIODS.map((p) => ({
              value: p,
              label: t(
                p === "custom"
                  ? "core.money.period_custom"
                  : p === "any" && year
                    ? "core.period.all_years"
                    : `core.shop.period.${p}`,
              ),
            })),
          ]}
          testId="money-period"
        />
        <SelectField
          label={t("core.money.kind")}
          value={kind}
          onChange={setKind}
          options={[
            { value: "", label: t("core.money.any") },
            ...KINDS.map((k) => ({ value: k, label: t(`core.doc_type.${k}`) })),
          ]}
          testId="money-kind"
        />
        <SelectField
          label={t("core.money.method")}
          value={method}
          onChange={setMethod}
          options={[
            { value: "", label: t("core.money.any") },
            ...METHODS.map((m) => ({ value: m, label: t(`core.method.${m}`) })),
          ]}
          testId="money-method"
        />
        {period === "custom" ? (
          <>
            {ENDS.map((k) => (
              <TextField
                key={k}
                label={t(k === "from" ? "core.money.date_from" : "core.money.date_to")}
                type="date"
                value={range[k]}
                onChange={(v) => setRange({ ...range, [k]: v })}
                testId={`money-${k}`}
              />
            ))}
          </>
        ) : null}
      </div>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        {rows.length === 0 ? (
          <p
            className="rounded-xl border border-dashed p-10 text-center text-muted-foreground"
            data-testid="money-empty"
          >
            {t(filters === "|||||" ? "core.money.empty" : "core.money.none_match")}
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 rounded-xl border bg-card p-4" data-testid="money-totals">
              {SUMS.map((k) => (
                <div key={k} className="min-w-0">
                  <dt className="text-caption text-muted-foreground">{t(`core.money.total_${k}`)}</dt>
                  <dd className="truncate font-semibold">
                    <Amount value={money.amount(list.data?.totals[k] ?? iqdOf("0"))} />
                  </dd>
                </div>
              ))}
            </dl>
            <ul className="divide-y rounded-xl border bg-card xl:hidden">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-col gap-2 p-4" data-testid="money-row">
                  <div className="flex items-start justify-between gap-3">
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="truncate font-medium">{who(r)}</span>
                      <span className="text-caption text-muted-foreground">
                        <bdi dir="ltr">{r.number}</bdi> · {fmt.date(r.date)} · {t(`core.method.${r.method}`)}
                      </span>
                    </span>
                    <span className="shrink-0 text-end">{amount(r)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-small">
                    {kindChip(r)}
                    {invoice(r)}
                    {chips(r)}
                  </div>
                  {actions(r)}
                </li>
              ))}
            </ul>
            <div className="overflow-x-auto rounded-xl border bg-card max-xl:hidden">
              <Table data-testid="money-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("core.invoice.number")}</TableHead>
                    <TableHead>{t("core.invoice.date")}</TableHead>
                    <TableHead>{t("core.money.party")}</TableHead>
                    <TableHead>{t("core.money.invoice")}</TableHead>
                    <TableHead>{t("core.money.account")}</TableHead>
                    <TableHead className="text-end">{t("core.money.amount")}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} data-testid="money-line">
                      <TableCell>
                        <span className="flex flex-col items-start gap-1">
                          <bdi dir="ltr" className="font-medium">
                            {r.number}
                          </bdi>
                          {kindChip(r)}
                        </span>
                      </TableCell>
                      <TableCell>{fmt.date(r.date)}</TableCell>
                      <TableCell>{r.party_name || t("core.common.none")}</TableCell>
                      <TableCell>
                        <span className="flex flex-col items-start gap-1">
                          {invoice(r)}
                          {chips(r)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="block">{r.account_name}</span>
                        <span className="text-caption text-muted-foreground">{t(`core.method.${r.method}`)}</span>
                      </TableCell>
                      <TableCell className="text-end">{amount(r)}</TableCell>
                      <TableCell>{actions(r)}</TableCell>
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
                >
                  <ChevronLeft aria-hidden className="ltr:rotate-180" />
                </Button>
              </nav>
            ) : null}
          </>
        )}
      </QueryState>
    </section>
  );
}
