import { capQuery, decAdd, decCmp, decSub, parseUserDecimal, useCoreClient } from "@sarbast/client-core";
import type { Karat, VoucherLine } from "@sarbast/client-gold";
import { type MessageKey, useFormat } from "@sarbast/i18n";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useBaseUnit } from "./base-unit";
import {
  KARATS,
  positiveError,
  rateOn,
  toGrams,
  toMinor,
  useGoldFormat,
  useGoldQuery,
  useGoldT,
  workingDay,
} from "./lib";
import { MarketRateTick, marketRateField, marketRateToggle } from "./market-rate";
import { FormDialog, LookupField, TextField } from "./ui";
import { PickField } from "./pick-field";
import { defaultBoxId } from "./voucher-box";
import { ExtraField, Pills } from "./voucher-fields";
import { cleanExtra, composeNote, extraShown } from "./voucher-tabs";

/** Tahesab "تسویه" (TADDINSANAD_VAGH_CHEK): the seven ways a document is settled. */
const SETTLE_TABS = ["cash", "discount", "cheque", "gold", "installments", "made", "coin"] as const;
type SettleTab = (typeof SETTLE_TABS)[number];

/** Inputs of the tabs that only record the settlement (no ledger effect of their own yet). */
const RECORD_FIELDS: Record<Exclude<SettleTab, "cash" | "gold">, readonly string[]> = {
  discount: ["x_amount", "purpose"],
  cheque: ["cheque_no", "cheque_amount", "cheque_bank", "cheque_date"] /* posts a real cheque, see apply() */,
  installments: ["count", "x_amount", "cheque_date"],
  made: ["x_weight", "x_karat", "x_amount"],
  coin: ["coin_name", "count", "unit_price"],
};

export function SettleDialog({
  direction,
  weightTotal,
  moneyTotal,
  onAdd,
  onClose,
}: {
  direction: "in" | "out";
  /** grams the document asks to settle */
  weightTotal: string;
  /** base minor units the document asks to settle */
  moneyTotal: string;
  onAdd: (line: VoucherLine, unit: string) => void;
  onClose: () => void;
}) {
  const t = useGoldT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const baseUnit = useBaseUnit();
  const accounts = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const refKarat = (useGoldQuery("gold.settings.get", {}).data?.ref_karat ?? 21) as Karat;
  const [tab, setTab] = useState<SettleTab>("cash");
  const [vals, setVals] = useState<Record<string, string>>({});
  const coreSettings = useQuery(capQuery(useCoreClient(), "core.settings.get", {})).data;
  const company = coreSettings?.company;
  const [accountPick, setAccount] = useState("");
  const account = accountPick || defaultBoxId(accounts.data ?? [], company);
  const [amount, setAmount] = useState("");
  const [fxText, setFxText] = useState("");
  const [weight, setWeight] = useState("");
  const [karat, setKarat] = useState<Karat>(refKarat);
  const [gotWeight, setGotWeight] = useState("0");
  const [gotMoney, setGotMoney] = useState("0");
  const [tried, setTried] = useState(false);

  const boxUnit = accounts.data?.find((a) => a.id === account)?.balance.unit ?? baseUnit;
  const foreignBox = boxUnit !== baseUnit;
  // R3 tick: blank = the day's table rate (checked); unticked = a typed rate frozen on the line
  const marketFx = foreignBox ? (rateOn(coreSettings?.rates ?? [], boxUnit, workingDay()) ?? "") : "";
  const typedFx = foreignBox && fxText.trim() ? parseUserDecimal(fxText) : null;
  const amountMinor = toMinor(amount, boxUnit);
  const grams = toGrams(weight);
  const err = (key: MessageKey | null) => (tried && key ? t(key) : null);
  const amountErr = positiveError(amountMinor, amount);
  const weightErr = positiveError(grams, weight);
  const accountErr = account ? null : ("gold.validation.required" as const);

  const apply = () => {
    setTried(true);
    if (tab === "cash") {
      if (amountErr || accountErr || !amountMinor) return;
      onAdd(
        {
          kind: direction === "in" ? "money_in" : "money_out",
          account_id: account,
          amount_minor: amountMinor as VoucherLine["amount_minor"],
          // a typed rate is frozen on the line; blank follows the company table (and its stale check)
          ...(typedFx ? { rate: typedFx as VoucherLine["rate"], rate_source: "manual" as const } : {}),
          note: "",
          op: "settle_cash",
        },
        boxUnit,
      );
      if (boxUnit === baseUnit) setGotMoney(decAdd(gotMoney, amountMinor));
      setAmount("");
      setFxText("");
    } else if (tab === "gold") {
      if (weightErr || !grams) return;
      onAdd(
        {
          kind: direction === "in" ? "gold_in" : "gold_out",
          weight: grams,
          karat,
          wage_minor: "0" as VoucherLine["wage_minor"],
          note: "",
          op: "settle_gold",
        },
        baseUnit,
      );
      setGotWeight(decAdd(gotWeight, grams));
      setWeight("");
    } else if (tab === "cheque") {
      // a real cheque through the one cheque flow (D19), not a note
      const number = (vals.cheque_no ?? "").trim();
      const minor = toMinor(vals.cheque_amount ?? "", baseUnit);
      if (!number || !minor || positiveError(minor, vals.cheque_amount ?? "")) return;
      const bank = (vals.cheque_bank ?? "").trim();
      onAdd(
        {
          kind: direction === "in" ? "cheque_in" : "cheque_out",
          amount_minor: minor,
          cheque_number: number,
          ...(bank ? { cheque_bank: bank } : {}),
          ...(vals.cheque_date ? { cheque_due_date: vals.cheque_date } : {}),
          note: "",
          op: "settle_cheque",
        },
        baseUnit,
      );
      setGotMoney(decAdd(gotMoney, minor));
      setVals({});
    } else {
      const ids = RECORD_FIELDS[tab];
      const extra = cleanExtra(vals, ids);
      if (!extra) return;
      onAdd(
        {
          kind: "note",
          note: composeNote(
            t(`gold.voucher.settle.tab.${tab}` as MessageKey),
            extra,
            (id) => t(`gold.voucher.f.${id}` as MessageKey),
            extraShown(fmt),
          ),
          op: `settle_${tab}`,
          extra,
        },
        baseUnit,
      );
      setVals({});
    }
    setTried(false);
  };

  const weightLeft = decSub(weightTotal, gotWeight);
  const moneyLeft = decSub(moneyTotal, gotMoney);
  const setVal = (id: string, v: string) => setVals((s) => ({ ...s, [id]: v }));

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.voucher.settle.title")}
      description={t("gold.voucher.settle.description")}
      submitLabel={t("gold.voucher.settle.apply")}
      onSubmit={apply}
      wide
      testId="voucher-settle-dialog"
    >
      <Pills
        role="tab"
        label={t("gold.voucher.tabs_label")}
        prefix="voucher-settle-tab"
        value={tab}
        onPick={(id) => {
          setTab(id as SettleTab);
          setTried(false);
        }}
        items={SETTLE_TABS.map((id) => ({ id, label: t(`gold.voucher.settle.tab.${id}` as MessageKey) }))}
      />
      <div className="grid gap-4 md:grid-cols-2">
        {tab === "cash" ? (
          <>
            <PickField
              example={t("gold.example.account")}
              label={t("gold.voucher.account")}
              value={account}
              onChange={setAccount}
              options={(accounts.data ?? []).map((a) => ({
                value: a.id,
                label: a.balance.unit === baseUnit ? a.name : `${a.name} (${a.balance.unit})`,
              }))}
              error={err(accountErr)}
              testId="voucher-settle-account"
              autoFocus
            />
            <TextField
              label={t("gold.voucher.amount")}
              value={amount}
              onChange={setAmount}
              dir="ltr"
              inputMode="decimal"
              error={err(amountErr)}
              required
              testId="voucher-settle-amount"
              entry="money"
              example={t("gold.example.amount")}
            />
            {foreignBox ? (
              <TextField
                label={t("gold.voucher.rate_fx", { unit: boxUnit })}
                value={marketRateField(fxText, marketFx || null).value}
                onChange={setFxText}
                dir="ltr"
                inputMode="decimal"
                readOnly={marketRateField(fxText, marketFx || null).readOnly}
                extra={
                  marketFx !== "" ? (
                    <MarketRateTick
                      checked={fxText.trim() === ""}
                      onChange={(on) => setFxText(marketRateToggle(on, marketFx))}
                      testId="voucher-settle-fx-market"
                    />
                  ) : undefined
                }
                entry="number"
                example={t("gold.example.rate_fx")}
                testId="voucher-settle-fx"
              />
            ) : null}
          </>
        ) : tab === "gold" ? (
          <>
            <TextField
              label={t("gold.tags.weight")}
              value={weight}
              onChange={setWeight}
              dir="ltr"
              inputMode="decimal"
              error={err(weightErr)}
              required
              testId="voucher-settle-weight"
              entry="weight"
              example={t("gold.example.weight")}
            />
            <LookupField
              example={t("gold.example.ayar")}
              label={t("gold.tags.karat")}
              value={String(karat)}
              onChange={(v) => setKarat(Number(v) as Karat)}
              options={KARATS.map((k) => ({ value: String(k), label: g.karat(k) }))}
              testId="voucher-settle-karat"
            />
          </>
        ) : (
          RECORD_FIELDS[tab].map((id) => (
            <ExtraField key={id} id={id} value={vals[id] ?? ""} onChange={(v) => setVal(id, v)} />
          ))
        )}
      </div>
      <div
        className="grid gap-3 rounded-lg border p-3 text-small tabular-nums md:grid-cols-2"
        data-testid="voucher-settle-totals"
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">{t("gold.voucher.settle.weight_total")}</dt>
          <dd>{g.grams(weightTotal)}</dd>
          <dt className="text-muted-foreground">{t("gold.voucher.settle.weight_received")}</dt>
          <dd>{g.grams(gotWeight)}</dd>
          <dt className="text-muted-foreground">{t("gold.voucher.settle.weight_left")}</dt>
          <dd data-testid="voucher-settle-weight-left">{g.grams(decCmp(weightLeft, "0") < 0 ? "0" : weightLeft)}</dd>
        </dl>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">{t("gold.voucher.settle.money_total")}</dt>
          <dd>{g.minor(moneyTotal)}</dd>
          <dt className="text-muted-foreground">{t("gold.voucher.settle.money_received")}</dt>
          <dd>{g.minor(gotMoney)}</dd>
          <dt className="text-muted-foreground">{t("gold.voucher.settle.money_left")}</dt>
          <dd data-testid="voucher-settle-money-left">{g.minor(decCmp(moneyLeft, "0") < 0 ? "0" : moneyLeft)}</dd>
        </dl>
      </div>
    </FormDialog>
  );
}
