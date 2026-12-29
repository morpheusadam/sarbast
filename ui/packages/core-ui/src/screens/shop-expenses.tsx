import { type ExpenseKind, type IsoDate, type ShopExpenseQuery, type ShopExpenseRow } from "@sarbast/client-core";
import { useYearName, useYearRange } from "../years";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  QueryState,
} from "@sarbast/ui-kit";
import { ChevronLeft, ChevronRight, Plus, Repeat, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { AttachmentsPanel } from "../attachments/attachments-panel";
import {
  addDaysIso,
  iqdOf,
  periodStart,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useMoney,
  workingDate,
} from "../lib";
import { Facts, ReasonDialog, Screen, SelectField } from "../ui";
import { ExpenseForm, type ExpenseSeed } from "./expense-form";
import { ExportExpensesButton } from "./shop-expense-export";

const PAGE = 50;

const MONTHS = 36;

const KINDS: readonly ExpenseKind[] = ["expense", "income"];

/** The first days of the last `count` months of the reader's calendar, newest first. */
function monthStarts(today: string, locale: string, count: number): string[] {
  const starts = [periodStart(today, "month", locale)];
  while (starts.length < count) {
    starts.push(periodStart(addDaysIso(starts.at(-1) as string, -1), "month", locale));
  }
  return starts;
}

function ExpenseDetail({
  row,
  onClose,
  onCorrect,
}: {
  row: ShopExpenseRow;
  onClose: () => void;
  onCorrect: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const locale = useLocale();
  const errorText = useErrorText();
  const boxes = useCoreQuery("core.money.accounts", { all: true });
  const reverse = useCoreMutation("core.journal.reverse");
  const [removing, setRemoving] = useState(false);
  const box = boxes.data?.find((a) => a.id === row.cash_id);
  const facts = [
    { label: t("core.invoice.date"), value: fmt.date(row.date) },
    { label: t("core.expense.shop.category"), value: row.account_name },
    { label: t("core.money.amount"), value: money.full(row.amount) },
    {
      label: t(row.kind === "income" ? "core.expense.shop.received_into" : "core.expense.shop.paid_from"),
      value: row.cash_name || row.party_name,
    },
    ...(row.method ? [{ label: t("core.expense.shop.method"), value: t(`core.method.${row.method}`) }] : []),
    ...(box ? [{ label: t("core.expense.shop.balance"), value: money.full(box.balance) }] : []),
    ...(row.receipt_no
      ? [{ label: t("core.expense.shop.receipt_no"), value: <bdi dir="ltr">{row.receipt_no}</bdi> }]
      : []),
    ...(row.item_name ? [{ label: t("core.expense.shop.item"), value: row.item_name }] : []),
    ...(row.note ? [{ label: t("core.expense.shop.note"), value: row.note }] : []),
  ];
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="max-h-[90dvh] overflow-y-auto md:max-w-2xl"
        data-testid="expense-detail"
      >
        <DialogHeader>
          <DialogTitle>{row.reason}</DialogTitle>
          <DialogDescription>
            <bdi dir="ltr">{row.number}</bdi>
          </DialogDescription>
        </DialogHeader>
        <Facts items={facts} />
        <AttachmentsPanel ownerKind="journal" ownerId={row.id} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setRemoving(true)} data-testid="expense-delete">
            {t("core.invoice.void")}
          </Button>
          {row.cash_id ? (
            <Button onClick={onCorrect} data-testid="expense-correct">
              {t("core.money.correct")}
            </Button>
          ) : null}
        </div>
        {removing ? (
          <ReasonDialog
            title={t("core.document.void_title", { number: row.number })}
            description={t("core.document.cancel_body")}
            submitLabel={t("core.invoice.void")}
            pending={reverse.isPending}
            error={reverse.error ? errorText(reverse.error) : null}
            onClose={() => setRemoving(false)}
            onSubmit={(reason) =>
              reverse.mutate({ entry_id: row.id, date: workingDate(), reason }, { onSuccess: onClose })
            }
            testId="expense-void-dialog"
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** The shop's expenses by month and category, with the monthly ones one tap away. */
export function ShopExpenses() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const locale = useLocale();
  const months = monthStarts(workingDate(), locale, MONTHS);
  const thisMonth = months[0] as string;
  // "" is all time
  const [month, setMonth] = useState<string>(thisMonth);
  const [category, setCategory] = useState("");
  // costs and other income are listed and summed apart
  const [kind, setKind] = useState<ExpenseKind>("expense");
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [form, setForm] = useState<{ seed: ExpenseSeed | null } | null>(null);
  const [shownRow, setShownRow] = useState<ShopExpenseRow | null>(null);
  // a new expense opens once the list has it, so its photo can be added at once
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(text.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [text]);

  const at = months.indexOf(month);
  const year = useYearRange();
  const yearName = useYearName();
  const range = month
    ? {
        from: month,
        to:
          at > 0
            ? addDaysIso(months[at - 1] as string, -1)
            : addDaysIso(periodStart(addDaysIso(month, 32), "month", locale), -1),
      }
    : year;
  const filters: ShopExpenseQuery = {
    kind,
    ...(range ? { from: range.from as ShopExpenseQuery["from"], to: range.to as ShopExpenseQuery["to"] } : {}),
    ...(category ? { category_id: category } : {}),
    ...(search ? { search } : {}),
  };
  const list = useCoreQuery("core.expense.page", {
    ...filters,
    month_from: thisMonth as ShopExpenseQuery["month_from"],
    limit: PAGE,
    offset: page * PAGE,
  });
  const data = list.data;
  const rows = data?.rows ?? [];
  const pages = Math.max(1, Math.ceil((data?.count ?? 0) / PAGE));
  const detail = shownRow ?? rows.find((r) => r.id === fresh) ?? null;
  const closeDetail = () => {
    setShownRow(null);
    setFresh(null);
  };

  return (
    <Screen
      title={t("core.nav.expenses")}
      description={t("core.expense.shop.description")}
      actions={
        <>
          <ExportExpensesButton query={filters} disabled={!data?.count} />
          <Button onClick={() => setForm({ seed: null })} data-testid="shop-expense-new">
            <Plus aria-hidden />
            {t(kind === "expense" ? "core.expense.shop.new" : "core.expense.shop.new_income")}
          </Button>
        </>
      }
      testId="shop-expenses"
    >
      <div className="flex gap-2" role="group" aria-label={t("core.expense.kind")}>
        {KINDS.map((k) => (
          <Button
            key={k}
            variant={kind === k ? "secondary" : "outline"}
            aria-pressed={kind === k}
            onClick={() => {
              setKind(k);
              setCategory("");
              setPage(0);
            }}
            data-testid={`expense-kind-${k}`}
          >
            {t(`core.expense.${k}`)}
          </Button>
        ))}
      </div>
      {kind === "expense" && data?.repeats.length ? (
        <section className="rounded-xl border bg-card p-4" data-testid="expense-repeats">
          <h2 className="mb-2 text-small font-semibold">{t("core.expense.shop.repeats")}</h2>
          <div className="flex flex-wrap gap-2">
            {data.repeats.map((r) => (
              <Button key={r.id} variant="outline" onClick={() => setForm({ seed: { row: r, correct: false } })}>
                <Repeat aria-hidden />
                {r.reason} · {money.full(r.amount)}
              </Button>
            ))}
          </div>
        </section>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <label className="relative min-w-0 flex-1 basis-64">
          <span className="sr-only">{t("core.expense.shop.find")}</span>
          <Search aria-hidden className="absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground" />
          <Input
            className="h-11 ps-9"
            value={text}
            placeholder={t("core.expense.shop.find")}
            onChange={(e) => setText(e.target.value)}
            data-testid="expense-search"
          />
        </label>
        <SelectField
          label={t("core.expense.shop.month")}
          value={month}
          onChange={(v) => {
            setMonth(v);
            setPage(0);
          }}
          options={[
            ...months.map((m) => ({ value: m, label: fmt.month(m as IsoDate) })),
            { value: "", label: year ? t("core.years.option", { year: yearName(year) }) : t("core.money.any") },
          ]}
          testId="expense-month"
        />
        <SelectField
          label={t("core.expense.shop.category")}
          value={category}
          onChange={(v) => {
            setCategory(v);
            setPage(0);
          }}
          options={[
            { value: "", label: t("core.money.any") },
            ...(data?.categories ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
          testId="expense-filter-category"
        />
      </div>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={6}
      >
        {rows.length === 0 ? (
          <p
            className="rounded-xl border border-dashed p-10 text-center text-muted-foreground"
            data-testid="expense-empty"
          >
            {t(
              search || category
                ? "core.expense.shop.none_match"
                : kind === "expense"
                  ? "core.expense.shop.none"
                  : "core.expense.shop.none_income",
            )}
          </p>
        ) : (
          <>
            <section className="rounded-xl border bg-card p-4" data-testid="expense-totals">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-small text-muted-foreground">{t("core.money.total")}</h2>
                <Amount value={money.amount(data?.total ?? iqdOf("0"))} className="text-h3 font-bold" />
              </div>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-small">
                {(data?.categories ?? []).map((c) => (
                  <li key={c.id} className="flex gap-1">
                    <span className="text-muted-foreground">{c.name}</span>
                    <span className="font-medium">{money.full(c.total)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <ul className="divide-y rounded-xl border bg-card">
              {rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="flex min-h-touch w-full items-start justify-between gap-3 p-4 text-start hover:bg-muted/50"
                    onClick={() => setShownRow(r)}
                    data-testid="expense-row"
                  >
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="truncate font-medium">{r.reason}</span>
                      <span className="text-caption text-muted-foreground">
                        {[
                          fmt.date(r.date),
                          r.account_name,
                          r.item_name,
                          r.cash_name || r.party_name,
                          r.method && t(`core.method.${r.method}`),
                          r.receipt_no,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className="shrink-0 font-semibold">{money.full(r.amount)}</span>
                  </button>
                </li>
              ))}
            </ul>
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
      {form ? (
        <ExpenseForm
          seed={form.seed}
          kind={kind}
          onClose={() => setForm(null)}
          onSaved={(id) => {
            setForm(null);
            setShownRow(null);
            setFresh(id);
          }}
        />
      ) : null}
      {detail && !form ? (
        <ExpenseDetail
          key={detail.id}
          row={detail}
          onClose={closeDetail}
          onCorrect={() => setForm({ seed: { row: detail, correct: true } })}
        />
      ) : null}
    </Screen>
  );
}
