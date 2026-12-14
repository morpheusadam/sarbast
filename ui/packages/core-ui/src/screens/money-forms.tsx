import { isoDate, type MoneyAccount } from "@sarbast/client-core";
import { baseUnit, currencyScale, type MessageKey, useFormat, useT } from "@sarbast/i18n";
import { Checkbox } from "@sarbast/ui-kit";
import { useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, workingDate } from "../lib";
import { amountError, FormDialog, SelectField, TextField, toMinor } from "../ui";

/** Move money between two cash boxes or banks; different currencies make it an exchange. */
export function TransferDialog({ accounts, onClose }: { accounts: readonly MoneyAccount[]; onClose: () => void }) {
  const t = useT();
  const errorText = useErrorText();
  const save = useCoreMutation("core.transfer.save");
  const errors = useFieldErrors(save.error);
  const fmt = useFormat();
  const [from, setFrom] = useState(accounts[0]?.id ?? "");
  const [to, setTo] = useState(accounts[1]?.id ?? "");
  const [received, setReceived] = useState("");
  const [receivedProblem, setReceivedProblem] = useState<MessageKey | null>(null);
  const [amount, setAmount] = useState("");
  const [fee, setFee] = useState("");
  const [date, setDate] = useState<string>(workingDate());
  const [memo, setMemo] = useState("");
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const unit = accounts.find((a) => a.id === from)?.balance.unit ?? baseUnit();
  const toUnit = accounts.find((a) => a.id === to)?.balance.unit ?? unit;
  const exchange = unit !== toUnit;
  const options = accounts.map((a) => ({ value: a.id, label: `${a.name} (${fmt.currency(a.balance.unit)})` }));
  // The implied rate, quoted the way people say it: one of the stronger currency in the weaker one.
  const major = (text: string, u: string) => Number(toMinor(text, u) ?? 0) / 10 ** currencyScale(u);
  const gave = major(amount, unit);
  const got = major(received, toUnit);
  const [one, quote, rate] = gave >= got ? [toUnit, unit, gave / got] : [unit, toUnit, got / gave];
  const hint =
    exchange && gave > 0 && got > 0
      ? t("core.money.rate_hint", {
          unit: fmt.currency(one),
          rate: fmt.money({ unit: quote, minor: String(Math.round(rate * 10 ** currencyScale(quote))) }),
        })
      : null;

  const submit = () => {
    const bad = amountError(amount, unit);
    setProblem(bad);
    const minor = toMinor(amount, unit);
    const badReceived = exchange ? amountError(received, toUnit) : null;
    setReceivedProblem(badReceived);
    const arrives = exchange ? toMinor(received, toUnit) : undefined;
    const feeBad = !exchange && fee.trim() ? amountError(fee, unit) : null;
    if (feeBad) {
      setProblem(feeBad);
      return;
    }
    const feeMinor = !exchange && fee.trim() ? toMinor(fee, unit) : null;
    if (bad || minor === null || badReceived || arrives === null) return;
    save.mutate(
      {
        from_id: from,
        to_id: to,
        amount_minor: minor,
        to_amount_minor: arrives,
        fee_minor: feeMinor && BigInt(feeMinor) > 0n ? feeMinor : undefined,
        date: isoDate(date || todayIso()),
        memo,
      },
      { onSuccess: onClose },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("core.money.transfer")}
      submitLabel={t("core.common.save")}
      pending={save.isPending}
      onSubmit={submit}
      testId="transfer-form"
    >
      <SelectField
        label={t("core.money.from")}
        value={from}
        onChange={setFrom}
        options={options}
        error={errors.from_account_id}
        testId="transfer-from"
      />
      <SelectField
        label={t("core.money.to")}
        value={to}
        onChange={setTo}
        options={options}
        error={errors.to_account_id}
        testId="transfer-to"
      />
      <TextField
        label={t("core.money.amount")}
        value={amount}
        onChange={setAmount}
        inputMode="decimal"
        error={problem ? t(problem) : errors.amount_minor}
        required
        autoFocus
        testId="transfer-amount"
      />
      {!exchange && unit === baseUnit() ? (
        <TextField
          label={t("core.transfer.fee")}
          value={fee}
          onChange={setFee}
          inputMode="decimal"
          error={errors.fee_minor}
          testId="transfer-fee"
        />
      ) : null}
      {exchange ? (
        <>
          <TextField
            label={t("core.money.to_amount")}
            value={received}
            onChange={setReceived}
            inputMode="decimal"
            error={receivedProblem ? t(receivedProblem) : errors.to_amount_minor}
            required
            testId="transfer-to-amount"
          />
          {hint ? (
            <p className="text-caption text-muted-foreground" data-testid="transfer-rate">
              {hint}
            </p>
          ) : null}
        </>
      ) : null}
      <TextField
        label={t("core.invoice.date")}
        value={date}
        onChange={setDate}
        type="date"
        warnDate
        error={errors.date}
      />
      <TextField label={t("core.money.memo")} value={memo} onChange={setMemo} />
      {save.error ? (
        <p role="alert" className="text-small text-destructive">
          {errorText(save.error)}
        </p>
      ) : null}
    </FormDialog>
  );
}

/** Add a cash box or bank, or rename or hide an existing one. */
export function CashAccountDialog({ account, onClose }: { account: MoneyAccount | null; onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const save = useCoreMutation("core.money.account_save");
  const errors = useFieldErrors(save.error);
  const currencies = useCoreQuery("core.currency.list", {});
  const [name, setName] = useState(account?.name ?? "");
  const [kind, setKind] = useState<MoneyAccount["kind"]>(account?.kind ?? "cash");
  const [unit, setUnit] = useState("");
  const [number, setNumber] = useState(account?.account_no ?? "");
  const [branch, setBranch] = useState(account?.branch ?? "");
  const [active, setActive] = useState(account?.active !== false);
  const shown = (currencies.data ?? []).filter((c) => c.active);
  const unitValue = unit || (shown.find((c) => c.base)?.id ?? "");

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(account ? "core.money.account_edit" : "core.money.account_new")}
      submitLabel={t("core.common.save")}
      pending={save.isPending}
      onSubmit={() =>
        save.mutate(
          {
            id: account?.id,
            name,
            kind,
            account_no: number,
            branch,
            active,
            unit_id: account ? undefined : unitValue || undefined,
          },
          { onSuccess: onClose },
        )
      }
      testId="cash-account-form"
    >
      <TextField
        label={t("core.money.account_name")}
        value={name}
        onChange={setName}
        error={errors.name}
        required
        autoFocus
        testId="cash-account-name"
      />
      {account ? null : (
        <>
          <SelectField
            label={t("core.money.account_kind")}
            value={kind}
            onChange={(v) => setKind(v === "bank" ? "bank" : "cash")}
            options={(["cash", "bank"] as const).map((k) => ({ value: k, label: t(`core.money.account_kind.${k}`) }))}
            error={errors.kind}
            testId="cash-account-kind"
          />
          <SelectField
            label={t("core.money.currency")}
            value={unitValue}
            onChange={setUnit}
            options={shown.map((c) => ({ value: c.id, label: fmt.currency(c.code) }))}
          />
        </>
      )}
      <TextField label={t("core.money.account_no")} value={number} onChange={setNumber} dir="ltr" />
      <TextField label={t("core.money.branch")} value={branch} onChange={setBranch} />
      {account ? (
        <label className="flex min-h-touch items-center gap-2">
          <Checkbox checked={active} onCheckedChange={(on) => setActive(on === true)} />
          {t("core.account.in_use_label")}
        </label>
      ) : null}
      {save.error ? (
        <p role="alert" className="text-small text-destructive">
          {errors.active ?? errorText(save.error)}
        </p>
      ) : null}
    </FormDialog>
  );
}
