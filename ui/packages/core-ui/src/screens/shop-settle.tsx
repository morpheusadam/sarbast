import {
  type InvoiceTender,
  intStr,
  isoDate,
  type MoneyAccount,
  type PayMethod,
  toUserDecimal,
} from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  lastOr,
  NumberInput,
  ToggleGroup,
  ToggleGroupItem,
  useSheetPrefs,
  writeLast,
} from "@sarbast/ui-kit";
import { Plus, Trash2 } from "lucide-react";
import { FxRateBlock, type FxState, NO_FX } from "../fx";
import { useDayRates, useListNames, useMoney } from "../lib";
import { convertMinor, typedAmount } from "../shop-invoice-math";
import { SelectField, TextField, toMinor } from "../ui";
import { METHODS } from "./settle";

export type SettleMode = "full" | "part" | "none";
export const SETTLE_MODES: readonly SettleMode[] = ["full", "part", "none"];

/** One way of paying, as typed on the invoice. */
export interface ShopTender {
  key: number;
  method: PayMethod;
  account: string;
  /** null = whatever is left of the invoice. */
  amount: string | null;
  reference: string;
  /** The day the money moved; "" = the day of the invoice. */
  date: string;
  due: string;
  bank: string;
  fx: FxState;
}

export const shopTender = (key: number, amount: string | null, method: PayMethod = "cash"): ShopTender => ({
  key,
  method,
  account: "",
  amount,
  reference: "",
  date: "",
  due: "",
  bank: "",
  fx: NO_FX,
});

const lastKey = (method: PayMethod) => `settle.account.${method}`;

/** The accounts a method can use: cash goes to a cash box, everything else to a bank account when there is one. */
export function accountsFor(accounts: readonly MoneyAccount[], method: PayMethod): MoneyAccount[] {
  const open = accounts.filter((a) => !a.hide_in_vouchers);
  const fit = open.filter((a) => a.kind === (method === "cash" ? "cash" : "bank"));
  return fit.length > 0 ? fit : open;
}

export interface TenderSum {
  row: ShopTender;
  account: MoneyAccount | undefined;
  unit: string;
  /** In the account's currency; null when it cannot be read. */
  minor: bigint | null;
  /** What it takes off the invoice, in the invoice's currency. */
  covers: bigint;
}

/**
 * The rate of a currency for a payment: a payment dated another day than the invoice (`day` set)
 * is converted at that day's rate, as the books will.
 */
export function useTenderRates(
  rows: readonly ShopTender[],
  units: readonly string[],
  invoiceRate: (unit: string) => string,
) {
  const base = baseUnit();
  const onDay = useDayRates(
    units.filter((u) => u !== base),
    rows.map((r) => r.date),
  );
  return (unit: string, day = "") => (day && onDay(unit, day)) || invoiceRate(unit);
}

/** Works out every row: which account, how much, and what it pays of the invoice. */
export function sumTenders(
  rows: readonly ShopTender[],
  due: bigint,
  accounts: readonly MoneyAccount[],
  docUnit: string,
  rateOf: (unit: string, day?: string) => string,
): TenderSum[] {
  const base = baseUnit();
  const out = rows.map((row): TenderSum => {
    const list = accountsFor(accounts, row.method);
    const wanted =
      row.account ||
      lastOr(
        lastKey(row.method),
        list.filter((a) => a.balance.unit === docUnit).map((a) => a.id),
        "",
      );
    const account = list.find((a) => a.id === wanted) ?? list.find((a) => a.balance.unit === docUnit) ?? list[0];
    return { row, account, unit: account?.balance.unit ?? base, minor: null, covers: 0n };
  });
  const rate = (s: TenderSum) => (unit: string) => (unit === docUnit ? "" : s.row.fx.rate) || rateOf(unit, s.row.date);
  for (const s of out) {
    if (s.row.amount === null) continue;
    const typed = toMinor(s.row.amount, s.unit);
    if (typed === null) continue;
    s.minor = BigInt(typed);
    s.covers = convertMinor(s.minor, s.unit, docUnit, base, rate(s)) ?? 0n;
    // money of another currency rarely lands exactly: less than its smallest coin over is the whole debt
    const left = due - out.reduce((a, o) => a + (o === s ? 0n : o.covers), 0n);
    if (
      s.unit !== docUnit &&
      s.covers > left &&
      (convertMinor(s.minor - 1n, s.unit, docUnit, base, rate(s)) ?? 0n) < left
    )
      s.covers = left;
  }
  const rest = out.find((s) => s.row.amount === null);
  if (rest) {
    const left = due - out.reduce((a, s) => a + s.covers, 0n);
    rest.covers = left > 0n ? left : 0n;
    rest.minor = convertMinor(rest.covers, docUnit, rest.unit, base, rate(rest));
    // rounded up, never down, so that nothing is left owing by a fraction of a coin
    if (
      rest.minor !== null &&
      rest.unit !== docUnit &&
      (convertMinor(rest.minor, rest.unit, docUnit, base, rate(rest)) ?? 0n) < rest.covers
    )
      rest.minor += 1n;
  }
  return out;
}

/** The rows as the save call takes them; empty ones are left out. */
export function tenderInput(
  sums: readonly TenderSum[],
  docUnit: string,
  docFx: FxState,
  rateOf: (unit: string, day?: string) => string,
): InvoiceTender[] {
  const base = baseUnit();
  return sums
    .filter((s) => s.account && s.minor !== null && s.minor > 0n)
    .map((s) => {
      const day = s.row.date;
      const dayFx: FxState = day ? { rate: rateOf(s.unit, day), source: "table", at: "" } : NO_FX;
      const fx = s.unit === docUnit ? (day ? dayFx : docFx) : s.row.fx.rate ? s.row.fx : dayFx;
      if (s.account) writeLast(lastKey(s.row.method), s.account.id);
      return {
        account_id: s.account?.id ?? "",
        amount_minor: intStr(String(s.minor)),
        method: s.row.method,
        reference: s.row.reference.trim(),
        ...(s.row.date ? { date: isoDate(s.row.date) } : {}),
        ...(s.unit !== base && fx.rate
          ? { rate: fx.rate, rate_source: fx.source || "manual", ...(fx.at ? { rate_at: fx.at } : {}) }
          : {}),
        ...(docUnit !== base && s.unit !== docUnit ? { settle_unit: docUnit, settle_rate: rateOf(docUnit, day) } : {}),
        ...(s.row.method === "cheque" && s.row.due
          ? { cheque_due_date: isoDate(s.row.due), value_date: isoDate(s.row.due) }
          : {}),
        ...(s.row.method === "cheque" && s.row.bank ? { cheque_bank: s.row.bank } : {}),
      };
    });
}

/** How the invoice is paid: all of it, a part, or later; with as many ways of paying as needed. */
export function ShopSettle({
  sale,
  named,
  mode,
  onMode,
  rows,
  onRows,
  sums,
  accounts,
  open,
  docUnit,
  date,
  tried,
  errors,
}: {
  sale: boolean;
  /** False while no contact is chosen: then nothing can stay unpaid. */
  named: boolean;
  mode: SettleMode;
  onMode: (mode: SettleMode) => void;
  rows: readonly ShopTender[];
  onRows: (rows: ShopTender[]) => void;
  sums: readonly TenderSum[];
  accounts: readonly MoneyAccount[];
  /** What stays unpaid with these rows, in the invoice's currency. */
  open: bigint;
  docUnit: string;
  date: string;
  tried: boolean;
  errors: Record<string, string>;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const banks = useListNames("bank");
  const sheet = useSheetPrefs();
  const decimalMark = toUserDecimal("1.5").includes(",") ? "," : ".";
  const patch = (key: number, p: Partial<ShopTender>) => onRows(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const add = () => {
    const key = Math.max(0, ...rows.map((r) => r.key)) + 1;
    // the row that took the rest keeps what it shows; the new one takes what is left
    const kept = rows.map((r, n) =>
      r.amount === null ? { ...r, amount: typedAmount(sums[n]?.minor ?? 0n, sums[n]?.unit ?? docUnit) } : r,
    );
    onRows([...kept, shopTender(key, mode === "full" ? null : "", rows.at(-1)?.method === "cash" ? "card" : "cash")]);
  };
  const remove = (key: number) => {
    const rest = rows.filter((r) => r.key !== key);
    const last = rest.at(-1);
    onRows(rest.map((r) => (mode === "full" && r === last ? { ...r, amount: null } : r)));
  };
  let sent = -1;

  return (
    <div className="flex flex-col gap-3" data-testid="shop-settle">
      <ToggleGroup
        aria-label={t("core.shop.how_paid")}
        value={[mode]}
        onValueChange={(v) => v[0] && onMode(v[0] as SettleMode)}
        className="grid w-full grid-cols-3 gap-2"
      >
        {SETTLE_MODES.map((m) => (
          <ToggleGroupItem
            key={m}
            value={m}
            disabled={!named && m !== "full"}
            className="h-11 border aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground md:h-9"
            data-testid={`settle-${m}`}
          >
            {t(`core.shop.settle.${m}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {named ? null : <p className="text-caption text-muted-foreground">{t("core.shop.unnamed_pays")}</p>}
      {mode === "none"
        ? null
        : sums.map((s, n) => {
            const r = s.row;
            const list = accountsFor(accounts, r.method);
            const counts = s.minor !== null && s.minor > 0n;
            if (counts) sent += 1;
            const at = counts ? `payments.${sent}.` : "-";
            const bad =
              Object.entries(errors).find(([k]) => k.startsWith(at))?.[1] ??
              (tried && r.amount?.trim() && s.minor === null ? t("core.validation.number") : null);
            return (
              <div key={r.key} className="flex flex-col gap-2 rounded-lg border p-3" data-testid={`tender-${n}`}>
                <div className="flex items-center gap-2">
                  <ToggleGroup
                    aria-label={t("core.money.method")}
                    value={[r.method]}
                    onValueChange={(v) => v[0] && patch(r.key, { method: v[0] as PayMethod, account: "" })}
                    className="grid flex-1 grid-cols-4"
                  >
                    {METHODS.map((m) => (
                      <ToggleGroupItem
                        key={m}
                        value={m}
                        className="h-11 px-1 text-small md:h-8"
                        data-testid={`tender-${n}-${m}`}
                      >
                        {t(`core.shop.method.${m}`)}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  {rows.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("core.money.remove_row")}
                      onClick={() => remove(r.key)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                </div>
                <label className="grid gap-1 text-small">
                  <span className="flex justify-between gap-2">
                    {t("core.money.amount")}
                    <span className="text-muted-foreground">{fmt.currency(s.unit)}</span>
                  </span>
                  <NumberInput
                    dir="ltr"
                    inputMode="decimal"
                    className="h-11 text-end text-body font-semibold md:h-10"
                    value={r.amount ?? typedAmount(s.minor ?? 0n, s.unit)}
                    spreadsheet={sheet.fillDown ? "money" : undefined}
                    decimalMark={decimalMark}
                    aria-invalid={bad ? true : undefined}
                    onValueChange={(v) => {
                      patch(r.key, { amount: v });
                      if (mode === "full" && named && r.amount === null) onMode("part");
                    }}
                    data-testid={`tender-${n}-amount`}
                  />
                </label>
                {list.length > 1 ? (
                  <SelectField
                    label={t("core.money.account")}
                    value={s.account?.id ?? ""}
                    onChange={(v) => patch(r.key, { account: v, fx: NO_FX })}
                    options={list.map((a) => ({
                      value: a.id,
                      label: a.balance.unit === baseUnit() ? a.name : `${a.name} (${fmt.currency(a.balance.unit)})`,
                    }))}
                    testId={`tender-${n}-account`}
                  />
                ) : null}
                {s.unit !== baseUnit() && s.unit !== docUnit ? (
                  <FxRateBlock
                    unit={s.unit}
                    date={isoDate(r.date || date)}
                    amount={typedAmount(s.minor ?? 0n, s.unit)}
                    value={r.fx}
                    onChange={(fx) => patch(r.key, { fx })}
                  />
                ) : null}
                {r.method === "cash" ? null : (
                  <TextField
                    label={t(r.method === "cheque" ? "core.money.cheque_no" : "core.money.reference")}
                    value={r.reference}
                    onChange={(v) => patch(r.key, { reference: v })}
                    dir="ltr"
                    history={false}
                    example={t("core.example.reference")}
                    testId={`tender-${n}-reference`}
                  />
                )}
                <TextField
                  label={t("core.shop.paid_on")}
                  type="date"
                  value={r.date || date}
                  onChange={(v) => patch(r.key, { date: v === date ? "" : v })}
                  testId={`tender-${n}-date`}
                />
                {r.method === "cheque" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <TextField
                      label={t("core.money.cheque_due")}
                      type="date"
                      value={r.due}
                      onChange={(v) => patch(r.key, { due: v })}
                      testId={`tender-${n}-due`}
                    />
                    <TextField
                      label={t("core.money.cheque_bank")}
                      value={r.bank}
                      onChange={(v) => patch(r.key, { bank: v })}
                      suggestions={banks}
                      example={t("core.example.bank")}
                    />
                  </div>
                ) : null}
                {bad ? (
                  <p role="alert" className="text-caption text-destructive">
                    {bad}
                  </p>
                ) : null}
              </div>
            );
          })}
      {mode === "none" ? null : (
        <Button type="button" variant="ghost" size="sm" className="self-start" onClick={add} data-testid="tender-add">
          <Plus aria-hidden />
          {t("core.shop.another_way")}
        </Button>
      )}
      {mode !== "full" && open > 0n ? (
        <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
          <div className="flex items-baseline justify-between gap-2 text-small">
            <span>{t(sale ? "core.shop.stays_owed_sale" : "core.shop.stays_owed_purchase")}</span>
            <Amount
              value={money.amount({ unit: docUnit, minor: intStr(String(open)) })}
              unit={fmt.currency(docUnit)}
              className="font-semibold"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
