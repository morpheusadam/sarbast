import { decAdd, decMul, decStr, intStr, parseUserDecimal } from "@sarbast/client-core";
import type { MakingCharge } from "@sarbast/client-gold";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, QueryState, useToast } from "@sarbast/ui-kit";
import { Calculator, Plus } from "lucide-react";
import { useState } from "react";
import { typed } from "./coins";
import { toGrams, toMinor, useGoldErrorText, useGoldMutation, useGoldQuery, useRefKarat } from "./lib";
import { priceOf } from "./pricing";
import { FormDialog, LookupField, TextField } from "./ui";
import { PickField } from "./pick-field";

/**
 * The wage a rule gives one piece, as the text of the wage box (IQD has no decimals).
 * A percent rule needs the weight and today's sell price of the karat; `null` until both are known.
 */
export function wageFrom(
  rule: MakingCharge,
  weight: string,
  sellPerGram: string | undefined,
): { wage_mode: "per_gram" | "fixed"; wage: string } | null {
  const factor = decMul(decAdd("100", rule.adjust_percent), "0.01", 4);
  if (rule.basis !== "percent") return { wage_mode: rule.basis, wage: decMul(rule.amount_minor, factor, 0) };
  const grams = parseUserDecimal(weight);
  if (grams === null || sellPerGram === undefined) return null;
  const value = decMul(grams, sellPerGram, 3);
  return { wage_mode: "fixed", wage: decMul(decMul(decMul(value, rule.percent, 5), "0.01", 7), factor, 0) };
}

type RulePreset = { basis: "per_gram" | "fixed"; amount: string };

function RuleDialog({
  rule,
  onClose,
  preset,
}: {
  rule: MakingCharge | null;
  onClose: () => void;
  preset?: RulePreset | undefined;
}) {
  const t = useT();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.making.save");
  const [code, setCode] = useState(rule?.code ?? "");
  const [name, setName] = useState(rule?.name ?? "");
  const [basis, setBasis] = useState<MakingCharge["basis"]>(rule?.basis ?? preset?.basis ?? "per_gram");
  const [amount, setAmount] = useState(rule && rule.amount_minor !== "0" ? rule.amount_minor : (preset?.amount ?? ""));
  const [workKind, setWorkKind] = useState(rule?.work_kind ?? "");
  const [taxCode, setTaxCode] = useState(rule?.tax_code ?? "");
  const [maker, setMaker] = useState(rule?.maker ?? "");
  const [fixedWeight, setFixedWeight] = useState(rule?.fixed_weight ?? "");
  const [saleWage, setSaleWage] = useState(
    rule?.sale_wage_minor && rule.sale_wage_minor !== "0" ? rule.sale_wage_minor : "",
  );
  const [hidden, setHidden] = useState(rule?.hidden ? "yes" : "no");
  const [percent, setPercent] = useState(rule && rule.basis === "percent" ? rule.percent : "");
  const [adjust, setAdjust] = useState(rule && rule.adjust_percent !== "0" ? rule.adjust_percent : "");
  const [note, setNote] = useState(rule?.note ?? "");
  const [tried, setTried] = useState(false);

  const isPercent = basis === "percent";
  const amountMinor = amount.trim() ? toMinor(amount) : null;
  const pct = parseUserDecimal(percent);
  const adj = adjust.trim() ? parseUserDecimal(adjust) : "0";
  const badValue = isPercent
    ? pct === null || pct.startsWith("-")
    : amountMinor === null || amountMinor.startsWith("-");
  const required = t("gold.validation.required");
  const fixedGrams = fixedWeight.trim() ? toGrams(fixedWeight) : null;
  const saleMinor = saleWage.trim() ? toMinor(saleWage) : null;
  const badExtra =
    (fixedWeight.trim() !== "" && (fixedGrams === null || fixedGrams.startsWith("-"))) ||
    (saleWage.trim() !== "" && (saleMinor === null || saleMinor.startsWith("-")));
  const submit = () => {
    setTried(true);
    if (!code.trim() || !name.trim() || badValue || adj === null || badExtra) return;
    save.mutate(
      {
        ...(rule ? { id: rule.id } : {}),
        code: code.trim(),
        name: name.trim(),
        basis,
        amount_minor: isPercent ? intStr("0") : amountMinor!,
        percent: decStr(isPercent ? pct! : "0"),
        adjust_percent: decStr(adj),
        note: note.trim(),
        work_kind: workKind.trim(),
        tax_code: taxCode.trim(),
        maker: maker.trim(),
        ...(fixedGrams ? { fixed_weight: decStr(fixedGrams) } : {}),
        ...(saleMinor ? { sale_wage_minor: saleMinor } : {}),
        hidden: hidden === "yes",
      },
      { onSuccess: onClose },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(rule ? "gold.making.edit" : "gold.making.add")}
      submitLabel={t("gold.pmast.save_f6")}
      pending={save.isPending}
      onSubmit={submit}
      testId="making-edit"
    >
      <div className="grid gap-3 md:grid-cols-2">
        <TextField
          label={t("gold.making.code")}
          value={code}
          onChange={setCode}
          error={tried && !code.trim() ? required : null}
          required
          testId="making-code"
          example={t("gold.example.code")}
          autoFocus
        />
        <TextField
          label={t("gold.making.name")}
          value={name}
          onChange={setName}
          error={tried && !name.trim() ? required : null}
          required
          testId="making-name"
          example={t("gold.example.name")}
        />
        <LookupField
          label={t("gold.making.basis")}
          value={basis}
          onChange={(v) => setBasis(v as MakingCharge["basis"])}
          options={(["per_gram", "fixed", "percent"] as const).map((b) => ({
            value: b,
            label: t(`gold.making.basis.${b}`),
          }))}
        />
        <TextField
          example={t("gold.example.percent")}
          label={t(isPercent ? "gold.making.percent" : "gold.making.amount")}
          value={isPercent ? percent : amount}
          onChange={isPercent ? setPercent : setAmount}
          error={tried && badValue ? t("gold.validation.number") : null}
          dir="ltr"
          inputMode="decimal"
          entry={isPercent ? "percent" : "money"}
          required
          testId="making-value"
        />
        <TextField
          label={t("gold.making.adjust")}
          value={adjust}
          onChange={setAdjust}
          error={tried && adj === null ? t("gold.validation.number") : null}
          dir="ltr"
          inputMode="decimal"
          entry="percent"
          example={t("gold.example.percent")}
        />
        <TextField label={t("gold.making.note")} value={note} onChange={setNote} example={t("gold.example.note")} />
        <TextField
          example={t("gold.example.wage")}
          label={t("gold.pmast.making.work_kind")}
          value={workKind}
          onChange={setWorkKind}
          testId="making-work-kind"
        />
        <TextField
          label={t("gold.pmast.making.tax_code")}
          value={taxCode}
          onChange={setTaxCode}
          dir="ltr"
          testId="making-tax-code"
          example={t("gold.example.code")}
        />
        <TextField
          label={t("gold.pmast.making.maker")}
          value={maker}
          onChange={setMaker}
          testId="making-maker"
          example={t("gold.example.name")}
        />
        <TextField
          example={t("gold.example.weight")}
          label={t("gold.pmast.making.fixed_weight")}
          weigh
          value={fixedWeight}
          onChange={setFixedWeight}
          dir="ltr"
          inputMode="decimal"
          entry="weight"
          error={
            tried && fixedWeight.trim() && (fixedGrams === null || fixedGrams.startsWith("-"))
              ? t("gold.validation.number")
              : null
          }
          testId="making-fixed-weight"
        />
        <TextField
          label={t("gold.pmast.making.sale_wage")}
          value={saleWage}
          onChange={setSaleWage}
          dir="ltr"
          inputMode="decimal"
          error={
            tried && saleWage.trim() && (saleMinor === null || saleMinor.startsWith("-"))
              ? t("gold.validation.number")
              : null
          }
          testId="making-sale-wage"
          entry="money"
          example={t("gold.example.amount")}
        />
        <LookupField
          label={t("gold.coin.visibility")}
          value={hidden}
          onChange={setHidden}
          options={[
            { value: "no", label: t("gold.coin.shown") },
            { value: "yes", label: t("gold.coin.hidden") },
          ]}
          testId="making-hidden"
        />
      </div>
      {save.error ? (
        <p role="alert" className="text-small text-destructive">
          {errorText(save.error)}
        </p>
      ) : null}
    </FormDialog>
  );
}

const PRICING_FIELDS = [
  { key: "workWeight", label: "gold.pmast.pricing.work_weight", weigh: true },
  { key: "stoneWeight", label: "gold.pmast.pricing.stone_weight", weigh: true },
  { key: "baseWage", label: "gold.pmast.pricing.base_wage", weigh: false },
  { key: "metalPrice", label: "gold.pmast.pricing.metal_price", weigh: false },
  { key: "goldPercent", label: "gold.pmast.pricing.gold_percent", weigh: false },
  { key: "platingWage", label: "gold.pmast.pricing.plating_wage", weigh: false },
  { key: "stonePrice", label: "gold.pmast.pricing.stone_price", weigh: false },
  { key: "profitGold", label: "gold.pmast.pricing.profit_gold", weigh: false },
  { key: "profitWage", label: "gold.pmast.pricing.profit_wage", weigh: false },
  { key: "profitStone", label: "gold.pmast.pricing.profit_stone", weigh: false },
  { key: "profitTotal", label: "gold.pmast.pricing.profit_total", weigh: false },
] as const;

/** Tahesab TJ_VORUD: work out the sale wage of a piece from weights, wage, metal price and profit percents. */
function PricingDialog({ onClose, onMakeRule }: { onClose: () => void; onMakeRule: (preset: RulePreset) => void }) {
  const t = useT();
  const fmt = useFormat();
  const refKarat = useRefKarat();
  const rate = useGoldQuery("gold.rate.today", {});
  const sellMinor = rate.data?.karats.find((k) => k.karat === refKarat)?.sell.minor;
  const [f, setF] = useState({
    workWeight: "",
    stoneWeight: "",
    baseWage: "",
    metalPrice: "",
    goldPercent: "100",
    profitTotal: "",
    profitGold: "",
    profitWage: "",
    profitStone: "",
    stonePrice: "",
    platingWage: "",
  });
  const [metalTouched, setMetalTouched] = useState(false);
  const [ignoreStone, setIgnoreStone] = useState("no");
  const [round, setRound] = useState("0");
  const set = (k: keyof typeof f) => (v: string) => {
    if (k === "metalPrice") setMetalTouched(true);
    setF((old) => ({ ...old, [k]: v }));
  };
  const metalPrice = metalTouched || !sellMinor ? f.metalPrice : typed(sellMinor);
  const result = priceOf({
    ...f,
    metalPrice,
    ignoreStoneWeight: ignoreStone === "yes",
    roundDigits: round === "3" ? 3 : round === "4" ? 4 : 0,
  });
  const field = (k: keyof typeof f, label: string, extra?: { weigh?: boolean }, first?: boolean) => (
    <TextField
      example={t("gold.example.weight")}
      key={k}
      label={label}
      value={k === "metalPrice" ? metalPrice : f[k]}
      onChange={set(k)}
      dir="ltr"
      inputMode="decimal"
      entry={extra?.weigh ? "weight" : /Percent|profit/i.test(k) ? "percent" : "money"}
      autoFocus={first}
      weigh={extra?.weigh ?? false}
      testId={`pricing-${k}`}
    />
  );
  const row = (label: string, value: string, strong = false) => (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "font-semibold tabular-nums" : "tabular-nums"}>
        <bdi dir="ltr">{fmt.number(value)}</bdi>
      </dd>
    </div>
  );

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("gold.pmast.pricing.title")}
      submitLabel={t("gold.pmast.pricing.make_rule")}
      onSubmit={() => {
        if (result) onMakeRule({ basis: "per_gram", amount: result.saleWagePerGram });
      }}
      wide
      testId="pricing-dialog"
    >
      <div className="grid gap-3 md:grid-cols-3">
        {PRICING_FIELDS.map((x, i) => field(x.key, t(x.label), x.weigh ? { weigh: true } : undefined, i === 0))}
        <PickField
          label={t("gold.pmast.pricing.no_stone_weight")}
          value={ignoreStone}
          onChange={setIgnoreStone}
          options={[
            { value: "no", label: t("gold.sheet.no") },
            { value: "yes", label: t("gold.sheet.yes") },
          ]}
          testId="pricing-ignore"
          autoFocus
        />
        <LookupField
          label={t("gold.pmast.pricing.round")}
          value={round}
          onChange={setRound}
          options={(["0", "3", "4"] as const).map((r) => ({
            value: r,
            label: t(r === "0" ? "gold.pmast.pricing.round.none" : `gold.pmast.pricing.round.${r}`),
          }))}
          testId="pricing-round"
        />
      </div>
      {result ? (
        <dl className="flex flex-col gap-1 rounded-lg border bg-muted/30 p-3" data-testid="pricing-result">
          <h3 className="font-medium">{t("gold.pmast.pricing.result")}</h3>
          {row(t("gold.pmast.pricing.net_weight"), result.netWeight)}
          {row(t("gold.pmast.pricing.gold_weight"), result.goldWeight)}
          {row(t("gold.pmast.pricing.gold_value"), result.goldValue)}
          {row(t("gold.pmast.pricing.wage_total"), result.wageTotal)}
          {row(t("gold.pmast.pricing.stone_total"), result.stoneTotal)}
          {row(t("gold.pmast.pricing.sale_wage"), result.saleWage, true)}
          {row(t("gold.pmast.pricing.sale_wage_gram"), result.saleWagePerGram, true)}
        </dl>
      ) : null}
    </FormDialog>
  );
}

/** The shop's making-charge rules; one is picked while tagging a piece. */
export function MakingDialog({
  onClose,
  start = "list",
}: {
  onClose: () => void;
  /** Which part opens first: the rule list, the multi-tag pricing sheet or a new rule (the wage formula). */
  start?: "list" | "pricing" | "rule";
}) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.making.list", {});
  const remove = useGoldMutation("gold.making.delete");
  const [editing, setEditing] = useState<{ rule: MakingCharge | null; preset?: RulePreset } | null>(
    start === "rule" ? { rule: null } : null,
  );
  const [pricing, setPricing] = useState(start === "pricing");
  const rules = list.data ?? [];

  if (editing) return <RuleDialog rule={editing.rule} preset={editing.preset} onClose={() => setEditing(null)} />;
  if (pricing)
    return (
      <PricingDialog
        onClose={() => setPricing(false)}
        onMakeRule={(preset) => {
          setPricing(false);
          setEditing({ rule: null, preset });
        }}
      />
    );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")} data-testid="making">
        <DialogHeader>
          <DialogTitle>{t("gold.making.title")}</DialogTitle>
        </DialogHeader>
        <QueryState
          pending={list.isPending}
          error={list.error ? errorText(list.error) : null}
          onRetry={() => list.refetch()}
        >
          {rules.length === 0 ? <p className="text-muted-foreground">{t("gold.making.empty")}</p> : null}
          <ul className="flex flex-col divide-y">
            {rules.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                <bdi dir="ltr">{r.code}</bdi>
                <span className="font-medium">{r.name}</span>
                <span className="text-muted-foreground">{t(`gold.making.basis.${r.basis}`)}</span>
                <bdi dir="ltr">{r.basis === "percent" ? `${r.percent}%` : r.amount_minor}</bdi>
                <span className="ms-auto flex gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setEditing({ rule: r })}>
                    {t("gold.making.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={remove.isPending}
                    onClick={() =>
                      remove.mutate({ id: r.id }, { onError: (e) => toast.add({ title: errorText(e), type: "error" }) })
                    }
                  >
                    {t("gold.making.delete")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </QueryState>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => setEditing({ rule: null })} data-testid="making-add">
            <Plus aria-hidden />
            {t("gold.making.add")}
          </Button>
          <Button type="button" variant="outline" onClick={() => setPricing(true)} data-testid="making-pricing">
            <Calculator aria-hidden />
            {t("gold.pmast.pricing.open")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
