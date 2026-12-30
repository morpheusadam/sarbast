import { type IntStr, isoDate, type PayMethod, type ShopExpenseRow } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, useToast } from "@sarbast/ui-kit";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { DateBox, Facts, Panel, plainAmount, Screen, SelectField, TextField } from "../ui";
import { useYearRange } from "../years";
import {
  AutoField,
  type Column,
  CompanyLine,
  DeleteAction,
  FormPage,
  LinkButton,
  ListTable,
  Missing,
  PAGE_SIZE,
  RowAction,
  useKept,
} from "./kit";
import { MoneyFields, moneyProblems, NotesField, useAllRows, useMoneyDraft, useWritable } from "./money-common";
import { QuickItemDialog } from "./quick-item";

const METHODS: readonly PayMethod[] = ["cash", "transfer", "cheque", "card", "other"];

/** The old program's words; a few differ from the receipts page. */
function useMethodName() {
  const t = useT();
  return (m: PayMethod | "", short = false) => {
    if (m === "card") return t("core.classic.expense.card");
    if (m === "other" && short) return t("core.classic.expense.other_short");
    return m ? t(`core.classic.money.${m}`) : "-";
  };
}

/** Its category's name; "-" when none was chosen and the books used their own account. */
function useCategoryName() {
  const accounts = useCoreQuery("core.account.list", {}).data ?? [];
  return (row: ShopExpenseRow) =>
    accounts.find((a) => a.id === row.category_id)?.system ? "-" : row.account_name || "-";
}

function useExpenseDelete() {
  const t = useT();
  const reverse = useCoreMutation("core.journal.reverse");
  return (entry_id: string) =>
    reverse.mutateAsync({ entry_id, date: workingDate(), reason: t("core.classic.money.void_reason") });
}

export function ClassicExpenses() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const writable = useWritable();
  const remove = useExpenseDelete();
  const method = useMethodName();
  const category = useCategoryName();
  const range = useYearRange();
  const [page, setPage] = useState(1);
  const list = useCoreQuery("core.expense.page", {
    kind: "expense",
    ...range,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  const columns: Column<ShopExpenseRow>[] = [
    { key: "number", label: t("core.classic.number"), cell: (e) => <bdi dir="ltr">{e.number}</bdi> },
    { key: "reason", label: t("core.classic.description"), cell: (e) => e.reason },
    { key: "category", label: t("core.classic.expense.category"), cell: category },
    { key: "item", label: t("core.classic.product"), cell: (e) => e.item_name || "-" },
    { key: "bank", label: t("core.classic.bank"), cell: (e) => e.cash_name },
    { key: "amount", label: t("core.classic.amount"), cell: (e) => money.full(e.amount), end: true },
    { key: "method", label: t("core.classic.method"), cell: (e) => method(e.method, true) },
    { key: "date", label: t("core.classic.date"), cell: (e) => fmt.date(e.date) },
  ];
  const add = writable ? (
    <LinkButton to="/expenses/new" primary testId="expense-new">
      {t("core.classic.expense.new")}
    </LinkButton>
  ) : undefined;
  return (
    <Screen
      title={t("core.classic.expense.title")}
      description={<CompanyLine />}
      actions={
        writable ? (
          <LinkButton to="/expenses/new" primary testId="expense-add">
            {`+ ${t("core.classic.expense.new")}`}
          </LinkButton>
        ) : undefined
      }
      testId="classic-expenses"
    >
      <QueryState pending={list.isPending} error={list.error ? errorText(list.error) : null}>
        <ListTable
          rows={list.data?.rows ?? []}
          columns={columns}
          rowKey={(e) => e.id}
          page={page}
          total={list.data?.count ?? 0}
          onPage={setPage}
          testId="expense-rows"
          empty={{ title: t("core.classic.expense.empty"), hint: t("core.classic.expense.empty_hint"), action: add }}
          actions={(e) => (
            <>
              <RowAction to={`/expenses/${e.id}`} name={e.reason}>
                {t("core.classic.view")}
              </RowAction>
              {writable ? (
                <>
                  <RowAction to={`/expenses/${e.id}/edit`} name={e.reason}>
                    {t("core.classic.edit")}
                  </RowAction>
                  <DeleteAction name={e.reason} run={() => remove(e.id)} done={t("core.classic.expense.deleted")} />
                </>
              ) : null}
            </>
          )}
        />
      </QueryState>
    </Screen>
  );
}

/** One expense by the address of its page. */
function useExpense() {
  const { id } = useParams({ strict: false }) as { id?: string };
  const all = useAllRows("core.expense.page", { kind: "expense" });
  const row = useKept(
    id,
    all.data?.find((e) => e.id === id),
  );
  return { row, query: all };
}

export function ClassicExpense() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const writable = useWritable();
  const remove = useExpenseDelete();
  const method = useMethodName();
  const category = useCategoryName();
  const accounts = useCoreQuery("core.money.accounts", { all: true }).data;
  const items = useCoreQuery("core.item.list", {}).data;
  const { row, query } = useExpense();
  if (!row) return <Missing query={query} back="/expenses" />;
  const box = accounts?.find((a) => a.id === row.cash_id);
  const item = items?.find((i) => i.id === row.item_id);
  return (
    <Screen
      title={t("core.classic.expense.view_title")}
      description={t("core.classic.money.number_line", { number: row.number })}
      actions={
        <>
          {writable ? (
            <>
              <LinkButton to={`/expenses/${row.id}/edit`} primary>
                {t("core.classic.edit")}
              </LinkButton>
              <DeleteAction
                name={row.reason}
                outlined
                run={async () => {
                  await remove(row.id);
                  void navigate({ to: "/expenses" });
                }}
                done={t("core.classic.expense.deleted")}
              />
            </>
          ) : null}
          <LinkButton to="/expenses">{t("core.classic.back")}</LinkButton>
        </>
      }
      testId="classic-expense"
    >
      <Panel title={row.number}>
        <Facts
          items={[
            { label: t("core.classic.description"), value: row.reason },
            { label: t("core.classic.amount"), value: money.full(row.amount) },
            { label: t("core.classic.date"), value: fmt.date(row.date) },
            { label: t("core.classic.method"), value: method(row.method, true) },
            ...(category(row) !== "-" ? [{ label: t("core.classic.expense.category"), value: category(row) }] : []),
            ...(row.item_name
              ? [{ label: t("core.classic.product"), value: item ? `${item.code} - ${item.name}` : row.item_name }]
              : []),
            {
              label: t("core.classic.bank"),
              value: (
                <>
                  {row.cash_name}
                  {box ? (
                    <span className="block text-small text-muted-foreground">
                      {t("core.classic.money.balance_line", { amount: money.full(box.balance) })}
                    </span>
                  ) : null}
                </>
              ),
            },
            ...(row.receipt_no
              ? [{ label: t("core.classic.expense.receipt"), value: <bdi dir="ltr">{row.receipt_no}</bdi> }]
              : []),
            ...(row.note ? [{ label: t("core.classic.note"), value: row.note }] : []),
          ]}
        />
      </Panel>
    </Screen>
  );
}

export function ClassicExpenseNew() {
  return <ExpenseForm />;
}

export function ClassicExpenseEdit() {
  const { row, query } = useExpense();
  return row ? <ExpenseForm key={row.id} old={row} /> : <Missing query={query} back="/expenses" />;
}

function ExpenseForm({ old }: { old?: ShopExpenseRow }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const save = useCoreMutation("core.expense.save");
  const next = useCoreQuery("core.shop.next_number", { kind: "expense" }, !old);
  const accounts = (useCoreQuery("core.money.accounts", { all: true }).data ?? []).filter(
    (a) => a.active !== false || a.id === old?.cash_id,
  );
  const categories = (useCoreQuery("core.account.list", {}).data ?? []).filter(
    (a) => a.type === "expense" && !a.is_group && a.active !== false && !a.system,
  );
  const items = useCoreQuery("core.item.list", {}).data ?? [];
  const [date, setDate] = useState<string>(old?.date ?? workingDate());
  const [reason, setReason] = useState(old?.reason ?? "");
  const [category, setCategory] = useState(old?.category_id ?? "");
  const [item, setItem] = useState(old?.item_id ?? "");
  const [draft, setDraft] = useState(() => ({
    unit: old?.amount.unit ?? baseUnit(),
    account: old?.cash_id ?? "",
    amount: old ? plainAmount(old.amount) : "",
    rate: old?.rate ?? null,
  }));
  const [method, setMethod] = useState<PayMethod>(old?.method || "cash");
  const [receipt, setReceipt] = useState(old?.receipt_no ?? "");
  const [notes, setNotes] = useState(old?.note ?? "");
  const [adding, setAdding] = useState(false);
  const [tried, setTried] = useState(false);
  const calc = useMoneyDraft(draft, accounts);
  const problems = moneyProblems(draft, calc);

  const submit = () => {
    setTried(true);
    if (!reason.trim() || Object.keys(problems).length || !calc.account || !calc.minor || save.isPending) return;
    const foreign = draft.unit !== baseUnit();
    // the saved value in the base currency, not the rounded rate, while nothing that makes it has changed
    const same = old && old.amount.unit === draft.unit && old.amount.minor === calc.minor && calc.rate === old.rate;
    const worth = !foreign ? null : same ? old.base.minor : calc.toBase(BigInt(calc.minor), draft.unit);
    save.mutate(
      {
        kind: "expense",
        reason: reason.trim(),
        ...(categories.some((c) => c.id === category) ? { ledger_account_id: category } : {}),
        account_id: calc.account.id,
        method,
        amount_minor: calc.minor,
        date: isoDate(date),
        note: notes.trim(),
        receipt_no: receipt.trim(),
        ...(item ? { item_id: item } : {}),
        ...(old ? { repeat: old.repeat, replaces: old.id } : {}),
        ...(worth === null ? {} : { base_minor: String(worth) as IntStr }),
      },
      {
        onSuccess: (done) => {
          toast.add({
            title: t(old ? "core.classic.expense.updated" : "core.classic.expense.created"),
            type: "success",
          });
          void navigate({ to: `/expenses/${done.id}` });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <>
      <FormPage
        title={t(old ? "core.classic.expense.edit_title" : "core.classic.expense.new")}
        submitLabel={t(old ? "core.classic.expense.update" : "core.classic.expense.submit")}
        cancelTo={old ? `/expenses/${old.id}` : "/expenses"}
        pending={save.isPending}
        onSubmit={submit}
        testId="expense-form"
      >
        <AutoField
          label={t("core.classic.expense.number")}
          value={old?.number ?? next.data?.number}
          hint={t("core.classic.auto_hint")}
        />
        <label className="flex flex-col gap-1.5 text-small font-medium">
          {t("core.classic.expense.date")}
          <DateBox value={date} onChange={setDate} />
        </label>
        <TextField
          label={t("core.classic.description")}
          value={reason}
          onChange={setReason}
          required
          autoFocus
          noExample
          error={tried && !reason.trim() ? t("core.validation.required") : null}
          testId="expense-description"
        />
        <SelectField
          label={t("core.classic.expense.category_optional")}
          value={category}
          onChange={setCategory}
          placeholder={t("core.classic.expense.choose_category")}
          options={categories.map((c) => ({ value: c.id, label: c.name }))}
          testId="expense-category"
        />
        <div className="flex flex-col gap-1">
          <SelectField
            label={t("core.classic.expense.product_optional")}
            value={item}
            onChange={setItem}
            placeholder={t("core.classic.expense.choose_product")}
            options={items
              .filter((i) => i.active || i.id === item)
              .map((i) => ({ value: i.id, label: `${i.code} - ${i.name}` }))}
            testId="expense-item"
          />
          <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setAdding(true)}>
            {`+ ${t("core.classic.expense.quick_product")}`}
          </Button>
        </div>
        <MoneyFields
          draft={draft}
          onChange={setDraft}
          accounts={accounts}
          errors={{
            account: tried && problems.account ? t(problems.account) : null,
            amount: tried && problems.amount ? t(problems.amount) : null,
            rate: tried && problems.rate ? t(problems.rate) : null,
          }}
        />
        <SelectField
          label={t("core.classic.method")}
          value={method}
          onChange={(v) => setMethod(v as PayMethod)}
          options={METHODS.map((m) => ({
            value: m,
            label: m === "card" ? t("core.classic.expense.card") : t(`core.classic.money.${m}`),
          }))}
          required
          testId="expense-method"
        />
        <TextField
          label={t("core.classic.expense.receipt")}
          value={receipt}
          onChange={setReceipt}
          noExample
          history={false}
        />
        <NotesField label={t("core.classic.note")} value={notes} onChange={setNotes} />
      </FormPage>
      <QuickItemDialog open={adding} onOpenChange={setAdding} onCreated={(i) => setItem(i.id)} />
    </>
  );
}
