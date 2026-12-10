import { isoDate, type MoneyAccount } from "@sarbast/client-core";
import { type MessageKey, useFormat, useT } from "@sarbast/i18n";
import { Checkbox } from "@sarbast/ui-kit";
import { useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useFieldErrors } from "../lib";
import { amountError, FormDialog, SelectField, TextField, toMinor } from "../ui";

/** Move money between two cash boxes or banks of the same currency. */
export function TransferDialog({ accounts, onClose }: { accounts: readonly MoneyAccount[]; onClose: () => void }) {
  const t = useT();
  const errorText = useErrorText();
  const save = useCoreMutation("core.transfer.save");
  const errors = useFieldErrors(save.error);
  const [from, setFrom] = useState(accounts[0]?.id ?? "");
  const [to, setTo] = useState(accounts[1]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<string>(todayIso());
  const [memo, setMemo] = useState("");
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const unit = accounts.find((a) => a.id === from)?.balance.unit ?? "IQD";
  const options = accounts.map((a) => ({ value: a.id, label: a.name }));

  const submit = () => {
    const bad = amountError(amount, unit);
    setProblem(bad);
    const minor = toMinor(amount, unit);
    if (bad || minor === null) return;
    save.mutate(
      { from_id: from, to_id: to, amount_minor: minor, date: isoDate(date || todayIso()), memo },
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
      <TextField label={t("core.invoice.date")} value={date} onChange={setDate} type="date" error={errors.date} />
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
