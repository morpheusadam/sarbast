import {
  type ExchangePosition,
  isoDate,
  type Money,
  type MoneyAccount,
  type ShopPaymentDoc,
} from "@sarbast/client-core";
import { baseUnit, currencyScale, minorToDecimal, type MessageKey, useFormat, useT } from "@sarbast/i18n";
import { Button, Checkbox, lastOr, writeLast } from "@sarbast/ui-kit";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney, workingDate } from "../lib";
import { DialogKeys, FormGroup } from "../dialog-keys";
import { baseEquivalent } from "../fx-math";
import { useShop, useExample } from "../shop";
import { CurrencyChip, FxRateBlock, NO_FX, type FxState, useDocCurrencies, useTypedBase } from "../fx";
import { amountError, FormDialog, SelectField, TextField, toMinor } from "../ui";
import { useAskDelete } from "./ask-delete";

/** D23: restate the foreign money held at a chosen date and rate; the document is reversible. */
export function RevalueDialog({
  position,
  onClose,
}: {
  position: ExchangePosition["positions"][number];
  onClose: () => void;
}) {
  const t = useT();
  const money = useMoney();
  const post = useCoreMutation("core.fx.revalue");
  const errors = useFieldErrors(post.error);
  const unit = position.unit;
  const [rate, setRate] = useState(String(Number(position.rate.minor) / 10 ** currencyScale(position.rate.unit)));
  const [date, setDate] = useState<string>(workingDate());
  const ready = Number(rate) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const preview = useCoreQuery("core.fx.revalue_preview", { unit, rate, date: isoDate(date || todayIso()) }, ready);
  const rows = preview.data?.rows ?? [];
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("core.money.revalue_title", { unit })}
      submitLabel={t("core.money.revalue_post")}
      pending={post.isPending}
      onSubmit={() =>
        ready && rows.length > 0 && post.mutate({ unit, rate, date: isoDate(date) }, { onSuccess: onClose })
      }
      testId="revalue-form"
    >
      <TextField
        label={t("core.money.revalue_rate", { unit })}
        value={rate}
        onChange={setRate}
        inputMode="decimal"
        entry="number"
        example={t("core.cua.ex.rate")}
        error={errors.rate}
        required
        autoFocus
        testId="revalue-rate"
      />
      <TextField label={t("core.invoice.date")} value={date} onChange={setDate} type="date" testId="revalue-date" />
      {rows.length ? (
        <table className="w-full text-small" data-testid="revalue-preview">
          <thead>
            <tr className="text-muted-foreground">
              <th className="text-start">{t("core.money.revalue_account")}</th>
              <th className="text-end">{t("core.money.revalue_old")}</th>
              <th className="text-end">{t("core.money.revalue_new")}</th>
              <th className="text-end">{t("core.money.revalue_diff")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.account_id}-${r.party_id ?? ""}`}>
                <td>{`${r.account} (${money.full(r.held)})`}</td>
                <td className="text-end">{money.full(r.old_value)}</td>
                <td className="text-end">{money.full(r.new_value)}</td>
                <td className="text-end">{money.full(r.difference)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td colSpan={3}>{t("core.money.revalue_total")}</td>
              <td className="text-end" data-testid="revalue-total">
                {money.full(preview.data!.total)}
              </td>
            </tr>
          </tfoot>
        </table>
      ) : (
        <p className="text-small text-muted-foreground" data-testid="revalue-empty">
          {t("core.money.revalue_none")}
        </p>
      )}
    </FormDialog>
  );
}

/** Move money between two cash boxes or banks; different currencies make it an exchange. */
export function TransferDialog({
  accounts,
  replaces,
  onClose,
}: {
  accounts: readonly MoneyAccount[];
  /** The saved transfer being corrected; it is reversed only when this one is saved. */
  replaces?: ShopPaymentDoc;
  onClose: () => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  const save = useCoreMutation("core.transfer.save");
  const errors = useFieldErrors(save.error);
  const fmt = useFormat();
  const ids = accounts.map((a) => a.id);
  const typed = (m?: Money) => (m ? minorToDecimal(m.minor, m.unit) : "");
  const [fromPick, setFrom] = useState(replaces?.account_id);
  const [toPick, setTo] = useState(replaces?.to_account_id);
  // worked out on every render: the form can open before the accounts have arrived
  const from = fromPick ?? lastOr("transfer.from", ids, accounts[0]?.id ?? "");
  const to = toPick ?? lastOr("transfer.to", ids, accounts[1]?.id ?? "");
  const [received, setReceived] = useState(typed(replaces?.received));
  const [receivedProblem, setReceivedProblem] = useState<MessageKey | null>(null);
  const [amount, setAmount] = useState(typed(replaces?.amount));
  const [fee, setFee] = useState(replaces?.fee_minor ? minorToDecimal(replaces.fee_minor, replaces.amount.unit) : "");
  const [date, setDate] = useState<string>(replaces?.date ?? workingDate());
  const [memo, setMemo] = useState(replaces?.memo ?? "");
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [fx, setFx] = useState<FxState>(NO_FX);
  // a correction keeps both saved amounts until the user touches them
  const { typedBase, mayFill, changeFx } = useTypedBase(fx, setFx, replaces ? ["amount", "received"] : []);
  const docCurrencies = useDocCurrencies([...accounts]);
  const unit = accounts.find((a) => a.id === from)?.balance.unit ?? baseUnit();
  const toUnit = accounts.find((a) => a.id === to)?.balance.unit ?? unit;
  const exchange = unit !== toUnit;
  // the rate tick works when one side is the base currency; the other side is the foreign one
  const base = baseUnit();
  const foreignUnit = unit !== base ? unit : toUnit;
  const tickable = exchange && (unit === base || toUnit === base);
  const foreignIsFrom = unit !== base;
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
        ...(replaces?.fee_account_id ? { fee_account_id: replaces.fee_account_id } : {}),
        date: isoDate(date || todayIso()),
        memo,
        ...(replaces ? { replaces: replaces.id } : {}),
      },
      {
        onSuccess: () => {
          writeLast("transfer.from", from);
          writeLast("transfer.to", to);
          onClose();
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={replaces ? t("core.money.correct_title", { number: replaces.number }) : t("core.money.transfer")}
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
        searchable
        error={errors.from_account_id}
        testId="transfer-from"
      />
      <SelectField
        label={t("core.money.to")}
        value={to}
        onChange={setTo}
        options={options}
        searchable
        error={errors.to_account_id}
        testId="transfer-to"
      />
      <div className="flex items-end gap-2">
        <TextField
          className="min-w-0 flex-1"
          label={`${t("core.money.amount")} (${unit})`}
          value={amount}
          onChange={(v) => {
            typedBase(v, "amount");
            setAmount(v);
          }}
          inputMode="decimal"
          entry="money"
          example={t("core.cua.ex.amount")}
          error={problem ? t(problem) : errors.amount_minor}
          required
          autoFocus
          testId="transfer-amount"
        />
        <CurrencyChip
          units={docCurrencies}
          value={unit}
          label={t("core.fx.currency")}
          onChange={(u) => {
            const same =
              accounts.find((a) => a.balance.unit === u && a.id !== to) ?? accounts.find((a) => a.balance.unit === u);
            if (same) setFrom(same.id);
            changeFx(NO_FX);
          }}
        />
      </div>
      {!exchange && unit === baseUnit() ? (
        <TextField
          label={t("core.transfer.fee")}
          value={fee}
          onChange={setFee}
          inputMode="decimal"
          entry="money"
          example={t("core.cua.ex.amount")}
          error={errors.fee_minor}
          testId="transfer-fee"
        />
      ) : null}
      {exchange ? (
        <>
          <TextField
            label={t("core.money.to_amount")}
            value={received}
            onChange={(v) => {
              typedBase(v, "received");
              setReceived(v);
            }}
            inputMode="decimal"
            entry="money"
            example={t("core.cua.ex.amount")}
            error={receivedProblem ? t(receivedProblem) : errors.to_amount_minor}
            required
            testId="transfer-to-amount"
          />
          {tickable ? (
            <FxRateBlock
              unit={foreignUnit}
              date={isoDate(date || todayIso())}
              amount={foreignIsFrom ? amount : received}
              value={fx}
              onChange={changeFx}
              defaultLive={replaces ? false : undefined}
              onBase={(minor) => {
                if (minor === null || !mayFill(foreignIsFrom ? "received" : "amount")) return;
                const text = minorToDecimal(minor.toString(), base);
                if (foreignIsFrom) setReceived(text);
                else setAmount(text);
              }}
            />
          ) : null}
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
      <TextField label={t("core.money.memo")} value={memo} onChange={setMemo} example={t("core.example.memo")} />
      {save.error ? (
        <p role="alert" className="text-small text-destructive">
          {errorText(save.error)}
        </p>
      ) : null}
    </FormDialog>
  );
}

/** Tahesab THESAB_BANK / THESAB_BANK_EDIT / TSANDOGH_FORM: add or edit a bank account or a cash box. */
export function CashAccountDialog({ account, onClose }: { account: MoneyAccount | null; onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const save = useCoreMutation("core.money.account_save");
  const post = useCoreMutation("core.opening.post");
  const remove = useCoreMutation("core.money.account_delete");
  const [askDelete, askDialog] = useAskDelete();
  const errors = useFieldErrors(save.error);
  const currencies = useCoreQuery("core.currency.list", {});
  const banks = useCoreQuery("core.bank.list", {});
  const [name, setName] = useState(account?.name ?? "");
  const [kind, setKind] = useState<MoneyAccount["kind"]>(account?.kind ?? "cash");
  const [unit, setUnit] = useState("");
  const [number, setNumber] = useState(account?.account_no ?? "");
  const [branch, setBranch] = useState(account?.branch ?? "");
  const [bank, setBank] = useState(account?.bank ?? "");
  const [openDate, setOpenDate] = useState(account?.open_date ?? "");
  const [opening, setOpening] = useState("");
  const [openingProblem, setOpeningProblem] = useState<MessageKey | null>(null);
  const [hide, setHide] = useState(account?.hide_in_vouchers === true);
  const [active, setActive] = useState(account?.active !== false);
  const [managing, setManaging] = useState(false);
  const shop = useShop();
  const [description, setDescription] = useState(account?.description ?? "");
  const [openingFx, setOpeningFx] = useState<FxState>(NO_FX);
  // a new account saved once stays saved when its opening balance fails and Save is pressed again
  const [created, setCreated] = useState<string | null>(null);
  const shown = (currencies.data ?? []).filter((c) => c.active);
  const unitValue = unit || (shown.find((c) => c.base)?.id ?? "");
  const code = shown.find((c) => c.id === unitValue)?.code ?? baseUnit();
  const isBank = kind === "bank";
  const foreign = code !== baseUnit();
  const bankNames = [
    ...new Set([...(banks.data ?? []).filter((b) => b.active).map((b) => b.name), ...(bank ? [bank] : [])]),
  ];
  const titleKey = shop
    ? account
      ? "core.money.account_edit"
      : "core.money.account_new"
    : account
      ? isBank
        ? "gold.pmoney.acct.edit_title"
        : "core.money.account_edit"
      : isBank
        ? "gold.pmoney.acct.title"
        : "gold.pmoney.cash.title";

  // the shop opens cash boxes and foreign accounts with a balance too
  const openable = !account && (shop || (isBank && !foreign));

  const submit = () => {
    const wanted = openable && !!opening.trim();
    const bad = wanted
      ? (amountError(opening, code, true) ?? (foreign && !openingFx.rate ? "core.error.money.rate_missing" : null))
      : null;
    setOpeningProblem(bad);
    if (bad) return;
    const minor = wanted ? toMinor(opening, code) : null;
    const worth = minor && foreign ? baseEquivalent(BigInt(minor), code, openingFx.rate, baseUnit()) : null;
    save.mutate(
      {
        id: account?.id ?? created ?? undefined,
        name,
        kind,
        account_no: number,
        branch,
        active,
        unit_id: account || created ? undefined : unitValue || undefined,
        ...(shop ? { description: description.trim() } : {}),
        ...(isBank ? { bank, open_date: openDate ? isoDate(openDate) : "", hide_in_vouchers: hide } : {}),
      },
      {
        onSuccess: (done) => {
          if (minor === null || BigInt(minor) === 0n) return onClose();
          setCreated(done.id);
          // the opening balance is a real ledger entry (opening document), never a number written onto the account
          post.mutate(
            {
              date: isoDate(openDate || todayIso()),
              memo: t("gold.pmoney.acct.opening_memo", { name }),
              kind: "opening",
              lines: [
                {
                  account_id: done.id,
                  amount_minor: minor,
                  ...(worth === null ? {} : { base_minor: String(worth) as typeof minor }),
                },
              ],
            },
            { onSuccess: onClose },
          );
        },
      },
    );
  };

  return (
    <>
      <FormDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={t(titleKey)}
        submitLabel={t(
          shop
            ? "core.common.save"
            : account
              ? "gold.pmoney.apply_changes"
              : isBank
                ? "gold.pmoney.save_f6"
                : "gold.pmoney.save_f6_set",
        )}
        cancelLabel={t(shop ? "core.common.cancel" : "gold.pmoney.exit_esc")}
        pending={save.isPending || post.isPending}
        onSubmit={submit}
        testId="cash-account-form"
      >
        <DialogKeys keys={{ F6: submit }}>
          <FormGroup
            title={t(
              shop
                ? "core.shop.account.details"
                : account
                  ? "gold.pmoney.acct.edit_group"
                  : isBank
                    ? "gold.pmoney.acct.new_group"
                    : "gold.pmoney.cash.add_group",
            )}
          >
            <TextField
              example={t(isBank ? "core.example.acct_name" : "core.example.cash_box")}
              label={t(isBank ? "gold.pmoney.acct.display_name" : "gold.pmoney.cash.name")}
              value={name}
              onChange={setName}
              error={errors.name}
              required
              autoFocus
              testId="cash-account-name"
            />
            {account ? null : (
              <SelectField
                label={t("core.money.account_kind")}
                value={kind}
                onChange={(v) => setKind(v === "bank" ? "bank" : "cash")}
                options={(["cash", "bank"] as const).map((k) => ({
                  value: k,
                  label: t(`core.money.account_kind.${k}`),
                }))}
                error={errors.kind}
                testId="cash-account-kind"
              />
            )}
            {isBank ? (
              <>
                <TextField
                  label={t("core.money.account_no")}
                  value={number}
                  onChange={setNumber}
                  example={t("core.cua.ex.account_no")}
                  dir="ltr"
                />
                <TextField
                  label={t("gold.pmoney.acct.open_date")}
                  value={openDate}
                  onChange={setOpenDate}
                  type="date"
                  error={errors.open_date}
                  testId="cash-account-open-date"
                />
                <div className="flex items-end gap-2">
                  <SelectField
                    label={t("gold.pmoney.acct.bank_name")}
                    value={bank}
                    onChange={setBank}
                    options={bankNames.map((n) => ({ value: n, label: n }))}
                    searchable
                    placeholder="—"
                    testId="cash-account-bank"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setManaging(true)}
                    data-testid="cash-account-add-bank"
                  >
                    {t("gold.pmoney.acct.add_bank")}
                  </Button>
                </div>
                <TextField
                  label={t("core.money.branch")}
                  value={branch}
                  onChange={setBranch}
                  example={t("core.cua.ex.branch")}
                />
              </>
            ) : null}
            {account ? null : (
              <SelectField
                label={t("core.money.currency")}
                value={unitValue}
                onChange={setUnit}
                options={shown.map((c) => ({ value: c.id, label: fmt.currency(c.code) }))}
              />
            )}
            {shop ? (
              <TextField
                label={t("core.money.account_description")}
                value={description}
                onChange={setDescription}
                example={t("core.money.account_description_example")}
                testId="cash-account-description"
              />
            ) : null}
            {openable ? (
              <>
                <TextField
                  label={t(shop ? "core.shop.opening.amount" : "gold.pmoney.acct.opening")}
                  value={opening}
                  onChange={setOpening}
                  inputMode="decimal"
                  entry="money"
                  example={t("core.cua.ex.amount")}
                  error={openingProblem ? t(openingProblem) : undefined}
                  testId="cash-account-opening"
                />
                {foreign && opening.trim() ? (
                  <FxRateBlock
                    unit={code}
                    date={isoDate(openDate || todayIso())}
                    amount={opening}
                    value={openingFx}
                    onChange={setOpeningFx}
                  />
                ) : null}
              </>
            ) : !account && isBank && foreign ? (
              <p className="text-caption text-muted-foreground">{t("gold.pmoney.acct.opening_foreign")}</p>
            ) : null}
          </FormGroup>
          {account || isBank ? (
            <FormGroup title={t(shop ? "core.shop.account.more" : "gold.pmoney.report_mgmt")}>
              {isBank ? (
                <label className="flex min-h-touch items-center gap-2">
                  <Checkbox
                    checked={hide}
                    onCheckedChange={(on) => setHide(on === true)}
                    data-testid="cash-account-hide"
                  />
                  {t("gold.pmoney.acct.hide_in_vouchers")}
                </label>
              ) : null}
              {account ? (
                <label className="flex min-h-touch items-center gap-2">
                  <Checkbox checked={active} onCheckedChange={(on) => setActive(on === true)} />
                  {t("core.account.in_use_label")}
                </label>
              ) : null}
            </FormGroup>
          ) : null}
          {account && shop ? (
            <Button
              type="button"
              variant="ghost"
              className="self-start text-destructive"
              disabled={remove.isPending}
              data-testid="cash-account-delete"
              onClick={() => askDelete(account.name, () => remove.mutate({ id: account.id }, { onSuccess: onClose }))}
            >
              <Trash2 aria-hidden />
              {t("core.money.account_delete")}
            </Button>
          ) : null}
          {save.error || post.error || remove.error ? (
            <p role="alert" className="text-small text-destructive">
              {errors.active ?? errorText(save.error ?? post.error ?? remove.error)}
            </p>
          ) : null}
        </DialogKeys>
      </FormDialog>
      {askDialog}
      {managing ? <BanksDialog onClose={() => setManaging(false)} onPick={setBank} /> : null}
    </>
  );
}

/** Tahesab TBANKHA: the list of banks (name, address, three phones). Banks are hidden, never deleted. */
export function BanksDialog({ onClose, onPick }: { onClose: () => void; onPick?: (name: string) => void }) {
  const example = useExample();
  const t = useT();
  const shop = useShop();
  const errorText = useErrorText();
  const banks = useCoreQuery("core.bank.list", { all: true });
  const save = useCoreMutation("core.bank.save");
  const errors = useFieldErrors(save.error);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [phone1, setPhone1] = useState("");
  const [phone2, setPhone2] = useState("");
  const [phone3, setPhone3] = useState("");
  const [selected, setSelected] = useState("");
  const rows = banks.data ?? [];
  const current = rows.find((b) => b.id === selected);

  const add = () =>
    save.mutate(
      { name: name.trim(), address, phone1, phone2, phone3, active: true },
      {
        onSuccess: () => {
          onPick?.(name.trim());
          setName("");
          setAddress("");
          setPhone1("");
          setPhone2("");
          setPhone3("");
        },
      },
    );
  const toggle = () => {
    if (!current) return;
    save.mutate({ id: current.id, name: current.name, active: !current.active });
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(shop ? "core.money.banks" : "gold.pmoney.bank.title")}
      submitLabel={t("gold.pmoney.save_f6")}
      cancelLabel={t("gold.pmoney.exit_esc")}
      pending={save.isPending}
      onSubmit={add}
      testId="banks-form"
      wide
    >
      <DialogKeys keys={{ F6: add, F2: toggle }}>
        <FormGroup title={t("gold.pmoney.bank.add_group")}>
          <TextField
            label={t("gold.pmoney.bank.name")}
            value={name}
            onChange={setName}
            error={errors.name}
            example={t("core.cua.ex.bank")}
            required
            autoFocus
            testId="bank-name"
          />
          <TextField
            label={t("gold.pmoney.bank.address")}
            value={address}
            onChange={setAddress}
            example={example("address")}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <TextField
              label={t("gold.pmoney.bank.phone1")}
              value={phone1}
              onChange={setPhone1}
              type="tel"
              dir="ltr"
              example={t("core.example.phone")}
            />
            <TextField
              label={t("gold.pmoney.bank.phone2")}
              value={phone2}
              onChange={setPhone2}
              type="tel"
              dir="ltr"
              example={t("core.example.phone")}
            />
            <TextField
              label={t("gold.pmoney.bank.phone3")}
              value={phone3}
              onChange={setPhone3}
              type="tel"
              dir="ltr"
              example={t("core.example.phone")}
            />
          </div>
        </FormGroup>
        <FormGroup title={t("gold.pmoney.bank.list")} testId="banks-list">
          <ul className="flex max-h-56 flex-col overflow-y-auto">
            {rows.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  aria-pressed={b.id === selected}
                  onClick={() => setSelected(b.id)}
                  className="flex min-h-11 w-full items-center gap-3 border-b px-2 py-1 text-start aria-pressed:bg-muted"
                >
                  <span
                    className={
                      b.active
                        ? "min-w-0 flex-1 truncate font-medium"
                        : "min-w-0 flex-1 truncate text-muted-foreground line-through"
                    }
                  >
                    {b.name}
                  </span>
                  <bdi dir="ltr" className="text-small text-muted-foreground">
                    {b.phone1}
                  </bdi>
                </button>
              </li>
            ))}
          </ul>
        </FormGroup>
        <FormGroup title={t("gold.pmoney.report_mgmt")}>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={!current}
            onClick={toggle}
            data-testid="bank-hide"
          >
            {t(current && !current.active ? "gold.pmoney.bank.restore" : "gold.pmoney.bank.hide_f2")}
          </Button>
        </FormGroup>
        {save.error ? (
          <p role="alert" className="text-small text-destructive">
            {errors.name ?? errorText(save.error)}
          </p>
        ) : null}
      </DialogKeys>
    </FormDialog>
  );
}
