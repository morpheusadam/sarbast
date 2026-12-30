import {
  type InvoiceTender,
  intStr,
  isoDate,
  type MoneyAccount,
  parseUserDecimal,
  type PayMethod,
} from "@sarbast/client-core";
import { baseUnit, useT } from "@sarbast/i18n";
import { Button } from "@sarbast/ui-kit";
import { type KeyboardEvent, useId } from "react";
import { type FxState, NO_FX } from "../fx";
import { useMoney, useQuotedRates } from "../lib";
import { shopTender, sumTenders, tenderInput, useTenderRates } from "../screens/shop-settle";
import { FormDialog, SelectField, TextField, toMinor } from "../ui";
import type { Kind } from "./invoice-common";
import { LinkButton } from "./kit";
import { useCurrencyName } from "./money-common";

/** "How much of this invoice was paid?": the questions, what they come to, and the checks. */

export type Choice = "" | "full" | "part" | "debt";
/** new = asked while saving; draft = finishing a draft; open = money for a posted invoice. */
export type SettleFor = "new" | "draft" | "open";

export interface SettleAnswers {
  choice: Choice;
  amount: string;
  date: string;
  method: PayMethod | "";
  account: string;
  reference: string;
  chequeDue: string;
  /** The day the rest is due. */
  restDue: string;
  /** Typed here; null = the day's own rate. */
  rate: string | null;
}

export const noAnswers = (date: string, restDue: string): SettleAnswers => ({
  choice: "",
  amount: "",
  date,
  method: "",
  account: "",
  reference: "",
  chequeDue: "",
  restDue,
  rate: null,
});

const METHODS = ["cash", "card", "transfer", "cheque", "other"] as const;

export interface SettleBill {
  kind: Kind;
  /** False while no customer is chosen: then nothing may stay owed. */
  named: boolean;
  due: bigint;
  unit: string;
  /** The day of the invoice. */
  date: string;
  accounts: readonly MoneyAccount[];
  /** The rate typed on the invoice form, for that one currency. */
  typed?: { unit: string; rate: string };
}

/** Works the answers out: which account, what it pays, what is left, and the payments to send. */
export function useSettle(bill: SettleBill, a: SettleAnswers, own: boolean) {
  const home = baseUnit();
  const { accounts, due, unit } = bill;
  const same = accounts.filter((x) => x.balance.unit === unit);
  const account = accounts.find((x) => x.id === a.account) ?? (a.account || same.length !== 1 ? undefined : same[0]);
  const paidIn = account?.balance.unit ?? unit;
  /** The one currency whose rate this payment hangs on; "" when none does. */
  const rated = paidIn === unit ? "" : paidIn !== home ? paidIn : unit;
  const units = [unit, paidIn].filter((u) => u !== home);
  const quoted = useQuotedRates(units, isoDate(bill.date)).rows;
  // an invoice being written goes by its own day; money for a posted one by the day it was paid
  const day = own || a.date !== bill.date ? a.date : "";
  const shell = { ...shopTender(1, a.choice === "full" ? null : a.amount, a.method || "cash"), date: day };
  const table = useTenderRates([shell], units, (u) => quoted.find((r) => r.code === u)?.rate ?? "");
  const typed = own ? (a.rate === null ? undefined : { unit: rated, rate: a.rate }) : bill.typed;
  const rateOf = (u: string, on = "") =>
    typed && typed.unit === u ? (parseUserDecimal(typed.rate) ?? "") : table(u, on);
  const hand = (u: string): FxState =>
    typed && typed.unit === u && rateOf(u) ? { rate: rateOf(u), source: "manual", at: "" } : NO_FX;

  const row = {
    ...shell,
    account: account?.id ?? "",
    reference: a.reference,
    due: a.chequeDue,
    fx: paidIn !== unit ? hand(paidIn) : NO_FX,
  };
  const paying = a.choice === "full" || a.choice === "part";
  // any account goes with any way of paying here, so only the chosen one is offered to the sum
  const sums = paying && account ? sumTenders([row], due, [account], unit, rateOf) : [];
  const typedMinor = a.choice === "full" ? due : BigInt(toMinor(a.amount, paidIn) ?? "-1");
  const covers = account ? (sums[0]?.covers ?? 0n) : typedMinor > 0n ? typedMinor : 0n;
  return {
    account,
    paidIn,
    rated,
    rate: a.rate ?? (rated ? table(rated, day) : ""),
    noRate: paying && rated !== "" && !(Number(rateOf(rated, day)) > 0),
    typedMinor,
    covers,
    worth: sums[0]?.minor ?? null,
    left: due - covers,
    payments: (): InvoiceTender[] => tenderInput(sums, unit, hand(unit), rateOf),
  };
}

export type SettleSum = ReturnType<typeof useSettle>;

/** The first thing wrong with the answers, in the order they are asked. */
export function useSettleProblem() {
  const t = useT();
  const name = useCurrencyName();
  return (bill: SettleBill, a: SettleAnswers, sum: SettleSum): string | null => {
    if (!a.choice) return t("core.classic.invoice.pay.err_choice");
    if (a.choice !== "full" && !bill.named)
      return t(bill.kind === "sale" ? "core.classic.invoice.pay.err_party" : "core.classic.invoice.debt_needs_party");
    if (a.choice === "debt") return null;
    if (sum.noRate) return t("core.classic.invoice.pay.err_rate", { unit: name(sum.rated) });
    if (a.choice === "part" && sum.typedMinor <= 0n) return t("core.classic.invoice.pay.err_amount");
    if (sum.covers > bill.due) return t("core.classic.invoice.pay.err_over");
    if (!a.method) return t("core.classic.invoice.pay.err_method");
    if (!sum.account) return t("core.classic.invoice.pay.err_account");
    if (a.method === "cheque" && !a.reference.trim()) return t("core.classic.invoice.pay.err_cheque");
    return null;
  };
}

export function SettleDialog({
  mode,
  bill,
  answers: a,
  onChange,
  sum,
  error,
  pending,
  onSave,
  onDraft,
  onClose,
}: {
  mode: SettleFor;
  bill: SettleBill;
  answers: SettleAnswers;
  onChange: (next: SettleAnswers) => void;
  sum: SettleSum;
  error: string | null;
  pending: boolean;
  onSave: () => void;
  onDraft?: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const money = useMoney();
  const name = useCurrencyName();
  const group = useId();
  const sale = bill.kind === "sale";
  const cheque = a.method === "cheque";
  const set = (patch: Partial<SettleAnswers>) => onChange({ ...a, ...patch });
  const full = (minor: bigint, unit = bill.unit) => money.full({ unit, minor: intStr(String(minor)) });
  const choices: { id: Exclude<Choice, "">; label: string; note?: string }[] = [
    {
      id: "full",
      label: t(mode === "open" ? "core.classic.invoice.pay.settle" : "core.classic.invoice.pay.full"),
      note: t("core.classic.invoice.pay.full_note"),
    },
    { id: "part", label: t("core.classic.invoice.pay.part"), note: t("core.classic.invoice.pay.part_note") },
    ...(mode === "open"
      ? []
      : [
          {
            id: "debt" as const,
            label: t(sale ? "core.classic.invoice.pay.debt" : "core.classic.invoice.pay.debt_buy"),
            note: t("core.classic.invoice.pay.debt_note"),
          },
        ]),
  ];
  const summary = () => {
    if (!a.choice) return null;
    if (a.choice === "debt")
      return t(sale ? "core.classic.invoice.pay.all_debt" : "core.classic.invoice.pay.all_ours", {
        amount: full(bill.due),
      });
    if (sum.noRate) return t("core.classic.invoice.pay.rate_wanted", { unit: name(sum.rated) });
    const other = a.choice === "full" && sum.paidIn !== bill.unit && sum.worth !== null;
    return t("core.classic.invoice.pay.summary", {
      paid: other
        ? t("core.classic.invoice.pay.worth", { amount: full(sum.covers), other: full(sum.worth ?? 0n, sum.paidIn) })
        : full(sum.covers),
      left: full(sum.left > 0n ? sum.left : 0n),
    });
  };
  // Enter saves from any field of this dialog, as shop owners are used to
  const enter = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    e.stopPropagation();
    e.target.form?.requestSubmit();
  };
  const paying = a.choice === "full" || a.choice === "part";
  const said = summary();

  return (
    <FormDialog
      open
      wide
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t(
        mode === "new"
          ? "core.classic.invoice.pay.how_much"
          : mode === "draft"
            ? "core.classic.invoice.pay.finish_title"
            : "core.classic.invoice.pay.add_title",
      )}
      submitLabel={t(mode === "open" ? "core.classic.invoice.pay.add" : "core.classic.invoice.save")}
      cancelLabel={mode === "new" ? t("core.classic.back") : undefined}
      pending={pending}
      onSubmit={onSave}
      testId="invoice-settle"
      extraActions={
        onDraft ? (
          <Button type="button" variant="outline" disabled={pending} onClick={onDraft} data-testid="settle-draft">
            {t("core.classic.invoice.state.draft")}
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4" onKeyDown={enter}>
        <p className="flex items-baseline justify-between gap-3 rounded-lg bg-muted/60 p-3">
          <span>{t(mode === "open" ? "core.classic.invoice.remaining" : "core.classic.invoice.pay.total")}</span>
          <strong className="tabular-nums" data-testid="settle-total">
            {full(bill.due)}
          </strong>
        </p>
        <div
          role="radiogroup"
          aria-label={t("core.classic.invoice.pay.how_much")}
          className={mode === "open" ? "grid gap-2 md:grid-cols-2" : "grid gap-2 md:grid-cols-3"}
        >
          {choices.map((c) => (
            <label
              key={c.id}
              className="flex cursor-pointer flex-col gap-0.5 rounded-lg border p-3 has-checked:border-primary has-checked:bg-primary/10 has-focus-visible:ring-2 has-focus-visible:ring-ring"
            >
              <span className="flex items-center gap-2 font-medium">
                <input
                  type="radio"
                  name={group}
                  checked={a.choice === c.id}
                  onChange={() => set({ choice: c.id })}
                  className="accent-primary"
                  data-testid={`settle-${c.id}`}
                />
                {c.label}
              </span>
              <span className="text-caption text-muted-foreground">{c.note}</span>
            </label>
          ))}
        </div>
        {paying ? (
          <>
            {a.choice === "part" ? (
              <TextField
                label={t("core.classic.invoice.pay.amount", { currency: name(sum.paidIn) })}
                value={a.amount}
                onChange={(amount) => set({ amount })}
                inputMode="decimal"
                noExample
                autoFocus
                testId="settle-amount"
              />
            ) : null}
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                type="date"
                label={t("core.classic.invoice.pay.date")}
                value={a.date}
                onChange={(date) => set({ date })}
                noExample
              />
              <SelectField
                label={t("core.classic.method")}
                value={a.method}
                onChange={(m) => set({ method: METHODS.find((x) => x === m) ?? "" })}
                placeholder={t("core.classic.invoice.pay.pick")}
                options={METHODS.map((m) => ({ value: m, label: t(`core.classic.invoice.method.${m}`) }))}
                testId="settle-method"
              />
            </div>
            {bill.accounts.length ? (
              <SelectField
                label={t(
                  cheque
                    ? sale
                      ? "core.classic.invoice.pay.cheque_in"
                      : "core.classic.invoice.pay.cheque_out"
                    : sale
                      ? "core.classic.invoice.pay.account_in"
                      : "core.classic.invoice.pay.account_out",
                )}
                value={sum.account?.id ?? ""}
                onChange={(account) => set({ account, rate: null })}
                placeholder={t("core.classic.invoice.pay.pick")}
                options={bill.accounts.map((x) => ({
                  value: x.id,
                  label: t("core.classic.invoice.pay.account_option", {
                    name: x.name,
                    currency: name(x.balance.unit),
                  }),
                }))}
                testId="settle-account"
              />
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-small">
                {t("core.classic.invoice.pay.no_accounts")}
                <LinkButton to="/banks/new">{t("core.classic.money.make_account")}</LinkButton>
              </div>
            )}
            {mode !== "new" && sum.rated ? (
              <TextField
                label={t("core.classic.money.rate", { unit: name(sum.rated), base: name(baseUnit()) })}
                value={sum.rate}
                onChange={(rate) => set({ rate })}
                inputMode="decimal"
                noExample
                testId="settle-rate"
              />
            ) : null}
            {a.method && a.method !== "cash" ? (
              <div className="grid gap-4 md:grid-cols-2">
                <TextField
                  label={t(cheque ? "core.classic.invoice.pay.cheque_no" : "core.classic.invoice.pay.reference")}
                  value={a.reference}
                  onChange={(reference) => set({ reference })}
                  dir="ltr"
                  required={cheque}
                  noExample
                  history={false}
                  testId="settle-reference"
                />
                {cheque ? (
                  <TextField
                    type="date"
                    label={t("core.classic.invoice.pay.cheque_due")}
                    value={a.chequeDue}
                    onChange={(chequeDue) => set({ chequeDue })}
                    noExample
                  />
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
        {mode === "new" && (a.choice === "part" || a.choice === "debt") ? (
          <TextField
            type="date"
            label={t("core.classic.invoice.pay.rest_due")}
            value={a.restDue}
            onChange={(restDue) => set({ restDue })}
            noExample
          />
        ) : null}
        {said ? (
          <p aria-live="polite" className="rounded-lg bg-muted/60 p-3 text-small" data-testid="settle-summary">
            {said}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-small text-destructive" data-testid="settle-error">
            {error}
          </p>
        ) : null}
      </div>
    </FormDialog>
  );
}
