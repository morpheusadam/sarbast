import { capCall, capQuery, type CoreCapabilities, type MoneyAccount, useCoreClient } from "@sarbast/client-core";
import { baseUnit, type MessageKey, useT } from "@sarbast/i18n";
import { Button, Textarea } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { baseEquivalent, fromBase } from "../fx-math";
import { useCoreQuery, useMoney } from "../lib";
import { amountError, plainAmount, SelectField, TextField, toMinor } from "../ui";
import { useFiscalYears } from "../years";
import { LinkButton } from "./kit";

/** Pieces the payment, expense and bank pages share. */

type Paged = "core.money.page" | "core.expense.page" | "core.invoice.page";
/** The most the server gives in one answer. */
const BATCH = 200;

/** Every row of a paged read, for pages the server cannot filter the way the old program did. */
export function useAllRows<K extends Paged>(id: K, input: CoreCapabilities[K]["input"]) {
  const client = useCoreClient();
  type Row = CoreCapabilities[K]["output"]["rows"][number];
  return useQuery({
    queryKey: [...capQuery(client, id, input).queryKey, "all"],
    queryFn: async () => {
      const rows: Row[] = [];
      for (;;) {
        const page = await capCall(client, id, { ...input, limit: BATCH, offset: rows.length });
        rows.push(...(page.rows as Row[]));
        if (!page.rows.length || rows.length >= page.count) return rows;
      }
    },
  });
}

/** A closed fiscal year is for reading only. */
export const useWritable = () => !useFiscalYears()?.selected.closed;

export function useCurrencyName() {
  const list = useCoreQuery("core.currency.list", {}).data;
  return (unit: string) => (Array.isArray(list) ? list.find((c) => c.code === unit)?.name : undefined) ?? unit;
}

/** The base currency, then every other one the company keeps. */
function useUnits(accounts: readonly MoneyAccount[]): string[] {
  const list = useCoreQuery("core.currency.list", {}).data;
  const listed = (Array.isArray(list) ? list : []).filter((c) => c.active).map((c) => c.code);
  return [...new Set([baseUnit(), ...listed, ...accounts.map((a) => a.balance.unit)])];
}

export interface MoneyDraft {
  unit: string;
  account: string;
  amount: string;
  /** null = the rate table's own. */
  rate: string | null;
}

export const newDraft = (unit: string = baseUnit()): MoneyDraft => ({ unit, account: "", amount: "", rate: null });

/** What the four money fields of a form add up to; `dueUnit` is the currency of the invoice being paid. */
export function useMoneyDraft(draft: MoneyDraft, accounts: readonly MoneyAccount[], dueUnit?: string) {
  const rates = useCoreQuery("core.settings.get", {}).data?.rates ?? [];
  const tableRate = (unit: string) => rates.find((r) => r.code === unit)?.rate ?? "";
  const base = baseUnit();
  const { unit } = draft;
  const shown = accounts.filter((a) => a.balance.unit === unit);
  const account = shown.find((a) => a.id === draft.account) ?? (shown.length === 1 ? shown[0] : undefined);
  /** The currency the one rate field is about. */
  const rated = unit !== base ? unit : dueUnit && dueUnit !== base ? dueUnit : "";
  const rate = rated ? (draft.rate ?? tableRate(rated)) : "";
  const rateOf = (u: string) => (u === rated ? rate : tableRate(u));
  const toBase = (minor: bigint, from: string) =>
    from === base ? minor : rateOf(from) ? baseEquivalent(minor, from, rateOf(from), base) : null;
  const convert = (minor: bigint, from: string, to: string): bigint | null => {
    if (from === to) return minor;
    const worth = toBase(minor, from);
    if (worth === null) return null;
    if (to === base) return worth;
    return rateOf(to) ? fromBase(worth, to, rateOf(to), base) : null;
  };
  const minor = toMinor(draft.amount, unit);
  return { shown, account, rated, rate, rateOf, toBase, convert, minor };
}

/** "Currency of this document", the bank, the amount and the dollar rate, as every money form has them. */
export function MoneyFields({
  draft,
  onChange,
  accounts,
  dueUnit,
  due,
  errors,
}: {
  draft: MoneyDraft;
  onChange: (next: MoneyDraft) => void;
  accounts: readonly MoneyAccount[];
  dueUnit?: string;
  /** What is left on the invoice, in its own currency. */
  due?: bigint;
  errors: { account?: string | null; amount?: string | null; rate?: string | null };
}) {
  const t = useT();
  const money = useMoney();
  const name = useCurrencyName();
  const units = useUnits(accounts);
  const calc = useMoneyDraft(draft, accounts, dueUnit);
  const set = (change: Partial<MoneyDraft>) => onChange({ ...draft, ...change });
  const groupId = useId();
  const base = baseUnit();
  const { unit } = draft;
  const other = unit !== base ? base : calc.rated;
  const converted =
    calc.minor !== null && BigInt(calc.minor) > 0n && other ? calc.convert(BigInt(calc.minor), unit, other) : null;
  const settle = due !== undefined && dueUnit ? calc.convert(due, dueUnit, unit) : null;
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <span id={groupId} className="text-small font-medium">
          {t("core.classic.money.currency_label")}
        </span>
        <div role="group" aria-labelledby={groupId} className="flex flex-wrap gap-2">
          {units.map((u) => (
            <Button
              key={u}
              type="button"
              variant={u === unit ? "default" : "outline"}
              aria-pressed={u === unit}
              onClick={() => set({ unit: u, account: "" })}
            >
              {name(u)}
            </Button>
          ))}
        </div>
        {calc.shown.length === 0 ? (
          <div className="flex flex-wrap items-center gap-2 text-small text-muted-foreground">
            {t("core.classic.money.no_account")}
            <LinkButton to="/banks/new">{t("core.classic.money.make_account")}</LinkButton>
          </div>
        ) : null}
      </div>
      <SelectField
        label={t("core.classic.bank")}
        value={calc.account?.id ?? ""}
        onChange={(account) => set({ account })}
        placeholder={t("core.classic.money.choose_bank")}
        options={calc.shown.map((a) => ({
          value: a.id,
          label: t("core.classic.money.bank_option", { name: a.name, balance: money.full(a.balance) }),
        }))}
        required
        error={errors.account}
        testId="money-account"
      />
      <div className="flex flex-col gap-1">
        <TextField
          label={t("core.classic.money.amount_in", { currency: name(unit) })}
          value={draft.amount}
          onChange={(amount) => set({ amount })}
          inputMode="decimal"
          dir="ltr"
          required
          noExample
          history={false}
          error={errors.amount}
          testId="money-amount"
        />
        {converted !== null ? (
          <p className="text-caption text-muted-foreground" aria-live="polite">
            {t("core.classic.money.equivalent", {
              amount: money.full({ unit: other, minor: String(converted) as never }),
            })}
          </p>
        ) : null}
        {settle !== null && settle > 0n ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => set({ amount: plainAmount({ unit, minor: String(settle) }) })}
          >
            {t("core.classic.money.settle", { amount: money.full({ unit, minor: String(settle) as never }) })}
          </Button>
        ) : null}
      </div>
      {calc.rated ? (
        <TextField
          label={t("core.classic.money.rate", { unit: name(calc.rated), base: name(base) })}
          value={calc.rate}
          onChange={(rate) => set({ rate })}
          inputMode="decimal"
          dir="ltr"
          required
          noExample
          history={false}
          hint={t("core.classic.money.rate_hint")}
          error={errors.rate}
          testId="money-rate"
        />
      ) : null}
    </>
  );
}

/** What is wrong with the money fields, by field. */
export function moneyProblems(
  draft: MoneyDraft,
  calc: ReturnType<typeof useMoneyDraft>,
): { account?: MessageKey; amount?: MessageKey; rate?: MessageKey } {
  const amount = amountError(draft.amount, draft.unit);
  return {
    ...(calc.account ? {} : { account: "core.validation.required" as const }),
    ...(amount ? { amount } : {}),
    ...(calc.rated && !(Number(calc.rate) > 0) ? { rate: "core.error.money.rate_missing" as const } : {}),
  };
}

export function NotesField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-small font-medium">
        {label}
      </label>
      <Textarea id={id} rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
