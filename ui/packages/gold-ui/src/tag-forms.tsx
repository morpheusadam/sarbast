import {
  decAdd,
  decCmp,
  decMul,
  decStr,
  decSub,
  parseUserDecimal,
  toUserDecimal,
  type IntStr,
} from "@sarbast/client-core";
import type { GoldTag, GoldTagInput, GoldTagMetal, Karat } from "@sarbast/client-gold";
import { useT } from "@sarbast/i18n";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  matchKey,
  PhotoField,
  useToast,
} from "@sarbast/ui-kit";
import { Plus, Trash2 } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import {
  KARATS,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  useListNames,
  usePartyOptions,
} from "./lib";
import { GoldBalanceFooter } from "./balance-footer";
import { LabelDialog } from "./labels";
import { wageFrom } from "./making";
import { FormDialog, LookupField, TextField } from "./ui";

interface Draft {
  key: number;
  tag: string;
  name: string;
  category: string;
  karat: string;
  weight: string;
  wage_mode: GoldTag["wage_mode"];
  wage: string;
  stone: string;
  kind: NonNullable<GoldTag["kind"]>;
  colour: string;
  size: string;
  showcase: string;
  section: string;
  maker: string;
  wage_percent: string;
  cost: string;
  stone_weight: string;
  /** The typed weight includes the stones, which are taken off before saving. */
  gross: boolean;
  base_code: string;
  /** Pieces the tag stands for; empty = one, unless the setting forces it. */
  count: string;
  /** The making-charge rule that fills the wage; "" when typed by hand. */
  making: string;
  /** Identity card (Tahesab TKAR_PIC). */
  base_name: string;
  sale_code: string;
  note: string;
  metal: GoldTagMetal;
  base_weight: string;
  gold_pct_sale: string;
  gold_pct_base: string;
  factor: string;
  printed_price: string;
  base_wage: string;
}

const blank = (key: number, from?: Draft): Draft => ({
  key,
  tag: "",
  name: from?.name ?? "",
  category: from?.category ?? "",
  karat: from?.karat ?? "18",
  weight: "",
  wage_mode: from?.wage_mode ?? "per_gram",
  wage: from?.wage ?? "",
  stone: "",
  kind: from?.kind ?? "plain",
  colour: from?.colour ?? "",
  size: "",
  showcase: from?.showcase ?? "",
  section: from?.section ?? "",
  maker: from?.maker ?? "",
  wage_percent: from?.wage_percent ?? "",
  cost: from?.cost ?? "",
  stone_weight: "",
  gross: from?.gross ?? false,
  base_code: from?.base_code ?? "",
  count: "",
  making: from?.making ?? "",
  base_name: from?.base_name ?? "",
  sale_code: "",
  note: "",
  metal: from?.metal ?? "gold",
  base_weight: "",
  gold_pct_sale: from?.gold_pct_sale ?? "",
  gold_pct_base: from?.gold_pct_base ?? "",
  factor: from?.factor ?? "",
  printed_price: "",
  base_wage: from?.base_wage ?? "",
});

/** An empty number box is zero; `null` when it is not a number or below zero. */
function amountOrZero(text: string) {
  if (!text.trim()) return toGrams("0");
  const value = parseUserDecimal(text) === null ? null : toGrams(text);
  return value === null || value.startsWith("-") ? null : value;
}

/** Net weight of the piece: the typed weight, less the stones when it includes them. */
function netWeight(d: Draft) {
  const weight = toGrams(d.weight);
  const stones = amountOrZero(d.stone_weight);
  if (weight === null || stones === null || parseUserDecimal(d.weight) === null) return null;
  return d.gross ? (decSub(weight, stones) as typeof weight) : weight;
}

/** A stone weight that is not below the piece weight is almost surely a typing slip (TP-238). */
function stoneHeavy(d: Draft) {
  const weight = toGrams(d.weight);
  const stones = amountOrZero(d.stone_weight);
  if (weight === null || stones === null || parseUserDecimal(d.weight) === null) return false;
  return decCmp(stones, "0") > 0 && decCmp(stones, weight) >= 0;
}

export const TAG_KINDS = ["plain", "stones", "jewel"] as const;

/** An empty money box is zero; anything else must be a non-negative amount. */
function money(text: string) {
  const minor = text.trim() ? toMinor(text) : toMinor("0");
  return minor === null || minor.startsWith("-") ? null : minor;
}

/** With the made-goods option "multiply weight by count" a new tag's typed weights are per piece. */
function toInput(d: Draft, forceCount = false, multiply = false, addGold = false): GoldTagInput | null {
  const per = netWeight(d);
  const percent = d.wage_mode === "percent";
  const wage_minor = money(percent ? "" : d.wage);
  const stone_minor = money(d.stone);
  const cost_minor = money(d.cost);
  const wage_percent = amountOrZero(percent ? d.wage_percent : "");
  const stone_each = amountOrZero(d.stone_weight);
  const pieces = multiply && /^[1-9][0-9]*$/.test(d.count.trim()) ? d.count.trim() : "1";
  const base = per === null ? null : (decMul(per, pieces, 3) as typeof per);
  // option "add gold percent to weight": a percent wage is paid in gold, so it joins the weight and the money wage is zero
  const inGold = addGold && percent && wage_percent !== null && decCmp(wage_percent, "0") > 0;
  const weight =
    base === null || wage_percent === null || !inGold
      ? base
      : (decAdd(base, decMul(decMul(base, wage_percent, 5), "0.01", 3)) as typeof base);
  const stone_weight = stone_each === null ? null : (decMul(stone_each, pieces, 3) as typeof stone_each);
  if (!d.name.trim() || weight === null || decCmp(weight, "0") <= 0) return null;
  if (wage_minor === null || stone_minor === null || cost_minor === null) return null;
  if (wage_percent === null || stone_weight === null) return null;
  const count = Number(d.count.trim());
  if (d.count.trim() ? !Number.isInteger(count) || count < 1 : forceCount) return null;
  const base_weight = amountOrZero(d.base_weight);
  const gold_pct_sale = amountOrZero(d.gold_pct_sale);
  const gold_pct_base = amountOrZero(d.gold_pct_base);
  const factor = amountOrZero(d.factor);
  const printed_price_minor = money(d.printed_price);
  const base_wage_minor = money(d.base_wage);
  if (base_weight === null || gold_pct_sale === null || gold_pct_base === null || factor === null) return null;
  if (printed_price_minor === null || base_wage_minor === null) return null;
  return {
    base_name: d.base_name.trim(),
    sale_code: d.sale_code.trim(),
    note: d.note.trim(),
    metal: d.metal,
    base_weight,
    gold_pct_sale,
    gold_pct_base,
    factor,
    printed_price_minor,
    base_wage_minor,
    ...(d.count.trim() ? { count } : {}),
    ...(d.tag.trim() ? { tag: d.tag.trim() } : {}),
    name: d.name.trim(),
    category: d.category.trim(),
    karat: Number(d.karat) as Karat,
    weight,
    wage_mode: inGold ? "fixed" : d.wage_mode,
    wage_minor,
    stone_minor,
    kind: d.kind,
    colour: d.colour.trim(),
    size: d.size.trim(),
    showcase: d.showcase.trim(),
    section: d.section.trim(),
    maker: d.maker.trim(),
    wage_percent: inGold ? ("0" as typeof wage_percent) : wage_percent,
    cost_minor,
    stone_weight,
    base_code: d.base_code.trim(),
  };
}

function PieceFields({
  draft,
  set,
  showErrors,
  withTag,
  autoFocus,
  expanded = false,
}: {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  showErrors: boolean;
  withTag: boolean;
  autoFocus?: boolean;
  /** Open the identity-card details group (the edit dialog does). */
  expanded?: boolean;
}) {
  const t = useT();
  const madeNames = useListNames("made_name");
  const colours = useListNames("colour");
  const sizes = useListNames("ring_size");
  const showcases = useListNames("showcase");
  const g = useGoldFormat();
  const madeOpts = useGoldQuery("gold.settings.get", {}).data?.made_goods;
  const forceCount = madeOpts?.force_count === true;
  const stoneMissing = madeOpts?.has_stones === true && !(decCmp(amountOrZero(draft.stone_weight) ?? "0", "0") > 0);
  const weight = netWeight(draft);
  const tags = useGoldQuery("gold.tag.list", {}).data ?? [];
  const codeMissing = madeOpts?.has_code === true && !draft.base_code.trim();
  const baseCodes = [...new Set(tags.map((x) => x.base_code).filter((c): c is string => !!c))];
  /** A known base code brings its design: name, karat, charges and looks. */
  const pickBase = (base_code: string) => {
    const model = tags.findLast((x) => x.base_code === base_code.trim());
    if (!model || draft.name.trim()) return set({ base_code });
    set({
      base_code,
      name: model.name,
      category: model.category,
      karat: String(model.karat),
      kind: model.kind ?? "plain",
      colour: model.colour ?? "",
      maker: model.maker ?? "",
      wage_mode: model.wage_mode,
      wage: model.wage.minor === "0" ? "" : model.wage.minor,
      wage_percent: model.wage_mode === "percent" ? toUserDecimal(model.wage_percent ?? "0") : "",
      stone: model.stone.minor === "0" ? "" : model.stone.minor,
    });
  };
  const rules = useGoldQuery("gold.making.list", {}).data ?? [];
  const rates = useGoldQuery("gold.rate.today", {}).data?.karats ?? [];
  /** Keeps the wage of a rule right when the rule, karat or weight changes. */
  const change = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    const rule = rules.find((r) => r.id === next.making);
    const sell = rates.find((r) => r.karat === Number(next.karat))?.sell.minor;
    set({ ...patch, ...(rule ? wageFrom(rule, next.weight, sell) : null) });
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <TextField
          label={t("gold.tags.name")}
          value={draft.name}
          onChange={(name) => set({ name })}
          error={showErrors && !draft.name.trim() ? t("gold.validation.required") : null}
          required
          autoFocus={autoFocus}
          testId="tag-name"
          suggestions={madeNames}
          example={t("gold.example.name")}
        />
        <TextField
          example={t("gold.example.code")}
          label={t("gold.tags.category")}
          value={draft.category}
          onChange={(category) => set({ category })}
        />
        <LookupField
          example={t("gold.example.ayar")}
          label={t("gold.tags.karat")}
          value={draft.karat}
          onChange={(karat) => change({ karat })}
          options={KARATS.map((k) => ({ value: String(k), label: g.karat(k) }))}
        />
        <LookupField
          label={t("gold.ptags.metal")}
          value={draft.metal}
          onChange={(metal) => set({ metal: metal as GoldTagMetal })}
          options={(["gold", "platinum", "silver"] as const).map((m) => ({
            value: m,
            label: t(`gold.ptags.metal.${m}`),
          }))}
          testId="tag-metal"
        />
        <TextField
          example={t("gold.example.weight")}
          label={t("gold.tags.weight")}
          weigh
          value={draft.weight}
          onChange={(w) => change({ weight: w })}
          error={showErrors && (weight === null || decCmp(weight, "0") <= 0) ? t("gold.validation.positive") : null}
          required
          dir="ltr"
          inputMode="decimal"
          entry="weight"
          testId="tag-weight"
        />
        {rules.length > 0 ? (
          <LookupField
            label={t("gold.making.apply")}
            value={draft.making}
            onChange={(making) => change({ making })}
            options={[
              { value: "", label: t("gold.making.manual") },
              ...rules.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` })),
            ]}
            testId="tag-making"
          />
        ) : null}
        <LookupField
          label={t("gold.tags.wage_mode")}
          value={draft.wage_mode}
          onChange={(m) => set({ wage_mode: m as GoldTag["wage_mode"], making: "" })}
          options={[
            { value: "per_gram", label: t("gold.tags.wage_per_gram") },
            { value: "fixed", label: t("gold.tags.wage_fixed") },
            { value: "percent", label: t("gold.tags.wage_percent") },
          ]}
          testId="tag-wage-mode"
        />
        {draft.wage_mode === "percent" ? (
          <TextField
            example={t("gold.example.percent")}
            label={t("gold.tags.percent")}
            value={draft.wage_percent}
            onChange={(wage_percent) => set({ wage_percent, making: "" })}
            error={showErrors && amountOrZero(draft.wage_percent) === null ? t("gold.validation.number") : null}
            dir="ltr"
            inputMode="decimal"
            entry="percent"
            testId="tag-percent"
          />
        ) : (
          <TextField
            example={t("gold.example.wage")}
            label={t("gold.tags.wage")}
            value={draft.wage}
            onChange={(wage) => set({ wage, making: "" })}
            error={showErrors && money(draft.wage) === null ? t("gold.validation.number") : null}
            dir="ltr"
            inputMode="decimal"
            entry="money"
          />
        )}
        {draft.wage_mode === "percent" ? (
          <Button
            variant="ghost"
            data-testid="tag-percent-to-money"
            onClick={() => {
              const grams = toGrams(draft.weight);
              const sell = rates.find((r) => r.karat === Number(draft.karat))?.sell.minor;
              const pct = parseUserDecimal(draft.wage_percent);
              if (grams === null || sell === undefined || pct === null) return;
              const value = decMul(grams, sell, 3);
              set({ wage_mode: "fixed", wage_percent: "", making: "", wage: decMul(decMul(value, pct, 5), "0.01", 0) });
            }}
          >
            {t("gold.tags.wage_to_money")}
          </Button>
        ) : null}
        <TextField
          label={t("gold.tags.cost")}
          value={draft.cost}
          onChange={(cost) => set({ cost })}
          error={showErrors && money(draft.cost) === null ? t("gold.validation.number") : null}
          dir="ltr"
          inputMode="decimal"
          entry="money"
          example={t("gold.example.amount")}
        />
        <TextField
          label={t("gold.tags.stone")}
          value={draft.stone}
          onChange={(stone) => set({ stone })}
          error={showErrors && money(draft.stone) === null ? t("gold.validation.number") : null}
          dir="ltr"
          inputMode="decimal"
          entry="money"
          example={t("gold.example.amount")}
        />
        <TextField
          example={t("gold.example.weight")}
          label={t("gold.tags.stone_weight")}
          value={draft.stone_weight}
          onChange={(stone_weight) => set({ stone_weight })}
          error={showErrors && amountOrZero(draft.stone_weight) === null ? t("gold.validation.number") : null}
          hint={
            stoneHeavy(draft) ? t("gold.alert.stone_heavy") : stoneMissing ? t("gold.alert.stone_missing") : undefined
          }
          dir="ltr"
          inputMode="decimal"
          entry="weight"
          testId="tag-stone-weight"
        />
        <LookupField
          label={t("gold.tags.stone_method")}
          value={draft.gross ? "deduct" : "info"}
          onChange={(m) => set({ gross: m === "deduct" })}
          options={[
            { value: "info", label: t("gold.tags.stone_info") },
            { value: "deduct", label: t("gold.tags.stone_deduct") },
          ]}
          testId="tag-stone-method"
        />
        {draft.gross && weight !== null ? (
          <p className="self-end text-small text-muted-foreground" data-testid="tag-net-weight">
            {t("gold.tags.net_weight", { weight: g.grams(weight) })}
          </p>
        ) : null}
        <TextField
          label={t("gold.tags.base_code")}
          value={draft.base_code}
          onChange={pickBase}
          suggestions={baseCodes}
          dir="ltr"
          hint={codeMissing ? t("gold.alert.code_missing") : undefined}
          testId="tag-base-code"
          example={t("gold.example.code")}
        />
        <TextField
          label={t("gold.tags.count")}
          value={draft.count}
          onChange={(count) => set({ count })}
          dir="ltr"
          inputMode="decimal"
          required={forceCount}
          error={
            showErrors && (draft.count.trim() ? !/^[1-9][0-9]*$/.test(draft.count.trim()) : forceCount)
              ? t("gold.error.generic")
              : null
          }
          testId="tag-count"
          entry="number"
          example={t("gold.example.count")}
        />
        <LookupField
          label={t("gold.tags.kind")}
          value={draft.kind}
          onChange={(kind) => set({ kind: kind as Draft["kind"] })}
          options={TAG_KINDS.map((k) => ({ value: k, label: t(`gold.tags.kind.${k}`) }))}
          testId="tag-kind"
        />
        <TextField
          example={t("gold.example.code")}
          label={t("gold.tags.colour")}
          value={draft.colour}
          onChange={(colour) => set({ colour })}
          suggestions={colours}
        />
        <TextField
          example={t("gold.example.count")}
          label={t("gold.tags.size")}
          value={draft.size}
          onChange={(size) => set({ size })}
          suggestions={sizes}
        />
        <TextField
          example={t("gold.example.code")}
          label={t("gold.tags.showcase")}
          value={draft.showcase}
          onChange={(showcase) => set({ showcase })}
          suggestions={showcases}
          testId="tag-showcase"
        />
        <TextField
          example={t("gold.example.name")}
          label={t("gold.tags.section")}
          value={draft.section}
          onChange={(section) => set({ section })}
        />
        <TextField
          label={t("gold.tags.maker")}
          value={draft.maker}
          onChange={(maker) => set({ maker })}
          example={t("gold.example.name")}
        />
        {withTag ? (
          <TextField
            label={t("gold.tags.tag")}
            value={draft.tag}
            onChange={(tag) => set({ tag })}
            testId="tag-code"
            hint={t("gold.tags.tag_hint")}
            dir="ltr"
            example={t("gold.example.ref")}
          />
        ) : null}
      </div>
      <details open={expanded} className="rounded-md border border-border px-3 py-2" data-testid="tag-card-more">
        <summary className="cursor-pointer text-small font-medium text-muted-foreground">
          {t("gold.ptags.more")}
        </summary>
        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          <TextField
            label={t("gold.ptags.base_name")}
            value={draft.base_name}
            onChange={(base_name) => set({ base_name })}
            testId="tag-base-name"
            example={t("gold.example.name")}
          />
          <TextField
            label={t("gold.ptags.sale_code")}
            value={draft.sale_code}
            onChange={(sale_code) => set({ sale_code })}
            dir="ltr"
            testId="tag-sale-code"
            example={t("gold.example.code")}
          />
          <TextField
            example={t("gold.example.weight")}
            label={t("gold.ptags.base_weight")}
            weigh
            value={draft.base_weight}
            onChange={(base_weight) => set({ base_weight })}
            error={showErrors && amountOrZero(draft.base_weight) === null ? t("gold.validation.number") : null}
            dir="ltr"
            inputMode="decimal"
            entry="weight"
            testId="tag-base-weight"
          />
          <TextField
            example={t("gold.example.percent")}
            label={t("gold.ptags.factor")}
            value={draft.factor}
            onChange={(factor) => set({ factor })}
            error={showErrors && amountOrZero(draft.factor) === null ? t("gold.validation.number") : null}
            dir="ltr"
            inputMode="decimal"
            entry="number"
            testId="tag-factor"
          />
          <TextField
            example={t("gold.example.percent")}
            label={t("gold.ptags.gold_pct_sale")}
            value={draft.gold_pct_sale}
            onChange={(gold_pct_sale) => set({ gold_pct_sale })}
            error={showErrors && amountOrZero(draft.gold_pct_sale) === null ? t("gold.validation.number") : null}
            dir="ltr"
            inputMode="decimal"
            entry="percent"
            testId="tag-gold-pct-sale"
          />
          <TextField
            example={t("gold.example.percent")}
            label={t("gold.ptags.gold_pct_base")}
            value={draft.gold_pct_base}
            onChange={(gold_pct_base) => set({ gold_pct_base })}
            error={showErrors && amountOrZero(draft.gold_pct_base) === null ? t("gold.validation.number") : null}
            dir="ltr"
            inputMode="decimal"
            entry="percent"
            testId="tag-gold-pct-base"
          />
          <TextField
            label={t("gold.ptags.printed_price")}
            value={draft.printed_price}
            onChange={(printed_price) => set({ printed_price })}
            error={showErrors && money(draft.printed_price) === null ? t("gold.validation.number") : null}
            dir="ltr"
            inputMode="decimal"
            testId="tag-printed-price"
            entry="money"
            example={t("gold.example.amount")}
          />
          <TextField
            label={t("gold.ptags.base_wage")}
            value={draft.base_wage}
            onChange={(base_wage) => set({ base_wage })}
            error={showErrors && money(draft.base_wage) === null ? t("gold.validation.number") : null}
            dir="ltr"
            inputMode="decimal"
            testId="tag-base-wage"
            entry="money"
            example={t("gold.example.amount")}
          />
          <div className="col-span-2 md:col-span-4">
            <TextField
              label={t("gold.ptags.note")}
              value={draft.note}
              onChange={(note) => set({ note })}
              testId="tag-note"
              example={t("gold.example.note")}
            />
          </div>
        </div>
      </details>
    </div>
  );
}

const AFTER_SAVE_KEY = "sarbast.gold.intake.after-save";

function readAfterSave() {
  try {
    return localStorage.getItem(AFTER_SAVE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeAfterSave(on: boolean) {
  try {
    localStorage.setItem(AFTER_SAVE_KEY, on ? "1" : "0");
  } catch {
    // Private mode: the choice lasts for this dialog only.
  }
}

/** Count, net weight and stone weight of a batch of pieces. */
function batchTotals(rows: readonly { weight: string; stone: string }[]) {
  let weight = "0";
  let stones = "0";
  for (const row of rows) {
    weight = decAdd(weight, row.weight);
    stones = decAdd(stones, row.stone);
  }
  return { count: rows.length, weight, stones };
}

function BatchTotals({ rows, testId }: { rows: readonly { weight: string; stone: string }[]; testId: string }) {
  const t = useT();
  const g = useGoldFormat();
  const total = batchTotals(rows);
  return (
    <p className="text-small font-medium" data-testid={testId}>
      {t("gold.tags.batch_totals", {
        count: String(total.count),
        weight: g.grams(total.weight),
        stones: g.grams(total.stones),
      })}
    </p>
  );
}

/** The saved batch: its totals, a photo for each piece and the labels. */
function IntakeDone({ number, codes, onClose }: { number: string; codes: string[]; onClose: () => void }) {
  const t = useT();
  const g = useGoldFormat();
  const [printing, setPrinting] = useState(false);
  const list = useGoldQuery("gold.tag.list", {}).data ?? [];
  const pieces = codes.flatMap((code) => list.find((x) => x.tag === code) ?? []);
  if (printing) {
    return <LabelDialog tags={pieces} preselected={pieces.map((x) => x.id)} onClose={onClose} />;
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("gold.tags.batch_saved", { number })}</DialogTitle>
          <DialogDescription>{t("gold.tags.batch_saved_hint")}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[55vh] flex-col gap-3 overflow-auto" data-testid="intake-done">
          <BatchTotals
            testId="intake-done-totals"
            rows={pieces.map((x) => ({ weight: x.weight, stone: x.stone_weight ?? "0" }))}
          />
          {pieces.map((x) => (
            <div key={x.id} className="flex flex-col gap-2 rounded-lg border p-3">
              <p className="text-small">
                <bdi dir="ltr" className="font-mono">
                  {x.tag}
                </bdi>{" "}
                · {x.name} · {g.karat(x.karat)} · {g.grams(x.weight)}
              </p>
              <TagPhoto tag={x} />
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} data-testid="intake-done-close">
            {t("gold.tags.done_close")}
          </Button>
          <Button onClick={() => setPrinting(true)} disabled={pieces.length === 0} data-testid="intake-done-labels">
            {t("gold.tags.done_labels")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Batch intake: opening stock, or pieces received from a supplier. Insert adds the next piece.
 * With `labelOnly` the pieces get a label and a code but no place in stock.
 */
export function IntakeDialog({ labelOnly = false, onClose }: { labelOnly?: boolean; onClose: () => void }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const intake = useGoldMutation("gold.tag.intake");
  const settingsQuery = useGoldQuery("gold.settings.get", {});
  const madeGoods = settingsQuery.data?.made_goods;
  const settingsReady = settingsQuery.data !== undefined;
  const forceCount = madeGoods?.force_count === true;
  const multiplyWeight = madeGoods?.multiply_weight_by_count === true;
  const addGoldPct = madeGoods?.add_gold_pct_to_weight === true;
  const [supplier, setSupplier] = useState("");
  const [supplierWage, setSupplierWage] = useState("");
  const [rows, setRows] = useState<Draft[]>([blank(1)]);
  const [showErrors, setShowErrors] = useState(false);
  const [afterSave, setAfterSave] = useState(readAfterSave);
  const [saved, setSaved] = useState<{ number: string; codes: string[] } | null>(null);
  const [review, setReview] = useState(false);
  const [fast, setFast] = useState(false);
  // the shop's default wage mode (exam row 9) fills the rows that are still untouched
  const defaultMode = settingsQuery.data?.default_wage_mode;
  const [appliedMode, setAppliedMode] = useState("");
  if (defaultMode && appliedMode !== defaultMode) {
    setAppliedMode(defaultMode);
    setRows((r) => r.map((x) => (x.wage === "" && x.wage_mode === "per_gram" ? { ...x, wage_mode: defaultMode } : x)));
  }

  /** The weight that will be saved for the row, with the gold percent and count options applied. */
  const liveWeight = (row: Draft) => toInput(row, false, multiplyWeight, addGoldPct)?.weight ?? toGrams(row.weight);
  const add = () => setRows((r) => [...r, blank((r.at(-1)?.key ?? 0) + 1, r.at(-1))]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Insert" && !matchKey(e.nativeEvent, "newRecord")) return;
    e.preventDefault();
    e.stopPropagation();
    add();
  };
  const submit = () => {
    // the made-goods options change the saved weight, so they must be loaded first
    if (!settingsReady) return;
    const inputs = rows.map((r) => toInput(r, forceCount, multiplyWeight, addGoldPct));
    const valid = inputs.filter((x): x is GoldTagInput => x !== null);
    setShowErrors(true);
    const wageMinor = supplier && supplierWage.trim() ? toMinor(supplierWage) : "0";
    if (valid.length !== rows.length || wageMinor === null) return;
    if (!labelOnly && !review) {
      setReview(true);
      return;
    }
    intake.mutate(
      {
        party_id: supplier || null,
        rows: valid,
        note: "",
        label_only: labelOnly || undefined,
        supplier_wage_minor: wageMinor === "0" ? undefined : (wageMinor as IntStr),
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.tags.intake_saved", { codes: r.tags.join(", ") }), type: "success" });
          if (afterSave) setSaved({ number: r.number, codes: r.tags });
          else onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  if (saved) return <IntakeDone number={saved.number} codes={saved.codes} onClose={onClose} />;
  if (fast) return <FastSettingsDialog onClose={() => setFast(false)} />;

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(labelOnly ? "gold.tags.label_only" : "gold.tags.intake")}
      description={t(labelOnly ? "gold.tags.label_only_hint" : "gold.tags.intake_hint")}
      submitLabel={t(review ? "gold.tags.approve" : "gold.common.save")}
      pending={intake.isPending || !settingsReady}
      onSubmit={submit}
      testId="tag-intake"
      wide
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: catches Insert from the fields inside */}
      {review ? (
        <div className="flex flex-col gap-3" data-testid="intake-review">
          <p className="text-small text-muted-foreground">{t("gold.tags.review_hint")}</p>
          <BatchTotals
            testId="intake-review-totals"
            rows={rows.map((row) => ({ weight: netWeight(row) ?? "0", stone: amountOrZero(row.stone_weight) ?? "0" }))}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setReview(false)}
            data-testid="intake-review-back"
          >
            {t("gold.tags.review_back")}
          </Button>
        </div>
      ) : null}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: catches Insert from the fields inside */}
      <div className={review ? "hidden" : "flex flex-col gap-4"} onKeyDown={onKeyDown}>
        {labelOnly ? null : (
          <LookupField
            label={t("gold.tags.source")}
            value={supplier}
            onChange={setSupplier}
            options={[{ value: "", label: t("gold.tags.source_opening") }, ...parties]}
            testId="intake-source"
          />
        )}
        {supplier ? (
          <TextField
            label={t("gold.tags.supplier_wage")}
            value={supplierWage}
            onChange={setSupplierWage}
            dir="ltr"
            inputMode="decimal"
            error={supplierWage.trim() && toMinor(supplierWage) === null ? t("gold.error.generic") : null}
            testId="intake-supplier-wage"
            entry="money"
            example={t("gold.example.amount")}
          />
        ) : null}
        {rows.map((row, i) => (
          <fieldset key={row.key} className="flex flex-col gap-2 rounded-lg border p-3">
            <legend className="px-1 text-caption text-muted-foreground">
              {t("gold.tags.piece", { n: String(i + 1) })}
              {liveWeight(row) ? ` · ${g.grams(liveWeight(row) ?? "0")}` : ""}
            </legend>
            <PieceFields
              draft={row}
              set={(patch) => setRows((r) => r.map((x) => (x.key === row.key ? { ...x, ...patch } : x)))}
              showErrors={showErrors}
              withTag
              autoFocus
            />
            {addGoldPct && row.wage_mode === "percent" && liveWeight(row) !== toGrams(row.weight) ? (
              <p className="text-caption text-muted-foreground" data-testid="intake-pct-in-weight">
                {t("gold.tags.pct_in_weight", { weight: g.grams(liveWeight(row) ?? "0") })}
              </p>
            ) : null}
            {rows.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-end"
                onClick={() => setRows((r) => r.filter((x) => x.key !== row.key))}
              >
                <Trash2 aria-hidden />
                {t("gold.tags.remove_piece")}
              </Button>
            ) : null}
          </fieldset>
        ))}
        <Button type="button" variant="outline" onClick={add} data-testid="intake-add">
          <Plus aria-hidden />
          {t("gold.tags.add_piece")}
        </Button>
        <BatchTotals
          testId="intake-totals"
          rows={rows.map((row) => {
            const net = netWeight(row);
            const stone = amountOrZero(row.stone_weight);
            return { weight: net && parseUserDecimal(row.weight) !== null ? net : "0", stone: stone ?? "0" };
          })}
        />
        {/* G-C117: the weight typed (gross) against what the pieces add up to (net + stones); off when a stone outweighs its piece */}
        <GoldBalanceFooter
          debit={decStr(
            rows.reduce((sum, row) => {
              const net = netWeight(row);
              const stone = amountOrZero(row.stone_weight) ?? "0";
              return net === null ? sum : decAdd(sum, decAdd(net, stone));
            }, "0"),
          )}
          credit={decStr(
            rows.reduce((sum, row) => {
              const net = netWeight(row);
              const stone = amountOrZero(row.stone_weight) ?? "0";
              if (net === null) return sum;
              return decAdd(sum, decAdd(decCmp(net, "0") < 0 ? "0" : net, stone));
            }, "0"),
          )}
        />
        <label className="flex items-center gap-2 text-small">
          <Checkbox
            checked={afterSave}
            onCheckedChange={(on) => {
              setAfterSave(on === true);
              writeAfterSave(on === true);
            }}
            data-testid="intake-after-save"
          />
          {t("gold.tags.after_save")}
        </label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => setFast(true)}
          data-testid="intake-fast"
        >
          {t("gold.ptags.settings")}
        </Button>
      </div>
    </FormDialog>
  );
}

/** Confirms removing a tag; a piece in stock is also taken off the stock account. */
export function DeleteTagDialog({ tag, onClose }: { tag: GoldTag; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const remove = useGoldMutation("gold.tag.delete");
  const submit = () =>
    remove.mutate(
      { id: tag.id },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.tags.deleted"), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${t("gold.tags.delete")} ${tag.tag}`}
      submitLabel={t("gold.tags.delete")}
      pending={remove.isPending}
      onSubmit={submit}
      testId="tag-delete"
    >
      <p className="text-small">{t(tag.status === "in_stock" ? "gold.tags.delete_stock" : "gold.tags.delete_plain")}</p>
    </FormDialog>
  );
}

/** Send a piece to the workshop (keeps its weight) or take it back with the weight after repair. */
export function RepairDialog({ tag, onClose }: { tag: GoldTag; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const start = useGoldMutation("gold.tag.repair_start");
  const finish = useGoldMutation("gold.tag.repair_finish");
  const back = tag.status === "in_repair";
  const [weight, setWeight] = useState<string>(tag.weight);
  const grams = toGrams(weight);
  const [note, setNote] = useState(tag.repair_note ?? "");
  const weightOk = !back || (grams !== null && decCmp(grams, "0") > 0);
  const done = (key: "gold.tags.repair.sent" | "gold.tags.repair.returned") => ({
    onSuccess: () => {
      toast.add({ title: t(key, { tag: tag.tag }), type: "success" });
      onClose();
    },
    onError: (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
  });
  const submit = () => {
    if (!weightOk) return;
    if (back)
      finish.mutate(
        { id: tag.id, ...(grams ? { weight: grams } : {}), note: note.trim() },
        done("gold.tags.repair.returned"),
      );
    else start.mutate({ id: tag.id, note: note.trim() }, done("gold.tags.repair.sent"));
  };
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${t(back ? "gold.tags.repair.back_title" : "gold.tags.repair.repair_title")} ${tag.tag}`}
      submitLabel={t(back ? "gold.tags.repair.back" : "gold.tags.repair.repair")}
      pending={start.isPending || finish.isPending}
      onSubmit={submit}
      testId="tag-repair"
    >
      {back ? (
        <>
          <p className="text-small">
            {t("gold.tags.repair.before")}: <span dir="ltr">{tag.repair_before ?? tag.weight}</span>
          </p>
          <TextField
            example={t("gold.example.weight")}
            label={t("gold.tags.repair.after")}
            weigh
            value={weight}
            onChange={setWeight}
            error={weightOk ? null : t("gold.validation.positive")}
            dir="ltr"
            inputMode="decimal"
            entry="weight"
            testId="repair-weight"
            autoFocus
          />
        </>
      ) : (
        <p className="text-small">{t("gold.tags.repair.repair_hint")}</p>
      )}
      <TextField
        label={t("gold.tags.repair.note")}
        value={note}
        onChange={setNote}
        testId="repair-note"
        example={t("gold.example.note")}
      />
    </FormDialog>
  );
}

/** Correct one piece that is still in stock. */
export function EditTagDialog({ tag, onClose }: { tag: GoldTag; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const update = useGoldMutation("gold.tag.update");
  const forceCount = useGoldQuery("gold.settings.get", {}).data?.made_goods.force_count === true;
  const major = (minor: string) => (minor === "0" ? "" : minor);
  const [draft, setDraft] = useState<Draft>({
    key: 0,
    tag: "",
    name: tag.name,
    category: tag.category,
    karat: String(tag.karat),
    weight: toUserDecimal(tag.weight),
    wage_mode: tag.wage_mode,
    wage: major(tag.wage.minor),
    stone: major(tag.stone.minor),
    wage_percent: tag.wage_mode === "percent" ? toUserDecimal(tag.wage_percent ?? "0") : "",
    cost: major(tag.cost?.minor ?? "0"),
    stone_weight: decCmp(tag.stone_weight ?? "0", "0") > 0 ? toUserDecimal(tag.stone_weight ?? "0") : "",
    gross: false,
    base_code: tag.base_code ?? "",
    count: tag.count && tag.count > 1 ? String(tag.count) : "",
    kind: tag.kind ?? "plain",
    colour: tag.colour ?? "",
    size: tag.size ?? "",
    showcase: tag.showcase ?? "",
    section: tag.section ?? "",
    maker: tag.maker ?? "",
    making: "",
    base_name: tag.base_name ?? "",
    sale_code: tag.sale_code ?? "",
    note: tag.note ?? "",
    metal: tag.metal ?? "gold",
    base_weight: decCmp(tag.base_weight ?? "0", "0") > 0 ? toUserDecimal(tag.base_weight ?? "0") : "",
    gold_pct_sale: decCmp(tag.gold_pct_sale ?? "0", "0") > 0 ? toUserDecimal(tag.gold_pct_sale ?? "0") : "",
    gold_pct_base: decCmp(tag.gold_pct_base ?? "0", "0") > 0 ? toUserDecimal(tag.gold_pct_base ?? "0") : "",
    factor: decCmp(tag.factor ?? "0", "0") > 0 ? toUserDecimal(tag.factor ?? "0") : "",
    printed_price: major(tag.printed_price?.minor ?? "0"),
    base_wage: major(tag.base_wage?.minor ?? "0"),
  });
  const [showErrors, setShowErrors] = useState(false);
  const [settings, setSettings] = useState(false);
  const [printing, setPrinting] = useState(false);
  const submit = () => {
    const input = toInput(draft, forceCount);
    setShowErrors(true);
    if (!input) return;
    update.mutate(
      { ...input, id: tag.id },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.tags.updated"), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  if (printing) return <LabelDialog tags={[tag]} preselected={[tag.id]} onClose={() => setPrinting(false)} />;
  if (settings) return <FastSettingsDialog onClose={() => setSettings(false)} />;
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${t("gold.tags.edit")} ${tag.tag}`}
      submitLabel={t("gold.common.save")}
      pending={update.isPending}
      onSubmit={submit}
      testId="tag-edit"
      wide
    >
      <PieceFields
        draft={draft}
        set={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        showErrors={showErrors}
        withTag={false}
        expanded
      />
      <TagPhoto tag={tag} />
      <div className="flex flex-wrap gap-2" data-testid="tag-card-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setPrinting(true)}
          data-testid="tag-card-print"
        >
          {t("gold.ptags.print_label")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setSettings(true)}
          data-testid="tag-card-settings"
        >
          {t("gold.ptags.settings")}
        </Button>
      </div>
    </FormDialog>
  );
}

const FAST_KEY = "sarbast.gold.tag.fast";

/** Quick-registration options of Tahesab's TETIKET_FAST; kept per browser. */
export interface FastSettings {
  autoCamera: boolean;
  autoScale: boolean;
  autoSavePhoto: boolean;
  pauseSeconds: number;
}

export const FAST_DEFAULTS: FastSettings = { autoCamera: true, autoScale: true, autoSavePhoto: true, pauseSeconds: 1 };

export function readFastSettings(): FastSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(FAST_KEY) ?? "{}") as Partial<FastSettings>;
    const pause = Number(raw.pauseSeconds);
    return {
      autoCamera: raw.autoCamera ?? FAST_DEFAULTS.autoCamera,
      autoScale: raw.autoScale ?? FAST_DEFAULTS.autoScale,
      autoSavePhoto: raw.autoSavePhoto ?? FAST_DEFAULTS.autoSavePhoto,
      pauseSeconds: Number.isFinite(pause) && pause >= 0 && pause <= 60 ? pause : FAST_DEFAULTS.pauseSeconds,
    };
  } catch {
    return FAST_DEFAULTS;
  }
}

const FAST_TICKS = [
  ["autoCamera", "gold.ptags.fast.camera"],
  ["autoScale", "gold.ptags.fast.scale"],
  ["autoSavePhoto", "gold.ptags.fast.save_photo"],
] as const;

/** TETIKET_FAST: camera, scale and photo options for quick registration. F6 saves, Esc closes. */
export function FastSettingsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [value, setValue] = useState<FastSettings>(readFastSettings);
  const [pause, setPause] = useState(String(value.pauseSeconds));
  const pauseOk = /^[0-9]{1,2}$/.test(pause.trim()) && Number(pause) <= 60;
  const submit = () => {
    if (!pauseOk) return;
    try {
      localStorage.setItem(FAST_KEY, JSON.stringify({ ...value, pauseSeconds: Number(pause) }));
    } catch {
      // Private mode: the choice lasts until the page is closed.
    }
    onClose();
  };
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("gold.ptags.fast.title")}
      description={t("gold.ptags.fast.hint")}
      submitLabel={t("gold.common.save")}
      onSubmit={submit}
      testId="tag-fast"
    >
      <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
        <legend className="px-1 text-caption text-muted-foreground">{t("gold.ptags.fast.group")}</legend>
        {FAST_TICKS.map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-small">
            <Checkbox
              checked={value[key]}
              onCheckedChange={(on) => setValue((v) => ({ ...v, [key]: on === true }))}
              data-testid={`fast-${key}`}
            />
            {t(label)}
          </label>
        ))}
        <TextField
          label={t("gold.ptags.fast.pause")}
          value={pause}
          onChange={setPause}
          error={pauseOk ? null : t("gold.validation.number")}
          dir="ltr"
          inputMode="decimal"
          entry="number"
          example={t("gold.example.count")}
          testId="fast-pause"
          autoFocus
        />
      </fieldset>
    </FormDialog>
  );
}

/** The picture of a piece; saved as soon as it is picked, apart from the rest of the form. */
function TagPhoto({ tag }: { tag: GoldTag }) {
  const toast = useToast();
  const errorText = useGoldErrorText();
  const [has, setHas] = useState(tag.has_photo === true);
  const photo = useGoldQuery("gold.tag.photo", { id: tag.id });
  const save = useGoldMutation("gold.tag.set_photo");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <PhotoField
      url={has ? photo.data?.data_url : null}
      alt={`${tag.tag} ${tag.name}`}
      busy={save.isPending}
      onError={fail}
      onChange={(next) =>
        save.mutate({ id: tag.id, photo: next }, { onSuccess: (r) => setHas(r.has_photo), onError: fail })
      }
    />
  );
}
