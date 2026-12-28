import { devicePref, serialQuery } from "@sotun/kit";
import { useBaseUnit } from "./base-unit";
import { queriesReady } from "./queries-ready";
import {
  isOverLimit,
  isRateStale,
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
  type Money,
  vatOf,
  decSum,
} from "@sarbast/client-core";
import type { Karat, Metal, Voucher, VoucherHeader, VoucherKind, VoucherLine } from "@sarbast/client-gold";
import { currencyScale, type MessageKey, useFormat } from "@sarbast/i18n";
import {
  Button,
  type DataColumn,
  DataTable,
  matchKey,
  QueryState,
  StatCard,
  StatusChip,
  stepRow,
  TemplateMenu,
  useFormTemplates,
  useLineGrid,
  useToast,
  getDevicePref,
  useWorkingDate,
} from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Ban, Coins, ListPlus, Pencil, Plus, Printer, Save, Scale, Trash2 } from "lucide-react";
import { Fragment, type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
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
import { MarketRateTick } from "./market-rate";
import { VoucherFxNote } from "./voucher-fx";
import { FormDialog, LookupField, Screen, TextField, walkForm } from "./ui";
import { useVatRate, VatToggle } from "./vat";
import { QuickParty } from "./quick-party";
import { VoucherBatch } from "./voucher-batch";
import { defaultBoxId, defaultDocUnit } from "./voucher-box";
import { voucherSide } from "./voucher-side";
import { LineDetailDialog } from "./voucher-edit";
import { descDefault } from "./voucher-defaults";
import { ExtraField, Pills } from "./voucher-fields";
import { SettleDialog } from "./voucher-settle";
import { karatStockHint } from "./voucher-stock";
import {
  allFields,
  cleanExtra,
  composeNote,
  extraShown,
  type CoreField,
  descFor,
  findSub,
  isCoreField,
  kindFor,
  type SubType,
  subForKind,
  TABS,
  type VoucherTab,
} from "./voucher-tabs";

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
  "cheque_in",
  "cheque_out",
  "cheque_return",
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
const hasAmount = (k: VoucherKind) =>
  isMoney(k) || k === "claim_money" || k === "debt_money" || k === "cheque_in" || k === "cheque_out";
/** A cheque line files a real cheque; `cheque_return` finds one by its number. */
const isCheque = (k: VoucherKind) => k === "cheque_in" || k === "cheque_out" || k === "cheque_return";
/** The inputs that name the cheque: they travel as line fields, not as free text extras. */
const CHEQUE_IDS = ["cheque_no", "cheque_bank", "cheque_date", "cheque_search_no"] as const;
const isMoney = (k: VoucherKind) => k === "money_in" || k === "money_out";
const isTrade = (k: VoucherKind) => k === "buy" || k === "sell";
const takesThird = (k: VoucherKind) => isMoney(k) || k === "gold_in" || k === "gold_out";

const OTHER_METALS = ["silver", "platinum"] as const;

const FIRST_TAB = TABS[0] as VoucherTab;
const FIRST_SUB = FIRST_TAB.subs[0] as SubType;
/** Order the native inputs take when a sub-type does not list them itself. */
const CORE_ORDER: readonly CoreField[] = [
  "metal",
  "weight",
  "karat",
  "fineness",
  "tare",
  "assay_ref",
  "item",
  "discount_weight",
  "wage_mode",
  "wage",
  "rate",
  "rate_unit",
  "rate_fx",
  "amount",
  "account",
  "third",
  "third_unit",
  "third_base",
  "fx_box",
  "pay_box",
  "note",
];
const IN_KINDS: readonly VoucherKind[] = ["gold_in", "buy"];
const OUT_KINDS: readonly VoucherKind[] = ["gold_out", "sell"];

/** A typed line plus the list key and the currency its amount is shown in (`shown`; never sent). */
type Entry = VoucherLine & { key: number; shown?: string };

type LineDefaults = {
  kind: VoucherKind;
  byKind: Partial<Record<VoucherKind, { karat: Karat; metal: Metal; account: string }>>;
};
const defaultsPref = devicePref<LineDefaults>("sarbast.voucher-defaults");

function withoutKey(entry: Entry): VoucherLine {
  const line: VoucherLine & { key?: number; shown?: string } = { ...entry };
  delete line.key;
  delete line.shown;
  return line;
}

/** Typing row of the voucher: Enter walks the fields, the last one adds the line. */
function LineEditor({
  party,
  direction,
  onDirection,
  headerMetal,
  rateSource,
  onAdd,
  onSave,
}: {
  party: string;
  direction: "in" | "out";
  onDirection: (d: "in" | "out") => void;
  headerMetal: Metal | "";
  /** The document's rate source: "manual" starts every rate field unticked (typed by hand). */
  rateSource: "market" | "manual";
  onAdd: (line: VoucherLine, unit: string) => void;
  onSave: () => void;
}) {
  const t = useGoldT();
  const fmt = useFormat();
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
  // the linked triple (weight, rate, total): the last one edited of rate and total wins (F18)
  const [total, setTotal] = useState("");
  const [lead, setLead] = useState<"rate" | "total">("rate");
  const [amount, setAmount] = useState("");
  const [accountPick, setAccount] = useState(first?.account ?? "");
  const [fxBox, setFxBox] = useState("");
  const [payBoxPick, setPayBox] = useState("");
  const [third, setThird] = useState("");
  const [thirdUnit, setThirdUnit] = useState("");
  const [baseText, setBaseText] = useState("");
  // null = untouched: the company's document currency (settings) decides; "" = the base unit picked on purpose
  const [rateUnitPick, setRateUnit] = useState<string | null>(null);
  const [rateFx, setRateFx] = useState("");
  // R3: ticked = today's market rate, unticked = the typed one
  const [fxManualPick, setFxManual] = useState<boolean | null>(null);
  const [rateManualPick, setRateManual] = useState<boolean | null>(null);
  const fxManual = fxManualPick ?? rateSource === "manual";
  const rateManual = rateManualPick ?? rateSource === "manual";
  const [note, setNote] = useState(() => getDevicePref<string>("doc.description.gold_voucher", ""));
  const [tried, setTried] = useState(false);
  // Tahesab tabs and radio sub-types: they choose the line kind; the kind select below stays for direct picks
  const [initial] = useState(() => subForKind(defaults.kind) ?? { tab: FIRST_TAB, sub: FIRST_SUB });
  const [tabId, setTabId] = useState(initial.tab.id);
  const [subId, setSubId] = useState(initial.sub.id);
  const [extras, setExtras] = useState<Record<string, string>>({});
  const [moreOpen, setMoreOpen] = useState(false);
  const [seenDir, setSeenDir] = useState(direction);
  const [seenMetal, setSeenMetal] = useState(headerMetal);
  const cur = findSub(subId)?.sub ?? FIRST_SUB;
  const curTab = TABS.find((x) => x.id === tabId) ?? FIRST_TAB;
  const setExtra = (id: string, v: string) => setExtras((s) => ({ ...s, [id]: v }));
  useEffect(() => {
    const k = initial.sub.k;
    if (k && k[0] !== k[1]) onDirection(k[0] === defaults.kind ? "in" : "out");
  }, [defaults.kind, initial.sub, onDirection]);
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
  const company = settings.data?.company;
  // the company's defaults: its cash box and its document currency start the pickers until the user chooses
  const account =
    accountPick || defaultBoxId(accounts.data ?? [], company, (a) => isMoney(kind) || a.balance.unit === baseUnit);
  const docUnits = Array.from(
    new Set([baseUnit, ...(currencies.data ?? []).filter((c) => c.active).map((c) => c.code)]),
  );
  const rateUnit = rateUnitPick ?? defaultDocUnit(company, baseUnit, docUnits);
  // only a buy or sell can be priced in another currency (the server posts it in that unit)
  const foreignRate = isTrade(kind) && rateUnit !== "" && rateUnit !== baseUnit;
  const marketFx = rateOn(settings.data?.rates ?? [], rateUnit, workingDay()) ?? "";
  const fxMarket = foreignRate && marketFx !== "" && !fxManual;
  const fxText = fxMarket ? marketFx : rateFx.trim() ? parseUserDecimal(rateFx) : null;
  // the gold price follows the day's table while ticked and no total was typed
  const rateMarket = !foreignRate && todayRate !== "" && !rateManual;
  const ratePrice = rate.trim() ? parseUserDecimal(rate) : null;
  const useTotal = hasRate(kind) && !foreignRate;
  // the charged metal: weight minus tare minus the free discount weight
  const netGrams =
    metalWeight && offGrams && isTrade(kind) && decCmp(offGrams, metalWeight) < 0
      ? decSub(metalWeight, offGrams)
      : metalWeight;
  // a price in another currency: the whole line is typed and posted in that currency
  const foreignTotal =
    foreignRate && ratePrice && netGrams && decCmp(netGrams, "0") > 0
      ? toMinor(decMul(ratePrice, netGrams, currencyScale(rateUnit)), rateUnit)
      : null;
  const totalMinor = useTotal && lead === "total" && total.trim() ? toMinor(total) : null;
  const totalRate =
    totalMinor && netGrams && decCmp(netGrams, "0") > 0 ? toMinor(decDiv(totalMinor, netGrams, 0)) : null;
  const rateMinor = foreignRate
    ? ratePrice && fxText
      ? toMinor(decMul(ratePrice, fxText, 6))
      : null
    : totalRate
      ? totalRate
      : rate.trim()
        ? toMinor(rate)
        : todayRate;
  // a money line takes the amount in its box's own currency
  const unitChoices = Array.from(
    new Set([
      baseUnit,
      ...(currencies.data ?? []).filter((c) => c.active).map((c) => c.code),
      ...(accounts.data ?? []).map((a) => a.balance.unit),
    ]),
  );
  const hawale = isMoney(kind) && Boolean(third);
  const boxUnit =
    (isMoney(kind) && !third && accounts.data?.find((a) => a.id === account)?.balance.unit) ||
    (hawale && thirdUnit) ||
    baseUnit;
  const foreignHawale = hawale && boxUnit !== baseUnit;
  const baseMinor = foreignHawale && baseText.trim() ? toMinor(baseText) : null;
  const amountMinor = toMinor(amount, boxUnit);

  // F15: a currency purchase posts two real money lines (the foreign box in, the base box out), not a memo
  const fxActive = Boolean(cur.fx);
  const payBox =
    payBoxPick || defaultBoxId(accounts.data ?? [], company, (a) => a.balance.unit === baseUnit && a.id !== fxBox);
  const fxUnit = accounts.data?.find((a) => a.id === fxBox)?.balance.unit ?? "";
  const fxAmt = (extras.fx_amount ?? "").trim();
  const fxMinor = fxActive && fxUnit && fxAmt ? toMinor(fxAmt, fxUnit) : null;
  const fxTotalText = (extras.total ?? "").trim();
  const fxPriceText = (extras.unit_price ?? "").trim();
  const fxBaseMinor = !fxActive
    ? null
    : fxTotalText
      ? toMinor(fxTotalText)
      : fxPriceText && fxAmt
        ? toMinor(decMul(fxPriceText, fxAmt, currencyScale(baseUnit)))
        : null;
  const recordOnly = cur.k === null && kind === "note";
  const opOk = ((cur.k ?? ["note"]) as readonly VoucherKind[]).includes(kind);
  const companionMinor = cur.companion ? toMinor(extras[cur.companion.field] ?? "") : null;
  const companionText = cur.companion ? (extras[cur.companion.field] ?? "").trim() : "";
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
        ? (positiveError(ratePrice, rate) ??
          (fxText ? positiveError(rateMinor, rate) : ("gold.validation.required" as const)))
        : positiveError(rateMinor, rate || todayRate)
      : null,
    amount: hasAmount(kind) ? positiveError(amountMinor, amount) : null,
    account: isMoney(kind) && !third && !account ? ("gold.validation.required" as const) : null,
    cheque:
      isCheque(kind) && !(extras[kind === "cheque_return" ? "cheque_search_no" : "cheque_no"] ?? "").trim()
        ? ("gold.validation.required" as const)
        : null,
    base: foreignHawale && baseText.trim() ? positiveError(baseMinor, baseText) : null,
    third: takesThird(kind) && third && third === party ? ("gold.error.voucher.third_same" as const) : null,
    note: kind === "note" && !recordOnly && !note.trim() ? ("gold.validation.required" as const) : null,
    fxBox: fxActive && !fxBox ? ("gold.validation.required" as const) : null,
    payBox: fxActive && !payBox ? ("gold.validation.required" as const) : null,
    fxAmount: fxActive && fxBox ? positiveError(fxMinor, fxAmt) : null,
    fxValue:
      fxActive && fxBox && !fxTotalText && !fxPriceText
        ? ("gold.validation.required" as const)
        : fxActive && (fxTotalText || fxPriceText)
          ? positiveError(fxBaseMinor, fxTotalText || fxPriceText)
          : null,
    companion: companionText ? positiveError(companionMinor, companionText) : null,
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

  const goSub = (tab: VoucherTab, s: SubType) => {
    setTabId(tab.id);
    setSubId(s.id);
    setExtras({});
    setMoreOpen(false);
  };
  const pickSub = (tab: VoucherTab, s: SubType) => {
    const next = kindFor(s, direction);
    goSub(tab, s);
    setTried(false);
    setKind(next);
    applyDefaults(next);
  };
  // the document direction (receive / give) flips the kind of the current sub-type
  if (direction !== seenDir) {
    setSeenDir(direction);
    const next = kindFor(cur, direction);
    if (next !== kind && (cur.k === null || cur.k.includes(kind))) {
      setKind(next);
      applyDefaults(next);
    }
  }
  // the metal chosen in the document header opens the line on it
  if (headerMetal !== seenMetal) {
    setSeenMetal(headerMetal);
    if (headerMetal) {
      setMetal(headerMetal);
      setFineness(headerMetal === "gold" ? "" : DEFAULT_FINENESS[headerMetal]);
      setRate("");
      setTotal("");
      setLead("rate");
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    const typed = note.trim();
    const label = t(`gold.voucher.op.${cur.id}` as MessageKey);
    const extraIds = allFields(cur).filter(
      (id) =>
        !isCoreField(id) &&
        id !== cur.companion?.field &&
        !(isCheque(kind) && (CHEQUE_IDS as readonly string[]).includes(id)),
    );
    const extra = opOk ? cleanExtra(extras, extraIds) : undefined;
    const line: VoucherLine = {
      kind,
      note:
        typed ||
        (recordOnly
          ? composeNote(label, extra, (id) => t(`gold.voucher.f.${id}` as MessageKey), extraShown(fmt))
          : descDefault(descFor(cur, direction), t)),
    };
    if (opOk) line.op = cur.id;
    if (extra) line.extra = extra;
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
    if (totalMinor && totalRate) line.amount_minor = totalMinor as VoucherLine["amount_minor"];
    if (hasAmount(kind)) line.amount_minor = amountMinor as VoucherLine["amount_minor"];
    // a trade priced in another currency stays in it (F22): the party owes that currency, the base value is frozen at the rate
    if (isTrade(kind) && foreignRate && ratePrice && fxText && netGrams) {
      const typedTotal = toMinor(decMul(ratePrice, netGrams, currencyScale(rateUnit)), rateUnit);
      if (typedTotal) {
        line.unit = rateUnit;
        line.amount_minor = typedTotal as VoucherLine["amount_minor"];
        line.rate = fxText as VoucherLine["rate"];
        line.rate_source = fxMarket ? "table" : "manual";
        delete line.rate_minor;
      }
    }
    if (isMoney(kind) && !third) line.account_id = account;
    if (isCheque(kind)) {
      line.cheque_number = (extras[kind === "cheque_return" ? "cheque_search_no" : "cheque_no"] ?? "").trim();
      const bank = (extras.cheque_bank ?? "").trim();
      const due = (extras.cheque_date ?? "").trim();
      if (bank && kind !== "cheque_return") line.cheque_bank = bank;
      if (due && kind !== "cheque_return") line.cheque_due_date = due;
      if (account && kind !== "cheque_return") line.account_id = account;
    }
    if (takesThird(kind) && third) line.third_party_id = third;
    if (hawale && foreignHawale) {
      line.unit = boxUnit;
      if (baseMinor) line.base_minor = baseMinor as VoucherLine["base_minor"];
    }
    if (foreignRate && foreignTotal) {
      // posted in that currency; a ticked market rate is left to the server's table (and its stale check)
      line.unit = rateUnit;
      line.amount_minor = foreignTotal as VoucherLine["amount_minor"];
      if (!fxMarket && fxText) {
        line.rate = fxText as VoucherLine["rate"];
        line.rate_source = "manual";
      }
    }
    if (fxActive) {
      // buying a currency: the foreign box takes it in, the base box pays for it (selling: the other way round)
      const receive = direction === "in";
      const memo = typed || label;
      onAdd(
        {
          kind: receive ? "money_in" : "money_out",
          op: cur.id,
          ...(extra ? { extra } : {}),
          account_id: fxBox,
          amount_minor: fxMinor as VoucherLine["amount_minor"],
          unit: fxUnit,
          base_minor: fxBaseMinor as VoucherLine["base_minor"],
          note: memo,
        },
        fxUnit,
      );
      onAdd(
        {
          kind: receive ? "money_out" : "money_in",
          account_id: payBox,
          amount_minor: fxBaseMinor as VoucherLine["amount_minor"],
          note: memo,
        },
        baseUnit,
      );
    } else onAdd(line, foreignRate && foreignTotal ? rateUnit : boxUnit);
    if (cur.companion && companionMinor && !errors.companion) {
      onAdd(
        {
          kind: cur.companion.kinds[direction === "in" ? 0 : 1],
          amount_minor: companionMinor as VoucherLine["amount_minor"],
          note: typed,
        },
        baseUnit,
      );
    }
    setExtras({});
    setItemCode("");
    setWeight("");
    setTare("");
    setDiscount("");
    setAssayRef("");
    if (metal === "gold") setFineness("");
    setWage("");
    setWageMode("money");
    setRate("");
    setTotal("");
    setLead("rate");
    setRateUnit(null);
    setRateFx("");
    setFxManual(null);
    setRateManual(null);
    setAmount("");
    setThird("");
    setThirdUnit("");
    setBaseText("");
    setNote(getDevicePref<string>("doc.description.gold_voucher", ""));
    setTried(false);
    form.current?.querySelector<HTMLElement>("select")?.focus();
  };

  const keys = (e: KeyboardEvent) => {
    if (matchKey(e.nativeEvent, "save")) {
      e.preventDefault();
      onSave();
      return;
    }
    if (e.key === "F8") {
      e.preventDefault();
      window.print();
      return;
    }
    walkForm(e);
  };

  const nodes: Partial<Record<CoreField, ReactNode>> = {
    metal: (
      <>
        {isWeighed(kind) ? (
          <MetalField
            value={metal}
            onChange={(m) => {
              setMetal(m);
              setFineness(m === "gold" ? "" : DEFAULT_FINENESS[m]);
              setRate("");
              setTotal("");
              setLead("rate");
            }}
            testId="voucher-metal"
          />
        ) : null}
      </>
    ),
    weight: (
      <>
        {isWeighed(kind) ? (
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
            entry="weight"
            example={t("gold.example.weight")}
            error={shown("weight")}
            required
            testId="voucher-weight"
          />
        ) : null}
      </>
    ),
    karat: (
      <>
        {isWeighed(kind) ? (
          <>
            {metal === "gold" ? (
              <LookupField
                example={t("gold.example.ayar")}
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
                          {t("gold.voucher.karat_stock_loose", {
                            grams: g.grams(hint.loose),
                            karat: g.karat(refKarat),
                          })}
                        </p>
                      ) : null}
                    </>
                  );
                })()}
              </div>
            ) : null}
          </>
        ) : null}
      </>
    ),
    fineness: (
      <>
        {isWeighed(kind) ? (
          <TextField
            label={t(metal === "gold" ? "gold.voucher.assay_fineness" : "gold.metal.fineness")}
            value={fineness}
            onChange={setFineness}
            dir="ltr"
            inputMode="decimal"
            entry="ayar"
            example={t("gold.example.ayar")}
            error={shown("fineness")}
            hint={purityOff ? t("gold.alert.purity_off") : undefined}
            required={metal !== "gold"}
            testId="voucher-fineness"
          />
        ) : null}
      </>
    ),
    tare: (
      <>
        {isWeighed(kind) ? (
          <TextField
            label={t("gold.voucher.tare")}
            value={tare}
            onChange={setTare}
            dir="ltr"
            inputMode="decimal"
            entry="weight"
            example={t("gold.example.tare")}
            error={shown("tare")}
            hint={isWeighed(kind) && grams && !tare.trim() ? t("gold.alert.tare_prompt") : undefined}
            testId="voucher-tare"
          />
        ) : null}
      </>
    ),
    assay_ref: (
      <>
        {isWeighed(kind) ? (
          <TextField
            label={t("gold.voucher.assay_ref")}
            value={assayRef}
            onChange={setAssayRef}
            dir="ltr"
            example={t("gold.example.assay_ref")}
            testId="voucher-assay-ref"
          />
        ) : null}
      </>
    ),
    item: (
      <>
        {isWeighed(kind) ? (
          <>
            {madeItems.length > 0 ? (
              <LookupField
                example={t("gold.example.item")}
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
          </>
        ) : null}
      </>
    ),
    discount_weight: (
      <>
        {isWeighed(kind) ? (
          <>
            {isTrade(kind) ? (
              <TextField
                label={t("gold.voucher.discount_weight")}
                value={discount}
                onChange={setDiscount}
                dir="ltr"
                inputMode="decimal"
                entry="weight"
                example={t("gold.example.tare")}
                error={shown("discount")}
                testId="voucher-discount-weight"
              />
            ) : null}
          </>
        ) : null}
      </>
    ),
    wage_mode: (
      <>
        {kind === "gold_in" || kind === "gold_out" ? (
          <LookupField
            example={t("gold.example.wage_mode")}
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
        ) : null}
      </>
    ),
    wage: (
      <>
        {kind === "gold_in" || kind === "gold_out" ? (
          <TextField
            label={t("gold.wholesale.wage")}
            value={wage}
            onChange={setWage}
            dir="ltr"
            inputMode="decimal"
            entry="money"
            example={t("gold.example.wage")}
            error={shown("wage")}
            hint={
              wageMode !== "money" && wageMinor && wageMinor !== "0"
                ? t("gold.voucher.wage_result", { amount: g.minor(wageMinor) })
                : undefined
            }
            testId="voucher-wage"
          />
        ) : null}
      </>
    ),
    rate: (
      <>
        {hasRate(kind) ? (
          <TextField
            label={t("gold.voucher.rate")}
            value={totalRate ? totalRate : rateMarket ? todayRate : rate}
            onChange={(v) => {
              setRate(v);
              setLead("rate");
            }}
            dir="ltr"
            inputMode="decimal"
            entry="money"
            example={t("gold.example.rate")}
            readOnly={rateMarket && !totalRate}
            extra={
              todayRate && !foreignRate ? (
                <MarketRateTick
                  checked={rateMarket}
                  onChange={(on) => {
                    setRateManual(!on);
                    setRate(on ? "" : todayRate);
                    setLead("rate");
                  }}
                  testId="voucher-rate-market"
                />
              ) : undefined
            }
            testId="voucher-rate"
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
        {useTotal ? (
          <TextField
            label={t("gold.voucher.total")}
            value={
              lead === "total"
                ? total
                : netGrams && rateMinor && !positiveError(netGrams, weight)
                  ? decMul(netGrams, rateMinor, 0)
                  : ""
            }
            onChange={(v) => {
              setTotal(v);
              setLead("total");
            }}
            dir="ltr"
            inputMode="decimal"
            entry="money"
            example={t("gold.example.total")}
            testId="voucher-total"
          />
        ) : null}
      </>
    ),
    rate_unit: (
      <>
        {isTrade(kind) ? (
          <LookupField
            example={t("gold.example.currency")}
            label={t("gold.voucher.rate_unit")}
            value={rateUnit || baseUnit}
            onChange={(v) => {
              setRateUnit(v === baseUnit ? "" : v);
              setRateFx("");
              setFxManual(null);
            }}
            options={unitChoices.map((u) => ({ value: u, label: u }))}
            testId="voucher-rate-unit"
          />
        ) : null}
      </>
    ),
    rate_fx: (
      <>
        {foreignRate ? (
          <TextField
            label={t("gold.voucher.rate_fx", { unit: rateUnit })}
            value={fxMarket ? marketFx : rateFx}
            onChange={setRateFx}
            dir="ltr"
            inputMode="decimal"
            entry="number"
            example={t("gold.example.rate_fx")}
            readOnly={fxMarket}
            extra={
              marketFx !== "" ? (
                <MarketRateTick
                  checked={fxMarket}
                  onChange={(on) => {
                    setFxManual(!on);
                    setRateFx(on ? "" : marketFx);
                  }}
                  testId="voucher-rate-fx-market"
                />
              ) : undefined
            }
            hint={
              rateMinor && !errors.rate ? t("gold.voucher.rate_fx_result", { rate: g.minor(rateMinor) }) : undefined
            }
            testId="voucher-rate-fx"
          />
        ) : null}
        {foreignRate ? (
          <VoucherFxNote
            unit={rateUnit}
            day={workingDay()}
            rows={settings.data?.rates ?? []}
            market={fxMarket}
            typed={rateFx}
          />
        ) : null}
      </>
    ),
    amount: (
      <>
        {hasAmount(kind) ? (
          <TextField
            label={t("gold.voucher.amount")}
            value={amount}
            onChange={setAmount}
            dir="ltr"
            inputMode="decimal"
            entry="money"
            example={t("gold.example.amount")}
            error={shown("amount")}
            hint={boxUnit !== baseUnit ? t("gold.voucher.amount_in", { unit: boxUnit }) : undefined}
            required
            testId="voucher-amount"
          />
        ) : null}
      </>
    ),
    account: (
      <>
        {isMoney(kind) || kind === "cheque_in" || kind === "cheque_out" ? (
          <LookupField
            example={t("gold.example.name")}
            label={t("gold.voucher.account")}
            value={account}
            onChange={setAccount}
            options={(accounts.data ?? [])
              .filter((a) => isMoney(kind) || a.balance.unit === baseUnit)
              .map((a) => ({
                value: a.id,
                label: a.balance.unit === baseUnit ? a.name : `${a.name} (${a.balance.unit})`,
              }))}
            error={shown("account")}
            testId="voucher-account"
          />
        ) : null}
      </>
    ),
    fx_box: (
      <>
        {fxActive ? (
          <LookupField
            example={t("gold.example.name")}
            label={t("gold.voucher.f.fx_box")}
            value={fxBox}
            onChange={setFxBox}
            none
            options={(accounts.data ?? [])
              .filter((a) => a.balance.unit !== baseUnit)
              .map((a) => ({ value: a.id, label: `${a.name} (${a.balance.unit})` }))}
            error={shown("fxBox") ?? shown("fxAmount")}
            testId="voucher-fx-box"
          />
        ) : null}
      </>
    ),
    pay_box: (
      <>
        {fxActive ? (
          <LookupField
            example={t("gold.example.name")}
            label={t("gold.voucher.f.pay_box")}
            value={payBox}
            onChange={setPayBox}
            none
            options={(accounts.data ?? [])
              .filter((a) => a.balance.unit === baseUnit)
              .map((a) => ({ value: a.id, label: a.name }))}
            error={shown("payBox") ?? shown("fxValue")}
            testId="voucher-pay-box"
          />
        ) : null}
      </>
    ),
    third: (
      <>
        {takesThird(kind) ? (
          <LookupField
            example={t("gold.example.name")}
            label={t("gold.voucher.third")}
            value={third}
            onChange={setThird}
            none
            options={parties.filter((p) => p.value !== party)}
            error={shown("third")}
            testId="voucher-third"
          />
        ) : null}
        {takesThird(kind) ? <QuickParty onCreated={setThird} /> : null}
      </>
    ),
    third_unit: (
      <>
        {hawale ? (
          <LookupField
            example={t("gold.example.currency")}
            label={t("gold.voucher.third_unit")}
            value={boxUnit}
            onChange={setThirdUnit}
            options={unitChoices.map((u) => ({ value: u, label: u }))}
            testId="voucher-third-unit"
          />
        ) : null}
      </>
    ),
    third_base: (
      <>
        {foreignHawale ? (
          <TextField
            label={t("gold.voucher.third_base")}
            value={baseText}
            onChange={setBaseText}
            dir="ltr"
            inputMode="decimal"
            entry="money"
            example={t("gold.example.amount")}
            error={shown("base")}
            hint={t("gold.voucher.third_base_hint")}
            testId="voucher-third-base"
          />
        ) : null}
      </>
    ),
    note: (
      <TextField
        label={t("gold.voucher.note")}
        value={note}
        onChange={setNote}
        example={t("gold.example.note")}
        error={shown("note")}
        required={kind === "note"}
        testId="voucher-note"
      />
    ),
  };
  const placed = new Set<string>(cur.fields);
  const leftovers = CORE_ORDER.filter((id) => id !== "metal" && !placed.has(id));
  const ids: string[] = [];
  if (!placed.has("metal")) ids.push("metal");
  for (const id of cur.fields) {
    if (id === "note") ids.push(...leftovers);
    ids.push(id);
  }
  if (!placed.has("note")) ids.push(...leftovers);
  const extraNode = (id: string) => (
    <ExtraField
      key={id}
      id={id}
      value={extras[id] ?? ""}
      onChange={(v) => setExtra(id, v)}
      error={
        id === cur.companion?.field
          ? shown("companion")
          : id === "cheque_no" || id === "cheque_search_no"
            ? shown("cheque")
            : null
      }
    />
  );
  const direct = cur.k !== null && cur.k[0] !== cur.k[1];

  return (
    <form ref={form} onSubmit={submit} onKeyDown={keys} noValidate className="grid gap-4 md:grid-cols-3">
      <div className="grid gap-2 md:col-span-3" data-testid="voucher-structure">
        <Pills
          role="tab"
          prefix="voucher-tab"
          label={t("gold.voucher.tabs_label")}
          value={curTab.id}
          items={TABS.map((x) => ({ id: x.id, label: t(`gold.voucher.tab.${x.id}` as MessageKey) }))}
          onPick={(id) => {
            const tab = TABS.find((x) => x.id === id);
            const first = tab?.subs[0];
            if (tab && first) pickSub(tab, first);
          }}
        />
        {curTab.subs.length > 1 ? (
          <Pills
            role="radio"
            prefix="voucher-sub"
            label={t("gold.voucher.subs_label")}
            value={cur.id}
            items={curTab.subs.map((x) => ({ id: x.id, label: t(`gold.voucher.op.${x.id}` as MessageKey) }))}
            onPick={(id) => {
              const s = curTab.subs.find((x) => x.id === id);
              if (s) pickSub(curTab, s);
            }}
          />
        ) : null}
        {direct ? (
          <Pills
            role="radio"
            prefix="voucher-direction"
            label={t("gold.voucher.hdr.direction")}
            value={direction}
            items={[
              { id: "in", label: t("gold.voucher.hdr.direction_in") },
              { id: "out", label: t("gold.voucher.hdr.direction_out") },
            ]}
            onPick={(d) => onDirection(d === "out" ? "out" : "in")}
          />
        ) : null}
        {cur.k === null ? (
          <p className="text-muted-foreground text-sm" data-testid="voucher-no-effect">
            {t("gold.voucher.no_effect")}
          </p>
        ) : null}
      </div>
      <LookupField
        example={t("gold.example.voucher_kind")}
        label={t("gold.voucher.kind")}
        value={kind}
        onChange={(v) => {
          const k = v as VoucherKind;
          const hit = cur.k?.includes(k) ? { tab: curTab, sub: cur } : subForKind(k, tabId);
          setKind(k);
          applyDefaults(k);
          setTried(false);
          if (hit) {
            if (hit.sub.id !== cur.id) goSub(hit.tab, hit.sub);
            const pair = hit.sub.k;
            if (pair && pair[0] !== pair[1]) onDirection(pair[0] === k ? "in" : "out");
          }
        }}
        options={KINDS.map((k) => ({ value: k, label: t(`gold.voucher.kind.${k}`) }))}
        testId="voucher-kind"
      />
      {ids.map((id) => (isCoreField(id) ? <Fragment key={id}>{nodes[id]}</Fragment> : extraNode(id)))}
      {cur.more.length > 0 ? (
        <details
          key={cur.id}
          className="md:col-span-3"
          onToggle={(e) => setMoreOpen(e.currentTarget.open)}
          data-testid="voucher-more"
        >
          <summary className="cursor-pointer text-small font-medium">{t("gold.voucher.more")}</summary>
          {moreOpen ? (
            <div className="mt-3 grid gap-4 md:grid-cols-3">
              {cur.more.filter((id) => !isCoreField(id)).map(extraNode)}
            </div>
          ) : null}
        </details>
      ) : null}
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
  const [staleRate, setStaleRate] = useState<string | null>(null);
  const staleAccepted = useRef(false);
  const [headerNote, setHeaderNote] = useState("");
  const [voucherDate, setVoucherDate] = useState(workingDay);
  // MB-6: changing the session working date must move the date of the form already on screen.
  const sessionDate = useWorkingDate();
  const [seenDate, setSeenDate] = useState(sessionDate);
  if (seenDate !== sessionDate) {
    setSeenDate(sessionDate);
    setVoucherDate(workingDay());
  }
  const [editing, setEditing] = useState<{
    id: string;
    number: string;
    note: string;
    date: string;
    party: string;
  } | null>(null);
  const [batch, setBatch] = useState(false);
  const nextKey = useRef(0);
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [header, setHeader] = useState({
    receiver: "",
    deliverer: "",
    currency: "",
    metal: "" as Metal | "",
    cashbox: "",
    tracking: "",
    rate_source: "" as "" | "market" | "manual",
  });
  const setHead = (patch: Partial<typeof header>) => setHeader((h) => ({ ...h, ...patch }));
  const [settling, setSettling] = useState(false);
  const [detailKey, setDetailKey] = useState<number | null>(null);
  const [rowKey, setRowKey] = useState<number | null>(null);
  const tpl = useFormTemplates<{ note: string; lines: Entry[] }>("gold-voucher");
  // keyboard rows: arrows move, Ctrl+Del removes, Ctrl+Z puts it back, Enter opens the details
  const {
    gridRef,
    focusCell: focusRow,
    canUndo,
    undo,
    removeKey,
  } = useLineGrid<Entry, HTMLUListElement>({
    rows: lines,
    setRows: setLines,
    blank: (key) => ({ ...lines[0], key }) as Entry,
    isEmpty: () => false,
    current: rowKey,
    firstCell: "row",
    min: 0,
  });
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.code === "KeyZ" && (event.ctrlKey || event.metaKey) && canUndo()) {
        event.preventDefault();
        undo();
      } else if (matchKey(event, "removeLine") && rowKey !== null) {
        event.preventDefault();
        removeKey(rowKey);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const baseUnit = useBaseUnit();
  const boxes = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const currencyList = useQuery(capQuery(useCoreClient(), "core.currency.list", {}));
  // F57: no save before the default cash box and currencies have answered
  const ready = queriesReady(boxes, currencyList);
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
  const detail = (l: Entry) =>
    [
      l.weight && l.karat ? `${g.grams(l.weight)} · ${g.karat(l.karat)}` : null,
      l.weight && l.fineness
        ? `${t(`gold.metal.${l.metal ?? "gold"}`)} · ${g.grams(l.weight)} · ${fmt.number(l.fineness)}`
        : null,
      l.tare ? `${t("gold.voucher.tare")}: ${g.grams(l.tare)}` : null,
      l.discount_weight ? `${t("gold.voucher.discount_weight")}: ${g.grams(l.discount_weight)}` : null,
      l.assay_ref || null,
      l.item_code || null,
      l.amount_minor
        ? l.unit || l.shown
          ? g.money({ unit: (l.unit || l.shown) as string, minor: l.amount_minor })
          : g.minor(l.amount_minor)
        : null,
      l.rate_minor ? `@ ${g.minor(l.rate_minor)}` : null,
      l.unit && l.rate ? `${l.unit} × ${fmt.number(l.rate)}` : null,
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

  const headerOf = (): VoucherHeader => {
    const out: VoucherHeader = { direction };
    if (header.receiver.trim()) out.receiver = header.receiver.trim();
    if (header.deliverer.trim()) out.deliverer = header.deliverer.trim();
    if (header.currency) out.currency = header.currency;
    if (header.metal) out.metal = header.metal;
    if (header.cashbox) out.cashbox = header.cashbox;
    if (header.tracking.trim()) out.tracking = header.tracking.trim();
    if (header.rate_source) out.rate_source = header.rate_source;
    return out;
  };
  const clearHeader = () =>
    setHeader({ receiver: "", deliverer: "", currency: "", metal: "", cashbox: "", tracking: "", rate_source: "" });
  const addLine = (line: VoucherLine, unit: string) => {
    nextKey.current += 1;
    const key = nextKey.current;
    setLines((all) => [...all, { ...line, key, shown: unit }]);
  };
  const sumWeight = (kinds: readonly VoucherKind[]) =>
    decSum(lines.flatMap((l) => (kinds.includes(l.kind) && l.weight ? [l.weight] : [])));
  const trade = lines.filter((l) => isTrade(l.kind) && l.weight);
  const tradeWeight = decSum(trade.flatMap((l) => (l.weight ? [l.weight] : [])));
  const tradeMoney = decSum(
    trade.flatMap((l) => (l.weight && l.rate_minor ? [decMul(l.weight, l.rate_minor, 0)] : [])),
  );
  // F22: the money of the document per currency, as the party will owe it (positive = they owe us)
  const docMoney = (() => {
    const sums = new Map<string, string>();
    const add = (unit: string, minor: string) => sums.set(unit, decAdd(sums.get(unit) ?? "0", minor));
    for (const l of lines) {
      const sign =
        l.kind === "sell" || l.kind === "claim_money" || l.kind === "money_out"
          ? 1
          : l.kind === "buy" || l.kind === "debt_money" || l.kind === "money_in"
            ? -1
            : 0;
      if (!sign) continue;
      let unit = l.unit ?? l.shown ?? baseUnit;
      let minor: string | null = l.amount_minor ?? null;
      if (!minor && isTrade(l.kind) && l.weight && l.rate_minor) {
        const net = l.discount_weight ? decSub(l.weight, l.discount_weight) : l.weight;
        minor = decMul(net, l.rate_minor, 0);
        unit = baseUnit;
      }
      if (minor) add(unit, sign < 0 ? decSub("0", minor) : minor);
    }
    return [...sums].filter(([, m]) => !decIsZero(m)).map(([unit, minor]) => ({ unit, minor }));
  })();

  const submit = (overLimitOk = false, staleOk = false) => {
    if (save.isPending || !ready) return;
    if (!party) return toast.add({ title: t("gold.error.voucher.party_required"), type: "error" });
    if (lines.length === 0) return toast.add({ title: t("gold.error.voucher.no_lines"), type: "error" });
    save.mutate(
      {
        party_id: party,
        // after the user confirmed an old exchange rate, every foreign-priced line may use it
        lines: lines.map((l) => ({
          ...withoutKey(l),
          ...(staleOk && l.unit && !l.base_minor ? { accept_stale: true } : {}),
        })),
        date: voucherDate || undefined,
        note: headerNote.trim() || undefined,
        header: headerOf(),
        over_limit_ok: overLimitOk || undefined,
        tax_exempt: taxExempt || undefined,
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.voucher.saved", { number: r.number }), type: "success" });
          clearFilters();
          setLines([]);
          setHeaderNote("");
          clearHeader();
          setTaxExempt(false);
        },
        onError: (e) => {
          if (isOverLimit(e)) {
            staleAccepted.current = staleOk;
            setOverLimit(errorText(e));
          } else if (isRateStale(e) && !staleOk) setStaleRate(errorText(e));
          else toast.add({ title: errorText(e), type: "error" });
        },
      },
    );
  };

  const keepDraft = () => {
    if (saveDraft.isPending || !ready) return;
    if (!party) return toast.add({ title: t("gold.error.voucher.party_required"), type: "error" });
    if (lines.length === 0) return toast.add({ title: t("gold.error.voucher.no_lines"), type: "error" });
    saveDraft.mutate(
      {
        party_id: party,
        lines: lines.map(withoutKey),
        date: voucherDate || undefined,
        note: headerNote.trim() || undefined,
        header: headerOf(),
      },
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
      id: "traded",
      hideable: true,
      header: t("gold.voucher.traded"),
      cell: (r) => (
        <span className="tabular-nums" data-testid="voucher-traded">
          {r.weight_in && !decIsZero(r.weight_in) ? (
            <span className="block">
              {t("gold.voucher.traded_in")}: {g.grams(r.weight_in)}
            </span>
          ) : null}
          {r.weight_out && !decIsZero(r.weight_out) ? (
            <span className="block">
              {t("gold.voucher.traded_out")}: {g.grams(r.weight_out)}
            </span>
          ) : null}
          {(r.by_unit ?? []).map((m) => (
            <span key={m.unit} className="block">
              {g.money(m)}
            </span>
          ))}
        </span>
      ),
      sortValue: (r) => Number(r.weight_in ?? 0) + Number(r.weight_out ?? 0),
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
            onClick={() =>
              setEditing({ id: r.id, number: r.number, note: r.note ?? "", date: r.date, party: r.party ?? "" })
            }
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
            <LookupField
              example={t("gold.example.name")}
              label={t("gold.voucher.party")}
              value={party}
              onChange={setParty}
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

          <details className="rounded-lg border px-3 py-2" data-testid="voucher-header">
            <summary className="cursor-pointer text-small font-medium">{t("gold.voucher.hdr.title")}</summary>
            <div className="mt-3 grid gap-4 md:grid-cols-3">
              <TextField
                label={t("gold.voucher.hdr.receiver")}
                value={header.receiver}
                onChange={(v) => setHead({ receiver: v })}
                example={t("core.example.person")}
                testId="voucher-hdr-receiver"
              />
              <TextField
                label={t("gold.voucher.hdr.deliverer")}
                value={header.deliverer}
                onChange={(v) => setHead({ deliverer: v })}
                example={t("core.example.person")}
                testId="voucher-hdr-deliverer"
              />
              <LookupField
                label={t("gold.voucher.hdr.currency")}
                value={header.currency}
                onChange={(v) => setHead({ currency: v })}
                example={t("gold.example.currency")}
                none
                options={Array.from(
                  new Set([baseUnit, ...(currencyList.data ?? []).filter((c) => c.active).map((c) => c.code)]),
                ).map((u) => ({ value: u, label: u }))}
                testId="voucher-hdr-currency"
              />
              <LookupField
                label={t("gold.voucher.hdr.metal")}
                value={header.metal}
                onChange={(v) => setHead({ metal: v as Metal | "" })}
                example={t("gold.metal.gold")}
                none
                options={(["gold", ...OTHER_METALS] as const).map((m) => ({ value: m, label: t(`gold.metal.${m}`) }))}
                testId="voucher-hdr-metal"
              />
              <LookupField
                label={t("gold.voucher.hdr.cashbox")}
                value={header.cashbox}
                onChange={(v) => setHead({ cashbox: v })}
                example={t("core.example.cash_box")}
                none
                options={(boxes.data ?? []).map((a) => ({ value: a.id, label: a.name }))}
                testId="voucher-hdr-cashbox"
              />
              <TextField
                label={t("gold.voucher.hdr.tracking")}
                value={header.tracking}
                onChange={(v) => setHead({ tracking: v })}
                dir="ltr"
                example={t("gold.example.tracking")}
                testId="voucher-hdr-tracking"
              />
              <LookupField
                label={t("gold.voucher.hdr.rate_source")}
                value={header.rate_source}
                onChange={(v) => setHead({ rate_source: v === "market" || v === "manual" ? v : "" })}
                example={t("gold.voucher.rate_source.market")}
                none
                options={(["market", "manual"] as const).map((m) => ({
                  value: m,
                  label: t(`gold.voucher.rate_source.${m}`),
                }))}
                testId="voucher-hdr-rate-source"
              />
            </div>
          </details>

          <div className="flex justify-end">
            <TemplateMenu
              labels={{
                trigger: t("core.template.trigger"),
                save: t("core.template.save"),
                namePlaceholder: t("core.template.name_placeholder"),
                everyDays: t("core.template.every_days"),
                empty: t("core.template.empty"),
                due: t("core.template.due"),
                remove: t("core.template.remove"),
              }}
              templates={tpl.templates}
              today={voucherDate}
              canSave={lines.length > 0}
              onApply={(x) => {
                tpl.touch(x.id, voucherDate);
                setHeaderNote(x.payload.note);
                setLines(
                  x.payload.lines.map((l) => {
                    nextKey.current += 1;
                    return { ...l, key: nextKey.current };
                  }),
                );
                toast.add({ title: t("core.template.applied"), type: "info" });
              }}
              onSave={(name, every) => tpl.save(name, { note: headerNote, lines }, every, voucherDate)}
              onRemove={tpl.remove}
              testId="voucher-templates"
            />
          </div>
          <LineEditor
            party={party}
            direction={direction}
            onDirection={setDirection}
            headerMetal={header.metal}
            rateSource={header.rate_source || "market"}
            onAdd={addLine}
            onSave={() => submit()}
          />

          {lines.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("gold.voucher.empty_lines")}</p>
          ) : (
            <ul
              ref={gridRef}
              className="divide-y rounded-lg border"
              aria-label={t("gold.voucher.lines")}
              data-testid="voucher-lines"
            >
              {lines.map((l) => (
                <li
                  key={l.key}
                  tabIndex={0}
                  data-cell={`${l.key}:row`}
                  onFocus={() => setRowKey(l.key)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    const move = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                    if (move) {
                      e.preventDefault();
                      const to = stepRow(lines, l.key, move);
                      if (to !== null) focusRow(to);
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      setDetailKey(l.key);
                    }
                  }}
                  className="flex items-center gap-3 px-3 py-2 focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none"
                >
                  <span className="font-medium">
                    {l.op && !(l.op === "cash_in" && isMoney(l.kind))
                      ? t(`gold.voucher.op.${l.op}` as MessageKey)
                      : t(`gold.voucher.kind.${l.kind}`)}
                  </span>
                  <span className="min-w-0 flex-1 text-sm">{detail(l)}</span>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("gold.voucher.line_details")}
                    onClick={() => setDetailKey(l.key)}
                    data-testid="voucher-line-details"
                  >
                    <Pencil aria-hidden />
                  </Button>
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
          {lines.length > 0 ? (
            <p className="text-muted-foreground text-sm tabular-nums" data-testid="voucher-totals">
              {t("gold.voucher.foot.in_weight")}: {g.grams(sumWeight(IN_KINDS))} · {t("gold.voucher.foot.out_weight")}:{" "}
              {g.grams(sumWeight(OUT_KINDS))}
              {docMoney.length > 0 ? (
                <>
                  {" · "}
                  {t("gold.voucher.foot.money")}:{" "}
                  <span data-testid="voucher-totals-money">{docMoney.map((m) => g.money(m as Money)).join(" · ")}</span>
                </>
              ) : null}
              {" · "}
              {t("gold.voucher.foot.lines")}: {lines.length}
            </p>
          ) : null}
          {vatRate !== "0" && billed.length > 0 ? (
            <VatToggle rate={vatRate} tax={tax} exempt={taxExempt} onChange={setTaxExempt} />
          ) : null}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <TextField
              label={t("gold.voucher.header_note")}
              value={headerNote}
              onChange={setHeaderNote}
              suggestions={suggestions}
              example={t("gold.example.header_note")}
              className="min-w-64 flex-1"
              testId="voucher-header-note"
            />
            <TextField
              label={t("gold.voucher.date")}
              value={voucherDate}
              onChange={setVoucherDate}
              type="date"
              hint={t("core.example.date_hint")}
              className="w-44"
              testId="voucher-date"
            />
            <Button
              onClick={() => submit()}
              disabled={save.isPending || !ready || lines.length === 0}
              data-testid="voucher-save"
            >
              <Save aria-hidden />
              {t("gold.voucher.save")}
            </Button>
            <Button
              variant="outline"
              onClick={keepDraft}
              disabled={saveDraft.isPending || !ready || lines.length === 0}
              data-testid="voucher-save-draft"
            >
              {t("gold.voucher.save_draft")}
            </Button>
            <Button
              variant="outline"
              onClick={() => setSettling(true)}
              disabled={lines.length === 0}
              data-testid="voucher-settle"
            >
              <Coins aria-hidden />
              {t("gold.voucher.btn.settle")}
            </Button>
            <Button variant="outline" onClick={() => window.print()} data-testid="voucher-print">
              <Printer aria-hidden />
              {t("gold.voucher.btn.print")}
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
            submit(true, staleAccepted.current);
          }}
          testId="over-limit-dialog"
        >
          {null}
        </FormDialog>
      ) : null}

      {staleRate ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : setStaleRate(null))}
          title={t("gold.voucher.stale_title")}
          description={staleRate}
          submitLabel={t("gold.voucher.stale_post")}
          pending={save.isPending}
          onSubmit={() => {
            setStaleRate(null);
            submit(false, true);
          }}
          testId="stale-rate-dialog"
        >
          {null}
        </FormDialog>
      ) : null}

      {settling ? (
        <SettleDialog
          direction={direction}
          weightTotal={tradeWeight}
          moneyTotal={tradeMoney}
          onAdd={addLine}
          onClose={() => setSettling(false)}
        />
      ) : null}

      {detailKey !== null && lines.find((x) => x.key === detailKey) ? (
        <LineDetailDialog
          line={withoutKey(lines.find((x) => x.key === detailKey) as Entry)}
          onClose={() => setDetailKey(null)}
          onApply={(p) => {
            setLines((all) =>
              all.map((x) => {
                if (x.key !== detailKey) return x;
                const next: Entry = { ...x, note: p.note };
                if (p.extra) next.extra = p.extra;
                else delete next.extra;
                return next;
              }),
            );
            setDetailKey(null);
          }}
        />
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
          <div className="grid gap-1 text-sm" data-testid="voucher-describe-readonly">
            <p className="font-medium">{t("gold.voucher.edit.title")}</p>
            <p className="text-muted-foreground">{t("gold.voucher.edit.readonly")}</p>
            <p className="tabular-nums">
              {editing.number} · {fmt.date(editing.date)}
              {editing.party ? ` · ${editing.party}` : ""}
            </p>
          </div>
          <TextField
            example={t("gold.example.header_note")}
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
