import { type IntStr, isoDate, type PayMethod, type ShopExpenseRow } from "@sarbast/client-core";
import { baseUnit, type MessageKey, minorToDecimal, useT } from "@sarbast/i18n";
import { Button, Checkbox, lastOr, writeLast } from "@sarbast/ui-kit";
import { Plus } from "lucide-react";
import { useState } from "react";
import { FxRateBlock, NO_FX, type FxState } from "../fx";
import { baseEquivalent } from "../fx-math";
import { useCoreMutation, useCoreQuery, useErrorText, workingDate } from "../lib";
import { amountError, DateBox, FormDialog, SelectField, TextField, toMinor } from "../ui";
import { ShopItemPanel } from "./shop-item-panel";

/** The costs a shop meets first; one tap picks the category, making it the first time. */
const COMMON = ["rent", "wages", "electricity", "water", "internet", "transport", "repairs"] as const;
const METHODS: readonly PayMethod[] = ["cash", "card", "transfer", "cheque"];

/** The first free account number for a new kind of expense. */
function freeCode(codes: readonly string[]): string {
  let n = 6901;
  while (codes.includes(String(n))) n += 1;
  return String(n);
}

export interface ExpenseSeed {
  row: ShopExpenseRow;
  /** true: the row is corrected (reversed when saved); false: a new one like it (a monthly cost). */
  correct: boolean;
}

export function ExpenseForm({
  seed,
  onClose,
  onSaved,
}: {
  seed: ExpenseSeed | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  const save = useCoreMutation("core.expense.save");
  const addAccount = useCoreMutation("core.account.save");
  const accounts = useCoreQuery("core.account.list", {});
  const boxes = useCoreQuery("core.money.accounts", {});
  const items = useCoreQuery("core.item.list", {});
  const row = seed?.row;
  const [category, setCategory] = useState(row?.category_id ?? "");
  const [adding, setAdding] = useState<string | null>(null);
  const [reason, setReason] = useState(row && row.reason !== row.account_name ? row.reason : "");
  const [amount, setAmount] = useState(row ? minorToDecimal(row.amount.minor, row.amount.unit) : "");
  const [from, setFrom] = useState(row?.cash_id ?? "");
  const [item, setItem] = useState(row?.item_id ?? "");
  const [receipt, setReceipt] = useState(seed?.correct ? (row?.receipt_no ?? "") : "");
  const [date, setDate] = useState<string>(seed?.correct && row ? row.date : workingDate());
  const [note, setNote] = useState(row?.note ?? "");
  const [repeat, setRepeat] = useState(row?.repeat ?? false);
  const [method, setMethod] = useState<PayMethod | "">(row?.method ?? "");
  const [newItem, setNewItem] = useState(false);
  const [fx, setFx] = useState<FxState>(NO_FX);
  const [tried, setTried] = useState(false);

  const categories = (accounts.data ?? []).filter(
    (a) => a.type === "expense" && !a.is_group && a.active !== false && !a.system,
  );
  const open = (boxes.data ?? []).filter((a) => a.active !== false);
  const account =
    open.find((a) => a.id === from) ??
    open.find(
      (a) =>
        a.id ===
        lastOr(
          "expense.from",
          open.map((b) => b.id),
          "",
        ),
    ) ??
    open.find((a) => a.kind === "cash") ??
    open[0];
  const unit = account?.balance.unit ?? baseUnit();
  const foreign = unit !== baseUnit();
  // what is not said follows the box or bank paid from
  const paidBy: PayMethod = method || (account?.kind === "bank" ? "transfer" : "cash");
  const chosen = categories.find((a) => a.id === category);

  const make = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const same = categories.find((a) => a.name.trim() === clean);
    if (same) {
      setCategory(same.id);
      setAdding(null);
      return;
    }
    addAccount.mutate(
      {
        code: freeCode((accounts.data ?? []).map((a) => a.code)),
        name: clean,
        type: "expense",
        parent_id: null,
        is_group: false,
        active: true,
      },
      {
        onSuccess: (done) => {
          setCategory(done.id);
          setAdding(null);
        },
      },
    );
  };

  const amountProblem: MessageKey | null = tried ? amountError(amount, unit) : null;
  const rateProblem = tried && foreign && !fx.rate;

  const submit = () => {
    setTried(true);
    const minor = toMinor(amount, unit);
    if (!chosen || !account || minor === null || amountError(amount, unit) || (foreign && !fx.rate)) return;
    const worth = foreign ? baseEquivalent(BigInt(minor), unit, fx.rate, baseUnit()) : null;
    save.mutate(
      {
        kind: "expense",
        reason: reason.trim() || chosen.name,
        ledger_account_id: chosen.id,
        account_id: account.id,
        method: paidBy,
        amount_minor: minor,
        date: isoDate(date),
        note: note.trim(),
        receipt_no: receipt.trim(),
        ...(item ? { item_id: item } : {}),
        repeat,
        ...(worth === null ? {} : { base_minor: String(worth) as IntStr }),
        ...(seed?.correct ? { replaces: seed.row.id } : {}),
      },
      {
        onSuccess: (done) => {
          writeLast("expense.from", account.id);
          onSaved(done.id);
        },
      },
    );
  };

  const error = save.error ?? addAccount.error;
  return (
    <>
      <FormDialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={seed?.correct ? t("core.money.correct_title", { number: seed.row.number }) : t("core.expense.shop.new")}
        submitLabel={t("core.common.save")}
        // A new kind of expense is still being added: saving now would do nothing.
        pending={save.isPending || addAccount.isPending || (accounts.isFetching && !chosen)}
        onSubmit={submit}
        testId="shop-expense-form"
      >
        <SelectField
          label={t("core.expense.shop.category")}
          value={category}
          onChange={setCategory}
          options={categories.map((a) => ({ value: a.id, label: a.name }))}
          placeholder={t("core.expense.shop.choose_category")}
          searchable
          error={tried && !chosen ? t("core.validation.required") : null}
          testId="expense-category"
        />
        <div className="flex flex-wrap gap-2" data-testid="expense-common">
          {COMMON.map((k) => {
            const name = t(`core.expense.shop.common.${k}`);
            const on = chosen?.name === name;
            return (
              <Button
                key={k}
                type="button"
                size="sm"
                variant={on ? "secondary" : "outline"}
                aria-pressed={on}
                disabled={addAccount.isPending}
                onClick={() => make(name)}
                data-testid={`expense-common-${k}`}
              >
                {name}
              </Button>
            );
          })}
          <Button type="button" size="sm" variant="ghost" onClick={() => setAdding("")}>
            {t("core.expense.shop.other_category")}
          </Button>
        </div>
        {adding === null ? null : (
          <div className="flex items-end gap-2">
            <TextField
              className="min-w-0 flex-1"
              label={t("core.expense.shop.category_name")}
              value={adding}
              onChange={setAdding}
              autoFocus
              testId="expense-category-name"
            />
            <Button type="button" variant="outline" disabled={!adding.trim()} onClick={() => make(adding)}>
              {t("core.expense.shop.add_category")}
            </Button>
          </div>
        )}
        <TextField
          label={`${t("core.money.amount")} (${unit})`}
          value={amount}
          onChange={setAmount}
          inputMode="decimal"
          entry="money"
          error={amountProblem ? t(amountProblem) : undefined}
          required
          testId="expense-amount"
        />
        <SelectField
          label={t("core.expense.shop.paid_from")}
          value={account?.id ?? ""}
          onChange={(id) => {
            setFrom(id);
            setMethod("");
          }}
          options={open.map((a) => ({ value: a.id, label: a.name }))}
          testId="expense-from"
        />
        <SelectField
          label={t("core.expense.shop.method")}
          value={paidBy}
          onChange={(v) => setMethod(v as PayMethod)}
          options={METHODS.map((m) => ({ value: m, label: t(`core.method.${m}`) }))}
          testId="expense-method"
        />
        {foreign ? (
          <>
            <FxRateBlock unit={unit} date={isoDate(date)} amount={amount} value={fx} onChange={setFx} />
            {rateProblem ? (
              <p role="alert" className="text-small text-destructive">
                {t("core.error.money.rate_missing")}
              </p>
            ) : null}
          </>
        ) : null}
        <TextField
          label={t("core.expense.shop.for_what")}
          value={reason}
          onChange={setReason}
          example={t("core.expense.shop.for_what_example")}
          testId="expense-reason"
        />
        <SelectField
          label={t("core.expense.shop.item")}
          value={item}
          onChange={setItem}
          options={[
            { value: "", label: t("core.common.none") },
            ...(items.data ?? []).map((i) => ({ value: i.id, label: i.name })),
          ]}
          searchable
          testId="expense-item"
        />
        <Button type="button" size="sm" variant="ghost" className="self-start" onClick={() => setNewItem(true)}>
          <Plus aria-hidden />
          {t("core.expense.shop.new_item")}
        </Button>
        <TextField
          label={t("core.expense.shop.receipt_no")}
          value={receipt}
          onChange={setReceipt}
          dir="ltr"
          testId="expense-receipt"
        />
        <label className="flex flex-col gap-1 text-small">
          {t("core.invoice.date")}
          <DateBox value={date} onChange={setDate} />
        </label>
        <TextField label={t("core.expense.shop.note")} value={note} onChange={setNote} testId="expense-note" />
        <label className="flex min-h-touch items-center gap-2 text-small">
          <Checkbox checked={repeat} onCheckedChange={(on) => setRepeat(on === true)} data-testid="expense-repeat" />
          {t("core.expense.shop.repeat")}
        </label>
        <p className="text-caption text-muted-foreground">{t("core.expense.shop.photo_after")}</p>
        {error ? (
          <p role="alert" className="text-small text-destructive">
            {errorText(error)}
          </p>
        ) : null}
      </FormDialog>
      {newItem ? <ShopItemPanel onClose={() => setNewItem(false)} onCreated={(made) => setItem(made.id)} /> : null}
    </>
  );
}
