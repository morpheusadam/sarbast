import { devicePref, serialQuery } from "@sotun/kit";
import { useBaseUnit } from "./base-unit";
import {
  isOverLimit,
  parseUserDecimal,
  capQuery,
  decAbs,
  decAdd,
  decCmp,
  decIsZero,
  decDiv,
  decMul,
  decSub,
  useCoreClient,
  vatOf,
  decSum,
} from "@sarbast/client-core";
import type { Karat, Metal, Voucher, VoucherKind, VoucherLine } from "@sarbast/client-gold";
import { useFormat } from "@sarbast/i18n";
import {
  Button,
  type DataColumn,
  DataTable,
  matchKey,
  QueryState,
  StatCard,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Ban, Coins, ListPlus, Pencil, Plus, Save, Scale, Trash2 } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import {
  DEFAULT_FINENESS,
  finenessError,
  KARATS,
  workingDay,
  positiveError,
  rateOn,
  toFineness,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
  useGoldT,
} from "./lib";
import { MetalField } from "./metal-fields";
import { LabFlow } from "./lab-flow";
import { FormDialog, Screen, SelectField, TextField, walkForm } from "./ui";
import { useVatRate, VatToggle } from "./vat";
import { QuickParty } from "./quick-party";
import { VoucherBatch } from "./voucher-batch";
import { voucherSide } from "./voucher-side";
import { karatStockHint } from "./voucher-stock";

const KINDS: readonly VoucherKind[] = [
  "gold_in",
  "gold_out",
  "money_in",
  "money_out",
  "buy",
  "sell",
  "claim",
  "debt",
  "claim_money",
  "debt_money",
  "weight_gain",
  "weight_loss",
  "to_weight",
  "note",
];
const WEIGHED: readonly VoucherKind[] = [
  "gold_in",
  "gold_out",
  "buy",
  "sell",
  "claim",
  "debt",
  "weight_gain",
  "weight_loss",
  "to_weight",
];

const isWeighed = (k: VoucherKind) => WEIGHED.includes(k);
const hasRate = (k: VoucherKind) => isTrade(k) || k === "to_weight";
const hasAmount = (k: VoucherKind) => isMoney(k) || k === "claim_money" || k === "debt_money";
const isMoney = (k: VoucherKind) => k === "money_in" || k === "money_out";
const isTrade = (k: VoucherKind) => k === "buy" || k === "sell";
const takesThird = (k: VoucherKind) => isMoney(k) || k === "gold_in" || k === "gold_out";

const OTHER_METALS = ["silver", "platinum"] as const;

type Entry = VoucherLine & { key: number; unit?: string };

type LineDefaults = {
  kind: VoucherKind;
  byKind: Partial<Record<VoucherKind, { karat: Karat; metal: Metal; account: string }>>;
};
const defaultsPref = devicePref<LineDefaults>("sarbast.voucher-defaults");

function withoutKey(entry: Entry): VoucherLine {
  const line: VoucherLine & { key?: number; unit?: string } = { ...entry };
  delete line.key;
  delete line.unit;
  return line;
}

/** Typing row of the voucher: Enter walks the fields, the last one adds the line. */
function LineEditor({
  party,
  onAdd,
  onSave,
}: {
  party: string;
  onAdd: (line: VoucherLine, unit: string) => void;
  onSave: () => void;
}) {
  const t = useGoldT();
  const g = useGoldFormat();
  const parties = usePartyOptions();
  const accounts = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const baseUnit = useBaseUnit();
  const currencies = useQuery(capQuery(useCoreClient(), "core.currency.list", {}));
  const rates = useGoldQuery("gold.rate.today", {}).data?.karats;
  const dashboard = useGoldQuery("gold.dashboard", {}).data;
  const karatStock = dashboard?.stock_by_karat;
  const looseGold = dashboard?.bulk_21;
  const [defaults] = useState(() => defaultsPref.read({ kind: "gold_in", byKind: {} }));
  const first = defaults.byKind[defaults.kind];
  const [kind, setKind] = useState<VoucherKind>(defaults.kind);
  const [weight, setWeightText] = useState("");
  const [fromScale, setFromScale] = useState(false);
  const setWeight = (w: string) => {
    setWeightText(w);
    setFromScale(false);
  };
  // Row 77: the karat a voucher starts on follows the reference karat from settings (750 in a shop that works in 750).
  const refKarat = (useGoldQuery("gold.settings.get", {}).data?.ref_karat ?? 21) as Karat;
  const [karatPick, setKarat] = useState<Karat | null>(first?.karat ?? null);
  const karat: Karat = karatPick ?? refKarat;
  const [metal, setMetal] = useState<Metal>(first?.metal ?? "gold");
  const [fineness, setFineness] = useState(first && first.metal !== "gold" ? DEFAULT_FINENESS[first.metal] : "");
  const [tare, setTare] = useState("");
  const [discount, setDiscount] = useState("");
  const [assayRef, setAssayRef] = useState("");
  const [itemCode, setItemCode] = useState("");
  const madeItems = (useGoldQuery("gold.item.list", {}).data?.items ?? []).filter((x) => x.active);
  const [wage, setWage] = useState("");
  const [wageMode, setWageMode] = useState<"money" | "percent" | "grams">("money");
  const [rate, setRate] = useState("");
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState(first?.account ?? "");
  const [third, setThird] = useState("");
  const [thirdUnit, setThirdUnit] = useState("");
  const [baseText, setBaseText] = useState("");
  const [rateUnit, setRateUnit] = useState("");
  const [rateFx, setRateFx] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  // a party that deals in one metal opens its lines on it (TP-270)
  const preferred = parties.find((p) => p.value === party)?.metal;
  const [opened, setOpened] = useState("");
  const wanted = preferred ? `${party}:${preferred}` : "";
  if (wanted !== opened) {
    setOpened(wanted);
    if (preferred) {
      setMetal(preferred);
      setFineness(preferred === "gold" ? "" : DEFAULT_FINENESS[preferred]);
    }
  }
  const form = useRef<HTMLFormElement>(null);
  const toast = useToast();

  // the day's rate table is for gold only
  const today = metal === "gold" ? rates?.find((r) => r.karat === karat) : undefined;
  const todayRate = today ? (kind === "sell" || kind === "to_weight" ? today.sell.minor : today.buy.minor) : "";
  const grams = toGrams(weight);
  const fine = toFineness(fineness);
  // gold can be told by an assayed fineness instead of its karat
  const assayed = metal !== "gold" || fineness.trim() !== "";
  // Tahesab alert: an assayed fineness far from the karat's nominal one
  const purityOff =
    metal === "gold" &&
    fineness.trim() !== "" &&
    fine !== null &&
    decCmp(fine, "0") > 0 &&
    Math.abs(Number(fine) - (karat * 1000) / 24) > 15;
  const tareGrams = tare.trim() ? toGrams(tare) : null;
  const metalWeight = grams && tare.trim() ? (tareGrams ? decSub(grams, tareGrams) : null) : grams;
  const offGrams = discount.trim() ? toGrams(discount) : null;
  // a colleague's wage is often told in grams or as a share of the weight; it is booked in money at the day's rate
  const wageGramRate = today ? (kind === "gold_out" ? today.sell.minor : today.buy.minor) : "";
  const wageValue = wage.trim() ? parseUserDecimal(wage) : null;
  const wageGrams =
    wageMode === "grams"
      ? wageValue
      : wageMode === "percent" && wageValue && metalWeight
        ? decDiv(decMul(metalWeight, wageValue, 6), "100", 3)
        : null;
  const wageMinor = !wage.trim()
    ? "0"
    : wageMode === "money"
      ? toMinor(wage)
      : wageGrams && wageGramRate
        ? decMul(wageGrams, wageGramRate, 0)
        : null;
  // a price told in another currency: price x exchange rate = the base price per gram
  const settings = useQuery(capQuery(useCoreClient(), "core.settings.get", {}));
  const foreignRate = hasRate(kind) && rateUnit !== "" && rateUnit !== baseUnit;
  const fxText = rateFx.trim() ? parseUserDecimal(rateFx) : rateOn(settings.data?.rates ?? [], rateUnit, workingDay());
  const ratePrice = rate.trim() ? parseUserDecimal(rate) : null;
  const rateMinor = foreignRate
    ? ratePrice && fxText
      ? toMinor(decMul(ratePrice, fxText, 6))
      : null
    : rate.trim()
      ? toMinor(rate)
      : todayRate;
  // a money line takes the amount in its box's own currency
  const unitChoices = Array.from(new Set([
      baseUnit,
      ...(currencies.data ?? []).filter((c) => c.active).map((c) => c.code),
      ...(accounts.data ?? []).map((a) => a.balance.unit),
    ]));
  const hawale = isMoney(kind) && Boolean(third);
  const boxUnit =
    (isMoney(kind) && !third && accounts.data?.find((a) => a.id === account)?.balance.unit) ||
    (hawale && thirdUnit) ||
    baseUnit;
  const foreignHawale = hawale && boxUnit !== baseUnit;
  const baseMinor = foreignHawale && baseText.trim() ? toMinor(baseText) : null;
  const amountMinor = toMinor(amount, boxUnit);

  const errors = {
    weight: isWeighed(kind) ? positiveError(grams, weight) : null,
    fineness: isWeighed(kind) && assayed ? finenessError(fine, fineness) : null,
    tare:
      isWeighed(kind) && tare.trim() && (!tareGrams || !metalWeight || decCmp(metalWeight, "0") <= 0)
        ? ("gold.error.voucher.tare" as const)
        : null,
    discount:
      isTrade(kind) && discount.trim() && (!offGrams || !metalWeight || decCmp(offGrams, metalWeight) >= 0)
        ? ("gold.error.voucher.discount_weight" as const)
        : null,
    wage: (kind === "gold_in" || kind === "gold_out") && wage.trim() ? positiveError(wageMinor, wage, true) : null,
    rate: hasRate(kind)
      ? foreignRate
        ? (positiveError(ratePrice, rate) ?? (fxText ? positiveError(rateMinor, rate) : ("gold.validation.required" as const)))
        : positiveError(rateMinor, rate || todayRate)
      : null,
    amount: hasAmount(kind) ? positiveError(amountMinor, amount) : null,
    account: isMoney(kind) && !third && !account ? ("gold.validation.required" as const) : null,
    base: foreignHawale && baseText.trim() ? positiveError(baseMinor, baseText) : null,
    third: takesThird(kind) && third && third === party ? ("gold.error.voucher.third_same" as const) : null,
    note: kind === "note" && !note.trim() ? ("gold.validation.required" as const) : null,
  };
  const shown = (key: keyof typeof errors) => {
    const k = errors[key];
    return tried && k ? t(k) : null;
  };

  const applyDefaults = (next: VoucherKind) => {
    const d = defaultsPref.read({ kind: "gold_in", byKind: {} }).byKind[next];
    if (!d) return;
    setKarat(d.karat);
    setMetal(d.metal);
    setFineness(d.metal === "gold" ? "" : DEFAULT_FINENESS[d.metal]);
    setAccount(d.account);
  };
  /** The kind on screen, with its karat, metal and account, opens the next voucher. */
  const keepDefault = () => {
    const { byKind } = defaultsPref.read({ kind: "gold_in", byKind: {} });
    defaultsPref.write({ kind, byKind: { ...byKind, [kind]: { karat, metal, account } } });
    toast.add({ title: t("gold.voucher.default_kept"), type: "success" });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    const line: VoucherLine = { kind, note: note.trim() };
    if (isWeighed(kind)) {
      line.weight = grams ?? undefined;
      if (fromScale) line.from_scale = true;
      if (metal !== "gold") line.metal = metal;
      if (assayed) line.fineness = fine ?? undefined;
      else line.karat = karat;
      if (tareGrams) line.tare = tareGrams;
      if (assayRef.trim()) line.assay_ref = assayRef.trim();
      if (itemCode) line.item_code = itemCode;
      if (isTrade(kind) && offGrams) line.discount_weight = offGrams;
    }
    if (kind === "gold_in" || kind === "gold_out") line.wage_minor = wageMinor as VoucherLine["wage_minor"];
    if (hasRate(kind)) line.rate_minor = rateMinor as VoucherLine["rate_minor"];
    if (hasAmount(kind)) line.amount_minor = amountMinor as VoucherLine["amount_minor"];
    if (isMoney(kind) && !third) line.account_id = account;
    if (takesThird(kind) && third) line.third_party_id = third;
    if (hawale && foreignHawale) {
      line.unit = boxUnit;
      if (baseMinor) line.base_minor = baseMinor as VoucherLine["base_minor"];
    }
    onAdd(line, boxUnit);
    setItemCode("");
    setWeight("");
    setTare("");
    setDiscount("");
    setAssayRef("");
    if (metal === "gold") setFineness("");
    setWage("");
    setWageMode("money");
    setRate("");
    setRateUnit("");
    setRateFx("");
    setAmount("");
    setThird("");
    setThirdUnit("");
    setBaseText("");
    setNote("");
    setTried(false);
    form.current?.querySelector<HTMLElement>("select")?.focus();
  };

  const keys = (e: KeyboardEvent) => {
    if (matchKey(e.nativeEvent, "save")) {
      e.preventDefault();
      onSave();
      return;
    }
    walkForm(e);
  };

  return (
    <form ref={form} onSubmit={submit} onKeyDown={keys} noValidate className="grid gap-4 md:grid-cols-3">
      <SelectField
        label={t("gold.voucher.kind")}
        value={kind}
        onChange={(v) => {
          setKind(v as VoucherKind);
          applyDefaults(v as VoucherKind);
          setTried(false);
        }}
        options={KINDS.map((k) => ({ value: k, label: t(`gold.voucher.kind.${k}`) }))}
        testId="voucher-kind"
      />
      {isWeighed(kind) ? (
        <>
          <MetalField
            value={metal}
            onChange={(m) => {
              setMetal(m);
              setFineness(m === "gold" ? "" : DEFAULT_FINENESS[m]);
              setRate("");
            }}
            testId="voucher-metal"
          />
          <TextField
            label={t("gold.tags.weight")}
            weigh
            value={weight}
            onChange={setWeight}
            onScale={(w) => {
              setWeightText(w);
              setFromScale(true);
            }}
            dir="ltr"
            inputMode="decimal"
            error={shown("weight")}
            required
            testId="voucher-weight"
          />
          {metal === "gold" ? (
            <SelectField
              label={t("gold.tags.karat")}
              value={String(karat)}
              onChange={(v) => setKarat(Number(v) as Karat)}
              options={KARATS.map((k) => ({ value: String(k), label: g.karat(k) }))}
              testId="voucher-karat"
            />
          ) : null}
          {metal === "gold" && karatStock ? (
            <div className="text-muted-foreground text-sm tabular-nums" data-testid="voucher-karat-stock">
              {(() => {
                const hint = karatStockHint(karatStock, karat, looseGold);
                return (
                  <>
                    <p>
                      {hint.tagged
                        ? t("gold.voucher.karat_stock", {
                            karat: g.karat(karat),
                            grams: g.grams(hint.tagged.weight),
                            pieces: hint.tagged.pieces,
                          })
                        : t("gold.voucher.karat_stock_none", { karat: g.karat(karat) })}
                    </p>
                    {hint.loose ? (
                      <p data-testid="voucher-loose-stock">
                        {t("gold.voucher.karat_stock_loose", { grams: g.grams(hint.loose), karat: g.karat(refKarat) })}
                      </p>
                    ) : null}
                  </>
                );
              })()}
            </div>
          ) : null}
          <TextField
            label={t(metal === "gold" ? "gold.voucher.assay_fineness" : "gold.metal.fineness")}
            value={fineness}
            onChange={setFineness}
            dir="ltr"
            inputMode="decimal"
            error={shown("fineness")}
            hint={purityOff ? t("gold.alert.purity_off") : undefined}
            required={metal !== "gold"}
            testId="voucher-fineness"
          />
          <TextField
            label={t("gold.voucher.tare")}
            value={tare}
            onChange={setTare}
            dir="ltr"
            inputMode="decimal"
            error={shown("tare")}
            hint={isWeighed(kind) && grams && !tare.trim() ? t("gold.alert.tare_prompt") : undefined}
            testId="voucher-tare"
          />
          <TextField
            label={t("gold.voucher.assay_ref")}
            value={assayRef}
            onChange={setAssayRef}
            dir="ltr"
            testId="voucher-assay-ref"
          />
          {madeItems.length > 0 ? (
            <SelectField
              label={t("gold.voucher.item")}
              value={itemCode}
              onChange={setItemCode}
              options={[
                { value: "", label: t("gold.voucher.item_none") },
                ...madeItems.map((x) => ({ value: x.code, label: `${x.code} · ${x.name}` })),
              ]}
              testId="voucher-item"
            />
          ) : null}
          {isTrade(kind) ? (
            <TextField
              label={t("gold.voucher.discount_weight")}
              value={discount}
              onChange={setDiscount}
              dir="ltr"
              inputMode="decimal"
              error={shown("discount")}
              testId="voucher-discount-weight"
            />
          ) : null}
        </>
      ) : null}
      {kind === "gold_in" || kind === "gold_out" ? (
        <>
          <SelectField
            label={t("gold.voucher.wage_mode")}
            value={wageMode}
            onChange={(v) => setWageMode(v as typeof wageMode)}
            options={[
              { value: "money", label: t("gold.voucher.wage_money") },
              { value: "percent", label: t("gold.voucher.wage_percent") },
              { value: "grams", label: t("gold.voucher.wage_grams") },
            ]}
            testId="voucher-wage-mode"
          />
          <TextField
            label={t("gold.wholesale.wage")}
            value={wage}
            onChange={setWage}
            dir="ltr"
            inputMode="decimal"
            error={shown("wage")}
            hint={
              wageMode !== "money" && wageMinor && wageMinor !== "0"
                ? t("gold.voucher.wage_result", { amount: g.minor(wageMinor) })
                : undefined
            }
            testId="voucher-wage"
          />
        </>
      ) : null}
      {hasRate(kind) ? (
        <TextField
          label={t("gold.voucher.rate")}
          value={rate}
          onChange={setRate}
          dir="ltr"
          inputMode="numeric"
          error={shown("rate")}
          hint={
            kind === "to_weight" &&
            grams &&
            rateMinor &&
            !positiveError(grams, weight) &&
            !positiveError(rateMinor, rate || todayRate)
              ? t("gold.voucher.to_weight_preview", {
                  grams: g.grams(grams),
                  amount: g.minor(decMul(grams, rateMinor, 0)),
                })
              : todayRate
                ? g.minor(todayRate)
                : undefined
          }
        />
      ) : null}
      {hasRate(kind) ? (
        <SelectField
          label={t("gold.voucher.rate_unit")}
          value={rateUnit || baseUnit}
          onChange={(v) => {
            setRateUnit(v === baseUnit ? "" : v);
            setRateFx(rateOn(settings.data?.rates ?? [], v, workingDay()) ?? "");
          }}
          options={unitChoices.map((u) => ({ value: u, label: u }))}
          testId="voucher-rate-unit"
        />
      ) : null}
      {foreignRate ? (
        <TextField
          label={t("gold.voucher.rate_fx", { unit: rateUnit })}
          value={rateFx}
          onChange={setRateFx}
          dir="ltr"
          inputMode="decimal"
          hint={rateMinor && !errors.rate ? t("gold.voucher.rate_fx_result", { rate: g.minor(rateMinor) }) : undefined}
          testId="voucher-rate-fx"
        />
      ) : null}
      {hasAmount(kind) ? (
        <TextField
          label={t("gold.voucher.amount")}
          value={amount}
          onChange={setAmount}
          dir="ltr"
          inputMode="numeric"
          error={shown("amount")}
          hint={boxUnit !== baseUnit ? t("gold.voucher.amount_in", { unit: boxUnit }) : undefined}
          required
          testId="voucher-amount"
        />
      ) : null}
      {isMoney(kind) ? (
        <SelectField
          label={t("gold.voucher.account")}
          value={account}
          onChange={setAccount}
          placeholder={t("gold.common.choose")}
          options={(accounts.data ?? []).map((a) => ({
            value: a.id,
            label: a.balance.unit === baseUnit ? a.name : `${a.name} (${a.balance.unit})`,
          }))}
          error={shown("account")}
          testId="voucher-account"
        />
      ) : null}
      {takesThird(kind) ? (
        <SelectField
          label={t("gold.voucher.third")}
          value={third}
          onChange={setThird}
          placeholder={t("gold.voucher.third_none")}
          options={parties.filter((p) => p.value !== party)}
          error={shown("third")}
          testId="voucher-third"
        />
      ) : null}
      {hawale ? (
        <SelectField
          label={t("gold.voucher.third_unit")}
          value={boxUnit}
          onChange={setThirdUnit}
          options={unitChoices.map((u) => ({ value: u, label: u }))}
          testId="voucher-third-unit"
        />
      ) : null}
      {foreignHawale ? (
        <TextField
          label={t("gold.voucher.third_base")}
          value={baseText}
          onChange={setBaseText}
          dir="ltr"
          inputMode="numeric"
          error={shown("base")}
          hint={t("gold.voucher.third_base_hint")}
          testId="voucher-third-base"
        />
      ) : null}
      <TextField
        label={t("gold.voucher.note")}
        value={note}
        onChange={setNote}
        error={shown("note")}
        required={kind === "note"}
        testId="voucher-note"
      />
      <div className="flex items-end gap-2">
        <Button
          type="button"
          variant="ghost"
          className="min-h-11"
          onClick={keepDefault}
          data-testid="voucher-keep-default"
        >
          {t("gold.voucher.keep_default")}
        </Button>
        <Button type="submit" variant="outline" className="min-h-11 flex-1" data-testid="voucher-add">
          <Plus aria-hidden />
          {t("gold.voucher.add_line")}
        </Button>
      </div>
    </form>
  );
}

/** One document with a party: weight in and out, money, trades, transfers and plain descriptions. */
export function VouchersScreen() {
  const t = useGoldT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const [party, setParty] = useState("");
  const [lines, setLines] = useState<Entry[]>([]);
  const [voiding, setVoiding] = useState<Voucher | null>(null);
  const [overLimit, setOverLimit] = useState<string | null>(null);
  const [headerNote, setHeaderNote] = useState("");
  const [voucherDate, setVoucherDate] = useState(workingDay);
  const [editing, setEditing] = useState<{ id: string; number: string; note: string } | null>(null);
  const [batch, setBatch] = useState(false);
  const nextKey = useRef(0);
  const list = useGoldQuery("gold.voucher.list", {});
  const [serial, setSerial] = useState("");
  // bumping the key remounts the table, which drops its search text and column filters
  const [tableKey, setTableKey] = useState(0);
  const clearFilters = () => {
    setSerial("");
    setTableKey((k) => k + 1);
  };
  const found = useGoldQuery("gold.voucher.list", serial ? { number: serial } : {});
  const account = useGoldQuery("gold.party.account", { party_id: party }, party !== "");
  const stock = useGoldQuery("gold.metal.stock", {}).data;
  const save = useGoldMutation("gold.voucher.save");
  const saveDraft = useGoldMutation("gold.voucher.save_draft");
  const voidIt = useGoldMutation("gold.voucher.void");
  const describe = useGoldMutation("gold.voucher.describe");
  const vatRate = useVatRate();
  const [taxExempt, setTaxExempt] = useState(false);
  // descriptions written before are offered again, so common wording is typed once
  const suggestions = [...new Set((list.data ?? []).flatMap((v) => (v.note ? [v.note] : [])))].slice(0, 30);

  const side = (value: string) =>
    decIsZero(value)
      ? ("gold.voucher.settled" as const)
      : decCmp(value, "0") > 0
        ? ("gold.voucher.owes_us" as const)
        : ("gold.voucher.we_owe" as const);

  /** Same wording with the party name, so a list line says who owes whom (exam row 120). */
  const sideOf = (value: string, party: string | null | undefined) => {
    const s = voucherSide(value);
    if (s === "settled" || !party) return t(side(value));
    return t(s === "owes_us" ? "gold.voucher.owes_us_party" : "gold.voucher.we_owe_party", { party });
  };
  const detail = (l: VoucherLine & { unit?: string }) =>
    [
      l.weight && l.karat ? `${g.grams(l.weight)} · ${g.karat(l.karat)}` : null,
      l.weight && l.fineness
        ? `${t(`gold.metal.${l.metal ?? "gold"}`)} · ${g.grams(l.weight)} · ${fmt.number(l.fineness)}`
        : null,
      l.tare ? `${t("gold.voucher.tare")}: ${g.grams(l.tare)}` : null,
      l.discount_weight ? `${t("gold.voucher.discount_weight")}: ${g.grams(l.discount_weight)}` : null,
      l.assay_ref || null,
      l.item_code || null,
      l.amount_minor ? (l.unit ? g.money({ unit: l.unit, minor: l.amount_minor }) : g.minor(l.amount_minor)) : null,
      l.rate_minor ? `@ ${g.minor(l.rate_minor)}` : null,
      l.wage_minor && l.wage_minor !== "0" ? `${t("gold.wholesale.wage")}: ${g.minor(l.wage_minor)}` : null,
      l.third_party_id ? `→ ${parties.find((p) => p.value === l.third_party_id)?.label ?? ""}` : null,
      l.note || null,
    ]
      .filter(Boolean)
      .join(" · ");

  // wages billed on metal handed out carry VAT, line by line
  const billed = lines.flatMap((l) =>
    l.kind === "gold_out" && l.wage_minor && l.wage_minor !== "0" ? [l.wage_minor] : [],
  );
  const tax = taxExempt ? "0" : decSum(billed.map((x) => vatOf(x, vatRate)));

  const submit = (overLimitOk = false) => {
    if (save.isPending) return;
    if (!party) return toast.add({ title: t("gold.error.voucher.party_required"), type: "error" });
    if (lines.length === 0) return toast.add({ title: t("gold.error.voucher.no_lines"), type: "error" });
    save.mutate(
      {
        party_id: party,
        lines: lines.map(withoutKey),
        date: voucherDate || undefined,
        note: headerNote.trim() || undefined,
        over_limit_ok: overLimitOk || undefined,
        tax_exempt: taxExempt || undefined,
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.voucher.saved", { number: r.number }), type: "success" });
          clearFilters();
          setLines([]);
          setHeaderNote("");
          setTaxExempt(false);
        },
        onError: (e) => {
          if (isOverLimit(e)) setOverLimit(errorText(e));
          else toast.add({ title: errorText(e), type: "error" });
        },
      },
    );
  };

  const keepDraft = () => {
    if (saveDraft.isPending) return;
    if (!party) return toast.add({ title: t("gold.error.voucher.party_required"), type: "error" });
    if (lines.length === 0) return toast.add({ title: t("gold.error.voucher.no_lines"), type: "error" });
    saveDraft.mutate(
      { party_id: party, lines: lines.map(withoutKey), date: voucherDate || undefined, note: headerNote.trim() || undefined },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.voucher.draft_kept"), type: "success" });
          setLines([]);
          setHeaderNote("");
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const confirmVoid = () => {
    if (!voiding) return;
    voidIt.mutate(
      { id: voiding.id },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.voucher.void_done"), type: "success" });
          setVoiding(null);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const confirmDescribe = () => {
    if (!editing) return;
    describe.mutate(
      { id: editing.id, note: editing.note.trim() },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.voucher.described"), type: "success" });
          setEditing(null);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  // Voided vouchers move nothing, so the footer leaves them out.
  const totals = (of: readonly Voucher[]) => {
    const live = of.filter((r) => !r.void);
    const net = (values: string[]) => values.reduce((sum, v) => decAdd(sum, v), "0");
    return {
      owes: net(live.filter((r) => decCmp(r.metal, "0") > 0).map((r) => r.metal)),
      owed: net(live.filter((r) => decCmp(r.metal, "0") < 0).map((r) => decAbs(r.metal))),
    };
  };

  const columns: DataColumn<Voucher>[] = [
    { id: "number", header: t("gold.voucher.number"), cell: (r) => r.number, sortValue: (r) => r.number },
    {
      id: "date",
      hideable: true,
      header: t("gold.voucher.date"),
      cell: (r) => fmt.date(r.date),
      sortValue: (r) => r.date,
    },
    {
      id: "party",
      header: t("gold.voucher.party"),
      cell: (r) => <span className="font-medium">{r.party}</span>,
      sortValue: (r) => r.party ?? "",
    },
    {
      id: "metal",
      hideable: true,
      header: t("gold.voucher.metal"),
      cell: (r) => (
        <span className="tabular-nums">
          {g.grams750(decAbs(r.metal))} · {sideOf(r.metal, r.party)}
          {OTHER_METALS.filter((m) => !decIsZero(r[m])).map((m) => (
            <span key={m} className="block">
              {t(`gold.metal.${m}`)}: {g.grams(decAbs(r[m]))} · {sideOf(r[m], r.party)}
            </span>
          ))}
        </span>
      ),
      sortValue: (r) => Number(r.metal),
      align: "end",
      footer: (of) => {
        const sum = totals(of);
        return (
          <span className="tabular-nums" data-testid="voucher-weight-totals">
            <span className="block">
              {g.grams(sum.owes)} · {t("gold.voucher.owes_us")}
            </span>
            <span className="block">
              {g.grams(sum.owed)} · {t("gold.voucher.we_owe")}
            </span>
          </span>
        );
      },
    },
    {
      id: "money",
      hideable: true,
      header: t("gold.voucher.money"),
      cell: (r) => (
        <span className="tabular-nums">
          {g.amount({ ...r.money, minor: r.money.minor.replace("-", "") as typeof r.money.minor })} ·{" "}
          {sideOf(r.money.minor, r.party)}
        </span>
      ),
      sortValue: (r) => BigInt(r.money.minor),
      align: "end",
    },
    {
      id: "note",
      hideable: true,
      header: t("gold.voucher.note"),
      cell: (r) => r.note ?? "",
      sortValue: (r) => r.note ?? "",
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (r) => (
        <span className="inline-flex items-center gap-2">
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("gold.voucher.describe")}
            onClick={() => setEditing({ id: r.id, number: r.number, note: r.note ?? "" })}
          >
            <Pencil aria-hidden />
          </Button>
          {r.void ? (
            <StatusChip tone="debit">{t("gold.voucher.voided")}</StatusChip>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setVoiding(r)}>
              <Ban aria-hidden />
              {t("gold.voucher.void")}
            </Button>
          )}
        </span>
      ),
      align: "end",
    },
  ];

  const balance = account.data;

  return (
    <Screen title={t("gold.voucher.title")} description={t("gold.voucher.description")} testId="gold-vouchers">
      <LabFlow current="voucher" />
      <div className="flex justify-end">
        <Button variant="outline" onClick={() => setBatch((b) => !b)} data-testid="voucher-batch-toggle">
          <ListPlus aria-hidden />
          {t(batch ? "gold.voucher.batch.close" : "gold.voucher.batch")}
        </Button>
      </div>

      {batch ? (
        <VoucherBatch />
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <SelectField
              label={t("gold.voucher.party")}
              value={party}
              onChange={setParty}
              placeholder={t("gold.common.choose")}
              options={parties}
              required
              testId="voucher-party"
            />
            <QuickParty onCreated={setParty} />
            {party && balance ? (
              <>
                <StatCard
                  label={`${t("gold.voucher.balance")} · ${t("gold.voucher.metal")}`}
                  icon={Scale}
                  value={g.grams(decAbs(balance.metal))}
                  hint={t(side(balance.metal))}
                />
                <StatCard
                  label={`${t("gold.voucher.balance")} · ${t("gold.voucher.money")}`}
                  icon={Coins}
                  value={g.money({
                    ...balance.money,
                    minor: balance.money.minor.replace("-", "") as typeof balance.money.minor,
                  })}
                  hint={t(side(balance.money.minor))}
                />
                {OTHER_METALS.filter((m) => !decIsZero(balance[m])).map((m) => (
                  <StatCard
                    key={m}
                    label={`${t("gold.voucher.balance")} · ${t(`gold.metal.${m}`)}`}
                    icon={Scale}
                    value={g.grams(decAbs(balance[m]))}
                    hint={t(side(balance[m]))}
                  />
                ))}
              </>
            ) : null}
          </div>

          {stock && OTHER_METALS.some((m) => !decIsZero(stock[m])) ? (
            <p className="text-muted-foreground text-sm tabular-nums" data-testid="voucher-metal-stock">
              {OTHER_METALS.filter((m) => !decIsZero(stock[m]))
                .map((m) => t("gold.metal.stock", { metal: t(`gold.metal.${m}`), grams: g.grams(stock[m]) }))
                .join(" · ")}
            </p>
          ) : null}

          <LineEditor
            party={party}
            onAdd={(line, unit) => {
              nextKey.current += 1;
              const key = nextKey.current;
              setLines((all) => [...all, { ...line, key, unit }]);
            }}
            onSave={() => submit()}
          />

          {lines.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("gold.voucher.empty_lines")}</p>
          ) : (
            <ul className="divide-y rounded-lg border" aria-label={t("gold.voucher.lines")} data-testid="voucher-lines">
              {lines.map((l) => (
                <li key={l.key} className="flex items-center gap-3 px-3 py-2">
                  <span className="font-medium">{t(`gold.voucher.kind.${l.kind}`)}</span>
                  <span className="min-w-0 flex-1 text-sm">{detail(l)}</span>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("gold.voucher.remove_line")}
                    onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {vatRate !== "0" && billed.length > 0 ? (
            <VatToggle rate={vatRate} tax={tax} exempt={taxExempt} onChange={setTaxExempt} />
          ) : null}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <TextField
              label={t("gold.voucher.header_note")}
              value={headerNote}
              onChange={setHeaderNote}
              suggestions={suggestions}
              className="min-w-64 flex-1"
              testId="voucher-header-note"
            />
            <TextField
              label={t("gold.voucher.date")}
              value={voucherDate}
              onChange={setVoucherDate}
              type="date"
              className="w-44"
              testId="voucher-date"
            />
            <Button onClick={() => submit()} disabled={save.isPending || lines.length === 0} data-testid="voucher-save">
              <Save aria-hidden />
              {t("gold.voucher.save")}
            </Button>
            <Button
              variant="outline"
              onClick={keepDraft}
              disabled={saveDraft.isPending || lines.length === 0}
              data-testid="voucher-save-draft"
            >
              {t("gold.voucher.save_draft")}
            </Button>
          </div>
        </>
      )}

      <h2 className="font-semibold">{t("gold.voucher.recent")}</h2>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        {serial ? (
          <div className="flex items-center gap-2 text-sm" data-testid="voucher-filter-chip">
            <StatusChip tone="neutral">{t("gold.voucher.filtered_by", { number: serial })}</StatusChip>
            <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
              {t("kit.clear_filters")}
            </Button>
          </div>
        ) : null}
        <DataTable
          key={tableKey}
          testId="voucher-table"
          caption={t("gold.voucher.recent")}
          columns={columns}
          rows={found.data ?? list.data ?? []}
          rowId={(r) => r.id}
          viewKey="gold-vouchers"
          onSearch={(q) => setSerial(serialQuery(q))}
          searchText={(r) => `${r.number} ${r.party ?? ""}`}
          emptyText={t("gold.voucher.empty")}
        />
      </QueryState>

      {overLimit ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : setOverLimit(null))}
          title={t("core.credit.over_title")}
          description={overLimit}
          submitLabel={t("core.credit.post_anyway")}
          pending={save.isPending}
          onSubmit={() => {
            setOverLimit(null);
            submit(true);
          }}
          testId="over-limit-dialog"
        >
          {null}
        </FormDialog>
      ) : null}

      {editing ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : setEditing(null))}
          title={t("gold.voucher.describe")}
          description={editing.number}
          submitLabel={t("gold.voucher.describe")}
          pending={describe.isPending}
          onSubmit={confirmDescribe}
          testId="voucher-describe-dialog"
        >
          <TextField
            label={t("gold.voucher.header_note")}
            value={editing.note}
            onChange={(note) => setEditing({ ...editing, note })}
            suggestions={suggestions}
            testId="voucher-describe-note"
            autoFocus
          />
        </FormDialog>
      ) : null}

      {voiding ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : setVoiding(null))}
          title={t("gold.voucher.void")}
          description={t("gold.voucher.void_confirm", { number: voiding.number })}
          submitLabel={t("gold.voucher.void")}
          pending={voidIt.isPending}
          onSubmit={confirmVoid}
          testId="voucher-void-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
    </Screen>
  );
}
