import { decCmp, decDiv, decSub, decSum, type MoneyAccount, toUserDecimal } from "@sarbast/client-core";
import type { Karat, KaratRate, MetalRate } from "@sarbast/client-gold";
import { baseUnit, dirOf, type MessageKey, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Kbd,
  KEYS,
  Label,
  matchKey,
  NumberInput,
  PrintPortal,
  SearchSelect,
  type SheetKind,
  useFocusReturnOnUnmount,
} from "@sarbast/ui-kit";
import { Trash2 } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import type { Held } from "./counter-hold";
import {
  type Extra,
  METHODS,
  type Method,
  pieceRate,
  rateOf,
  type Tenders,
  tenderSum,
  type Trade,
  tradeValue,
} from "./counter-math";
import {
  assayWeight,
  ayarToPurity,
  finenessError,
  iqdOf,
  KARATS,
  positiveError,
  toGrams,
  toMinor,
  useGoldFormat,
} from "./lib";
import { LookupField, walkForm } from "./ui";

/** Shared dialog frame; the portal gets an explicit direction (UXR-R10). */
function Sheet({
  title,
  description,
  onClose,
  children,
  testId,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
}) {
  const locale = useLocale();
  useFocusReturnOnUnmount();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent dir={dirOf(locale)} data-testid={testId} className="max-h-[90dvh] overflow-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Line types of the counter; types without a backend capability stay disabled. */
const TYPES = [
  "jewelry",
  "melted",
  "coin",
  "stone",
  "trade_in",
  "currency",
  "cash",
  "bank",
  "cheque",
  "silver",
  "platinum",
] as const;
export type LineType = (typeof TYPES)[number];
const AVAILABLE: ReadonlySet<LineType> = new Set(["jewelry", "trade_in", "cash", "bank", "silver", "platinum"]);

export function TypePicker({ onPick, onClose }: { onPick: (type: LineType) => void; onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const onKeyDown = (e: KeyboardEvent) => {
    const n = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
    const type = n ? TYPES.filter((x) => AVAILABLE.has(x))[Number(n) - 1] : undefined;
    if (type) {
      e.preventDefault();
      onPick(type);
    }
  };
  return (
    <Sheet title={t("gold.counter.type.title")} onClose={onClose} testId="counter-types">
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-4" onKeyDown={onKeyDown}>
        {TYPES.filter((type) => AVAILABLE.has(type)).map((type, n) => (
          <li key={type}>
            <Button
              variant="outline"
              className="min-h-14 w-full justify-between gap-2"
              autoFocus={n === 0}
              onClick={() => onPick(type)}
            >
              <span className="flex flex-col items-start">
                <span>{t(`gold.counter.type.${type}`)}</span>
              </span>
              <Kbd>{fmt.number(String(n + 1))}</Kbd>
            </Button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** One labelled input of the silver/platinum dialog. */
function MetalField({
  name,
  label,
  value,
  error,
  autoFocus,
  kind,
  example,
  onChange,
}: {
  name: string;
  label: string;
  value: string;
  error: MessageKey | null;
  autoFocus?: boolean;
  kind: SheetKind;
  example?: string;
  onChange: (v: string) => void;
}) {
  const t = useT();
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <NumberInput
        id={id}
        autoFocus={autoFocus}
        dir="ltr"
        inputMode="decimal"
        spreadsheet={kind}
        settle={kind === "ayar" ? ayarToPurity : undefined}
        example={example}
        value={value}
        aria-invalid={error ? true : undefined}
        data-testid={`metal-${name}`}
        onValueChange={onChange}
      />
      {error ? <p className="text-caption text-destructive">{t(error)}</p> : null}
    </div>
  );
}

/** A silver or platinum item: weight, fineness and the price of a gram of fine metal. */
export function MetalDialog({
  metal,
  rates,
  onAdd,
  onClose,
}: {
  metal: "silver" | "platinum";
  rates: readonly MetalRate[] | undefined;
  onAdd: (extra: Extra) => void;
  onClose: () => void;
}) {
  const t = useT();
  const sell = rates?.find((r) => r.metal === metal)?.sell.minor ?? "";
  const [weight, setWeight] = useState("");
  const [fineness, setFineness] = useState(metal === "silver" ? "925" : "950");
  const [fineRate, setFineRate] = useState(sell);
  const [discount, setDiscount] = useState("");
  const [tried, setTried] = useState(false);
  const grams = toGrams(weight);
  const fine = toGrams(fineness);
  const rateMinor = toMinor(fineRate);
  const errors = {
    weight: positiveError(grams, weight),
    fineness: finenessError(fine, fineness),
    rate: rateMinor === null || rateMinor === "0" ? ("gold.validation.positive" as MessageKey) : null,
    discount: discount !== "" && toMinor(discount) === null ? ("gold.validation.number" as MessageKey) : null,
  };
  const bad = Object.values(errors).some(Boolean);
  const add = () => {
    setTried(true);
    if (bad || !grams || !fine || !rateMinor) return;
    onAdd({ metal, weight: grams, fineness: fine, rate: pieceRate(rateMinor, fine), discount });
  };
  return (
    <Sheet
      title={t("gold.counter.metal_title")}
      description={t(`gold.counter.type.${metal}`)}
      onClose={onClose}
      testId="counter-metal"
    >
      <form
        noValidate
        className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2"
        onKeyDown={walkForm}
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <MetalField
          name="weight"
          kind="weight"
          example={t("gold.example.weight")}
          label={t("gold.counter.weight")}
          value={weight}
          error={tried ? errors.weight : null}
          autoFocus
          onChange={setWeight}
        />
        <MetalField
          name="fineness"
          kind="number"
          example={t("gold.example.fineness")}
          label={t("gold.metal.fineness")}
          value={fineness}
          error={tried ? errors.fineness : null}
          onChange={setFineness}
        />
        <MetalField
          name="rate"
          kind="money"
          example={t("gold.example.rate")}
          label={t("gold.counter.metal_rate")}
          value={fineRate}
          error={tried ? errors.rate : null}
          onChange={setFineRate}
        />
        <MetalField
          name="discount"
          kind="money"
          example={t("gold.example.amount")}
          label={t("gold.counter.discount")}
          value={discount}
          error={tried ? errors.discount : null}
          onChange={setDiscount}
        />
        <div className="sm:col-span-2">
          <Button type="submit" data-testid="metal-add">
            {t("gold.counter.metal_add")}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/** Old gold taken back: Enter walks the fields, Enter on the last one saves and starts the next. */
export function TradeDialog({
  rates,
  defaultPct,
  trades,
  onAdd,
  onRemove,
  onClose,
}: {
  rates: readonly KaratRate[] | undefined;
  defaultPct: string;
  trades: readonly Trade[];
  onAdd: (trade: Trade) => void;
  onRemove: (index: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const id = useId();
  const weightRef = useRef<HTMLInputElement>(null);
  const [weight, setWeight] = useState("");
  const [tare, setTare] = useState("");
  const [karat, setKarat] = useState<Karat>(21);
  const [assay, setAssay] = useState("");
  const [pctText, setPct] = useState(toUserDecimal(defaultPct));
  const [tried, setTried] = useState(false);

  // Plastic or cloth weighed with the old gold (TP-071): the metal is the typed weight less the tare.
  const gross = toGrams(weight);
  const tareGrams = tare.trim() ? toGrams(tare) : null;
  const tareBad =
    tare.trim() !== "" && (!tareGrams || !gross || decCmp(tareGrams, gross) >= 0 || tareGrams.startsWith("-"));
  const net = gross && tareGrams && !tareBad ? (decSub(gross, tareGrams) as typeof gross) : gross;
  // typed by assay (e.g. 705): the weight is counted as the same weight of the chosen karat
  const assayed = net && !net.startsWith("-") ? assayWeight(net, assay, karat) : null;
  const assayBad = assay.trim() !== "" && assayWeight("1", assay, karat) === null;
  const grams = assayed ?? net;
  const pct = toGrams(pctText);
  const pctBad = pct === null || pct.startsWith("-") || decCmp(pct, "100") > 0;
  const error = tried ? positiveError(gross, weight) : null;
  const value =
    grams && !grams.startsWith("-") && pct && !pctBad
      ? tradeValue(grams, rateOf(rates, karat)?.buy.minor ?? "0", pct)
      : "0";

  const add = () => {
    setTried(true);
    if (positiveError(gross, weight) || !grams || tareBad || assayBad || pctBad || !pct) return;
    onAdd({ weight: grams, karat, pct, value });
    setWeight("");
    setTare("");
    setAssay("");
    setTried(false);
    weightRef.current?.focus();
  };

  return (
    <Sheet title={t("gold.counter.trade_in")} onClose={onClose} testId="counter-trade">
      <form
        noValidate
        className="grid grid-cols-1 items-start gap-3 sm:grid-cols-3"
        onKeyDown={walkForm}
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-w`}>{t("gold.counter.trade_weight")}</Label>
          <NumberInput
            id={`${id}-w`}
            ref={weightRef}
            autoFocus
            dir="ltr"
            inputMode="decimal"
            value={weight}
            aria-invalid={error ? true : undefined}
            data-testid="trade-weight"
            onValueChange={setWeight}
            spreadsheet="weight"
            example={t("gold.example.weight")}
          />
          {error ? <p className="text-caption text-destructive">{t(error)}</p> : null}
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-t`}>{t("gold.voucher.tare")}</Label>
          <NumberInput
            id={`${id}-t`}
            dir="ltr"
            inputMode="decimal"
            value={tare}
            aria-invalid={tareBad ? true : undefined}
            data-testid="trade-tare"
            onValueChange={setTare}
            spreadsheet="weight"
            example={t("gold.example.weight")}
          />
          {tareBad ? <p className="text-caption text-destructive">{t("gold.error.voucher.tare")}</p> : null}
        </div>
        <LookupField
          example={t("gold.example.ayar")}
          label={t("gold.counter.trade_karat")}
          value={String(karat)}
          onChange={(v) => setKarat(Number(v) as Karat)}
          options={KARATS.map((k) => ({ value: String(k), label: g.karatAssay(k) }))}
        />
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-a`}>{t("gold.counter.trade_assay")}</Label>
          <NumberInput
            id={`${id}-a`}
            dir="ltr"
            inputMode="decimal"
            value={assay}
            aria-invalid={assayBad ? true : undefined}
            data-testid="trade-assay"
            onValueChange={setAssay}
            spreadsheet="ayar"
            settle={ayarToPurity}
            example={t("gold.example.ayar")}
          />
          {assayBad ? <p className="text-caption text-destructive">{t("gold.error.assay")}</p> : null}
          {assayed ? (
            <p className="text-caption text-muted-foreground" data-testid="trade-assay-equiv">
              {t("gold.assay.equiv", { grams: g.grams(assayed), karat: g.karat(karat) })}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-p`}>{t("gold.counter.trade_deduction")}</Label>
          <NumberInput
            id={`${id}-p`}
            dir="ltr"
            inputMode="decimal"
            value={pctText}
            aria-invalid={pctBad ? true : undefined}
            onValueChange={setPct}
            spreadsheet="percent"
            example={t("gold.example.percent")}
          />
          {pctBad ? <p className="text-caption text-destructive">{t("gold.validation.pct")}</p> : null}
        </div>
        <div className="flex items-center justify-between gap-2 sm:col-span-4">
          <span className="text-small">
            {t("gold.counter.trade_value")}: <Amount value={fmt.amount(iqdOf(value))} />
          </span>
          <Button type="submit" data-testid="trade-add">
            {t("gold.counter.trade_add")}
          </Button>
        </div>
      </form>
      {trades.length > 0 ? (
        <ul className="flex flex-col gap-1 text-small" data-testid="trade-list">
          {trades.map((x, n) => (
            <li
              key={`${x.weight}-${n}`}
              className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-1"
            >
              <span className="flex flex-wrap gap-x-3 tabular-nums">
                <span>{g.grams(x.weight)}</span>
                <span>{g.karat(x.karat)}</span>
                <span>{g.pct(x.pct)}</span>
              </span>
              <span className="flex items-center gap-1">
                <Amount value={fmt.amount(iqdOf(x.value))} tone="credit" />
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label={t("gold.counter.trade_remove")}
                  onClick={() => onRemove(n)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Sheet>
  );
}

export interface Breakdown {
  metal: string;
  wage: string;
  profit: string;
  stone: string;
  discount: string;
  invoiceDiscount: string;
  credit: string;
  due: string;
  tax: string;
  taxRate: string;
}

/** The pay panel: several tenders, breakdown, F10 = post and print. */
export function PayDialog({
  breakdown,
  tenders,
  tenderErrors,
  onChange,
  focus,
  rate21,
  onAccount,
  accounts,
  fxAccounts,
  fx,
  onFx,
  fxBase,
  picks,
  onPick,
  handBack,
  onHandBack,
  busy,
  onPost,
  onClose,
}: {
  breakdown: Breakdown;
  tenders: Tenders;
  /** Tenders whose typed text cannot be read; posting stays blocked while any is listed. */
  tenderErrors: readonly Method[];
  onChange: (tenders: Tenders) => void;
  focus: Method;
  /** Sell price of one 21k gram, to show the remainder in weight too. */
  rate21: string | undefined;
  /** A customer is picked, so the remainder goes on account. */
  onAccount: boolean;
  /** Money accounts in the base currency, for the cash box or bank each tender lands in. */
  accounts: readonly MoneyAccount[];
  /** Cash boxes in other currencies; a payment there counts at today's rate. */
  fxAccounts: readonly MoneyAccount[];
  fx: { account: string; amount: string };
  onFx: (fx: { account: string; amount: string }) => void;
  /** `fx` in base minor units; null when that currency has no rate today. */
  fxBase: string | null;
  picks: Record<Method, string>;
  onPick: (method: Method, account: string) => void;
  /** With a customer: true hands an overpayment back as change instead of crediting their account. */
  handBack: boolean;
  onHandBack: (value: boolean) => void;
  busy: boolean;
  onPost: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const id = useId();
  const current = useRef<Method>(focus);
  const paid = decSum([tenderSum(tenders), fxBase ?? "0"]);
  const rest = decSub(breakdown.due, paid);
  const owes = decCmp(rest, "0") > 0;
  const over = decCmp(rest, "0") < 0 ? decSub("0", rest) : "0";
  const credited = onAccount && !handBack;
  const change = credited ? "0" : over;
  const restGrams = owes && rate21 && decCmp(rate21, "0") > 0 ? decDiv(rest, rate21, 3) : "0";

  const payFull = () => {
    const m = current.current;
    const others = decSum([...METHODS.filter((x) => x !== m).map((x) => toMinor(tenders[x]) ?? "0"), fxBase ?? "0"]);
    const left = decSub(breakdown.due, others);
    onChange({ ...tenders, [m]: decCmp(left, "0") > 0 ? left : "0" });
  };

  const rows: [MessageKey, string][] = [
    ["gold.counter.metal", breakdown.metal],
    ["gold.counter.wage", breakdown.wage],
    ["gold.counter.profit", breakdown.profit],
    ["gold.counter.stone", breakdown.stone],
    ["gold.counter.discount", breakdown.discount],
    ["gold.counter.invoice_discount", breakdown.invoiceDiscount],
    ["gold.counter.trade_credit", breakdown.credit],
  ];

  return (
    <Sheet title={t("gold.counter.pay_title")} onClose={onClose} testId="counter-pay">
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onPost();
        }}
        onKeyDown={(e) => {
          if (matchKey(e.nativeEvent, "complete")) {
            e.preventDefault();
            onPost();
            return;
          }
          walkForm(e);
        }}
      >
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg bg-muted p-3 text-small">
          {rows.map(([key, value]) => (
            <div key={key} className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{t(key)}</dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(value))} />
              </dd>
            </div>
          ))}
          {breakdown.tax === "0" ? null : (
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">
                {t("core.invoice.tax_percent", { rate: fmt.number(breakdown.taxRate) })}
              </dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(breakdown.tax))} />
              </dd>
            </div>
          )}
          <div className="col-span-2 flex items-baseline justify-between gap-2 border-t pt-2">
            <dt className="font-semibold">{t("gold.counter.due")}</dt>
            <dd>
              <Amount
                value={fmt.amount(iqdOf(breakdown.due))}
                unit={fmt.currency(baseUnit())}
                className="text-h2 font-bold"
              />
            </dd>
          </div>
        </dl>
        {METHODS.map((m) => (
          <div key={m} className="grid grid-cols-[8rem_1fr_auto] items-center gap-3">
            <Label htmlFor={`${id}-${m}`}>{t(`gold.counter.pay.${m}`)}</Label>
            <div className="flex flex-col gap-1">
              <NumberInput
                id={`${id}-${m}`}
                autoFocus={m === focus}
                dir="ltr"
                inputMode="decimal"
                spreadsheet="money"
                example={t("gold.example.amount")}
                className="h-11 text-h3 tabular-nums"
                value={tenders[m]}
                aria-invalid={tenderErrors.includes(m) ? true : undefined}
                data-testid={m === "cash" ? "counter-paid" : `counter-paid-${m}`}
                onFocus={() => {
                  current.current = m;
                }}
                onValueChange={(v) => onChange({ ...tenders, [m]: v })}
              />
              {tenderErrors.includes(m) ? (
                <span role="alert" className="text-small text-destructive" data-testid={`counter-paid-error-${m}`}>
                  {t("gold.validation.number")}
                </span>
              ) : null}
            </div>
            <AccountPick
              accounts={accounts.filter((a) => a.kind === (m === "cash" ? "cash" : "bank"))}
              value={picks[m]}
              onChange={(v) => onPick(m, v)}
              label={t("gold.counter.pay_account", { method: t(`gold.counter.pay.${m}`) })}
              testId={`counter-account-${m}`}
            />
          </div>
        ))}
        {fxAccounts.length > 0 ? (
          <div className="grid grid-cols-[8rem_1fr_auto] items-center gap-3">
            <Label htmlFor={`${id}-fx`}>{t("gold.counter.pay.fx")}</Label>
            <div className="flex flex-col gap-1">
              <NumberInput
                id={`${id}-fx`}
                dir="ltr"
                inputMode="decimal"
                spreadsheet="money"
                example={t("gold.example.amount")}
                className="h-11 text-h3 tabular-nums"
                value={fx.amount}
                aria-invalid={fx.amount.trim() !== "" && fxBase === null ? true : undefined}
                data-testid="counter-paid-fx"
                onValueChange={(v) => onFx({ ...fx, amount: v })}
              />
              {fx.amount.trim() === "" ? null : fxBase === null ? (
                <span className="text-small text-warning">{t("gold.counter.fx_no_rate")}</span>
              ) : (
                <span className="text-small text-muted-foreground">
                  {t("gold.counter.fx_equiv", { amount: fmt.amount(iqdOf(fxBase)) })}
                </span>
              )}
            </div>
            <SearchSelect
              label={t("gold.counter.pay_account", { method: t("gold.counter.pay.fx") })}
              value={fx.account || (fxAccounts[0]?.id ?? "")}
              onChange={(v) => onFx({ ...fx, account: v })}
              options={fxAccounts.map((a) => ({ value: a.id, label: `${a.name} (${a.balance.unit})` }))}
              empty={t("gold.common.no_match")}
              testId="counter-account-fx"
            />
          </div>
        ) : null}
        <Button
          type="button"
          variant="link"
          size="sm"
          className="self-end"
          onClick={payFull}
          data-testid="counter-pay-full"
        >
          {t("gold.counter.pay_full")}
        </Button>
        <dl className="flex flex-col gap-1 text-small">
          <div
            className={
              owes ? "flex justify-between gap-2 text-warning" : "flex justify-between gap-2 text-muted-foreground"
            }
          >
            <dt>{t(onAccount ? "gold.counter.on_account" : "gold.counter.remaining")}</dt>
            <dd className="flex gap-3">
              <Amount value={fmt.amount(iqdOf(owes ? rest : "0"))} />
              <span className="tabular-nums">{g.grams(restGrams)}</span>
            </dd>
          </div>
          <div className="flex justify-between gap-2 text-muted-foreground">
            <dt>{t("gold.counter.change")}</dt>
            <dd>
              <Amount value={fmt.amount(iqdOf(change))} tone={change === "0" ? "neutral" : "profit"} />
            </dd>
          </div>
          {onAccount && over !== "0" ? (
            <div className="flex items-center justify-between gap-2">
              <dt>{t(credited ? "gold.counter.excess_to_account" : "gold.counter.excess_hand_back")}</dt>
              <dd className="flex items-center gap-3">
                {credited ? <Amount value={fmt.amount(iqdOf(over))} tone="profit" /> : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onHandBack(!handBack)}
                  data-testid="counter-excess"
                >
                  {t(credited ? "gold.counter.excess_give_change" : "gold.counter.excess_keep")}
                </Button>
              </dd>
            </div>
          ) : null}
        </dl>
        <DialogFooter>
          <Button
            type="button"
            size="lg"
            className="min-h-12"
            disabled={busy || tenderErrors.length > 0}
            onClick={onPost}
            data-testid="counter-complete"
          >
            {t("gold.counter.post_print")}
            <Kbd className="ms-auto">{KEYS.complete.label}</Kbd>
          </Button>
        </DialogFooter>
      </form>
    </Sheet>
  );
}

/** Picks the box or bank a tender lands in; hidden when there is nothing to choose. */
function AccountPick({
  accounts,
  value,
  onChange,
  label,
  testId,
}: {
  accounts: readonly MoneyAccount[];
  value: string;
  onChange: (value: string) => void;
  label: string;
  testId: string;
}) {
  const t = useT();
  if (accounts.length < 2) return <span />;
  return (
    <SearchSelect
      label={label}
      value={value}
      onChange={onChange}
      options={[
        { value: "", label: t("gold.counter.default_account") },
        ...accounts.map((a) => ({ value: a.id, label: a.name })),
      ]}
      empty={t("gold.common.no_match")}
      testId={testId}
    />
  );
}

export function RecallDialog({
  held,
  onRecall,
  onDrop,
  onClose,
}: {
  held: readonly Held[];
  onRecall: (held: Held) => void;
  onDrop: (id: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  return (
    <Sheet
      title={t("gold.counter.recall")}
      description={t("gold.counter.held_hint")}
      onClose={onClose}
      testId="counter-recall"
    >
      {held.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("gold.counter.held_none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {held.map((h, n) => (
            <li key={h.id} className="flex items-center gap-2">
              <Button
                variant="outline"
                className="min-h-11 flex-1 justify-between gap-3"
                autoFocus={n === 0}
                onClick={() => onRecall(h)}
              >
                <span className="truncate">{h.lines.map((l) => l.name).join(" / ") || t("gold.counter.trade_in")}</span>
                <bdi dir="ltr" className="text-caption text-muted-foreground tabular-nums">
                  {fmt.number(String(new Date(h.at).getHours()))}:
                  {fmt.number(String(new Date(h.at).getMinutes()).padStart(2, "0"))}
                </bdi>
              </Button>
              <Button
                variant="ghost"
                size="icon-lg"
                aria-label={t("gold.counter.held_drop")}
                onClick={() => onDrop(h.id)}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

export interface ReceiptData {
  number: string;
  customer: string;
  lines: { name: string; weight: string; karat: Karat | null; fineness?: string; total: string }[];
  trades: readonly Trade[];
  tax: string;
  /** The invoice discount taken off after VAT. */
  discount: string;
  due: string;
  paid: string;
}

/** Printed copy of the last sale (F12 reprints). */
export function Receipt({ data }: { data: ReceiptData }) {
  const locale = useLocale();
  return (
    <PrintPortal>
      <div dir={dirOf(locale)} className="p-4">
        <ReceiptBody data={data} />
      </div>
    </PrintPortal>
  );
}

/** The receipt shown right after a sale is posted; printing is the cashier's choice. */
export function ReceiptPreview({
  data,
  onPrint,
  onClose,
}: {
  data: ReceiptData;
  onPrint: () => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <Sheet title={t("gold.counter.receipt_title")} onClose={onClose} testId="counter-receipt">
      <ReceiptBody data={data} />
      <div className="flex gap-2">
        <Button className="min-h-11 flex-1" onClick={onPrint} data-testid="counter-receipt-print">
          {t("gold.counter.print")}
        </Button>
        <Button variant="outline" className="min-h-11 flex-1" onClick={onClose}>
          {t("kit.close")}
        </Button>
      </div>
    </Sheet>
  );
}

function ReceiptBody({ data }: { data: ReceiptData }) {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  return (
    <>
      <div className="flex flex-col gap-2 text-small">
        <h1 className="text-h3 font-bold">{t("gold.counter.done", { number: data.number })}</h1>
        <p>{data.customer}</p>
        <table className="w-full border-collapse">
          <tbody>
            {data.lines.map((l, n) => (
              <tr key={`${l.name}-${n}`} className="border-b">
                <td>{l.name}</td>
                <td>{l.karat ? g.karat(l.karat) : `${l.fineness ?? ""}‰`}</td>
                <td>{g.grams(l.weight)}</td>
                <td className="text-end">{fmt.amount(iqdOf(l.total))}</td>
              </tr>
            ))}
            {data.trades.map((x, n) => (
              <tr key={`trade-${n}`} className="border-b">
                <td>{t("gold.counter.trade_in")}</td>
                <td>{g.karat(x.karat)}</td>
                <td>{g.grams(x.weight)}</td>
                <td className="text-end">
                  <bdi dir="ltr">-{fmt.amount(iqdOf(x.value))}</bdi>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.tax === "0" ? null : (
          <p>
            {t("gold.counter.tax")}: {fmt.amount(iqdOf(data.tax))}
          </p>
        )}
        {data.discount === "0" ? null : (
          <p>
            {t("gold.counter.invoice_discount")}: {fmt.amount(iqdOf(data.discount))}
          </p>
        )}
        <p className="font-bold">
          {t("gold.counter.due")}: {fmt.amount(iqdOf(data.due))} {fmt.currency(baseUnit())}
        </p>
        <p>
          {t("gold.counter.paid")}: {fmt.amount(iqdOf(data.paid))}
        </p>
      </div>
    </>
  );
}
