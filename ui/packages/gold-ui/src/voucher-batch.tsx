import {
  capQuery,
  decAdd,
  decCmp,
  decDiv,
  decMul,
  decStr,
  isRateStale,
  parseUserDecimal,
  useCoreClient,
} from "@sarbast/client-core";
import type { Karat, VoucherKind, VoucherLine } from "@sarbast/client-gold";
import { currencyScale, useT } from "@sarbast/i18n";
import { Button, matchKey, useToast } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Plus, Save, Trash2 } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import {
  KARATS,
  rateOn,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
  workingDay,
} from "./lib";
import { useBaseUnit } from "./base-unit";
import { MarketRateTick, marketRateField, marketRateToggle } from "./market-rate";
import { GoldBalanceFooter } from "./balance-footer";
import { mazanehOfKaratToGrams } from "./gold-calc";
import { QuickParty } from "./quick-party";
import { LookupField, TextField, walkForm } from "./ui";
import { WeightPenalty } from "./weight-penalty";

const BATCH_KINDS = ["gold_in", "gold_out", "buy", "sell"] as const satisfies readonly VoucherKind[];
type BatchKind = (typeof BATCH_KINDS)[number];

interface Row {
  key: number;
  party: string;
  kind: BatchKind;
  weight: string;
  /** "" follows the company profile. */
  unit: "" | "gram" | "mithqal" | "mazaneh";
  count: string;
  karat: Karat;
  rate: string;
  /** Typed total; wins over the rate when it was edited last (F18). */
  total: string;
  lead: "rate" | "total";
  note: string;
  /** Currency the price is told in; "" is the base unit. */
  priceUnit: string;
  /** Typed exchange rate to the base unit; "" follows the company table. */
  fx: string;
  error: string | null;
  /** The server refused an old table rate; the row can be posted with it on request. */
  stale: boolean;
}

const emptyRow = (key: number, kind: BatchKind = "gold_in", karat: Karat = 21): Row => ({
  key,
  party: "",
  kind,
  weight: "",
  unit: "",
  count: "",
  karat,
  rate: "",
  total: "",
  lead: "rate",
  note: "",
  priceUnit: "",
  fx: "",
  error: null,
  stale: false,
});

const isTrade = (k: BatchKind) => k === "buy" || k === "sell";

/** Weight moves with many parties at once: every row is posted as its own voucher. */
export function VoucherBatch() {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const rates = useGoldQuery("gold.rate.today", {}).data?.karats;
  const profile = useQuery(capQuery(useCoreClient(), "core.settings.get", {})).data?.profile;
  const save = useGoldMutation("gold.voucher.save");
  const baseUnit = useBaseUnit();
  const currencies = useQuery(capQuery(useCoreClient(), "core.currency.list", {})).data;
  const fxTable = useQuery(capQuery(useCoreClient(), "core.settings.get", {})).data?.rates ?? [];
  const priceUnits = Array.from(new Set([baseUnit, ...(currencies ?? []).filter((c) => c.active).map((c) => c.code)]));
  const [rows, setRows] = useState<Row[]>(() => [emptyRow(1)]);
  const [busy, setBusy] = useState(false);
  const nextKey = useRef(1);

  const todayRate = (row: Row) => {
    const today = rates?.find((r) => r.karat === row.karat);
    return today ? (row.kind === "sell" ? today.sell.minor : today.buy.minor) : "";
  };

  const change = (key: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch, error: null, stale: false } : r)));

  const addRow = () => {
    nextKey.current += 1;
    const key = nextKey.current;
    setRows((all) => [...all, emptyRow(key, all.at(-1)?.kind, all.at(-1)?.karat)]);
  };

  const addPenalty = (weight: string, note: string) => {
    nextKey.current += 1;
    const key = nextKey.current;
    setRows((all) => {
      const blank = all.length === 1 && !all[0]?.party && !all[0]?.weight;
      return [...(blank ? [] : all), { ...emptyRow(key, "gold_in", all.at(-1)?.karat), weight, unit: "gram", note }];
    });
  };

  const unitOf = (row: Row) => row.unit || profile?.weight_unit || "gram";
  /** The line to post, or why the row cannot be posted. */
  const read = (row: Row, staleOk = false): VoucherLine | string => {
    if (!row.party) return t("gold.error.voucher.party_required");
    const typed = toGrams(row.weight);
    const unit = unitOf(row);
    const weight = !typed
      ? typed
      : unit === "mithqal"
        ? toGrams(decMul(typed, profile?.mithqal_grams ?? "4.608", 3))
        : unit === "mazaneh"
          ? toGrams(mazanehOfKaratToGrams(typed, Number(row.karat)))
          : typed;
    if (!weight || decCmp(weight, "0") <= 0) return t("gold.error.voucher.weight_positive");
    const pieces =
      Number.parseInt(row.count, 10) > 0
        ? t("gold.voucher.batch.pieces_note", { count: Number.parseInt(row.count, 10) })
        : "";
    const note = [row.note.trim(), pieces].filter(Boolean).join(" · ");
    const line: VoucherLine = { kind: row.kind, weight, karat: row.karat, note };
    if (isTrade(row.kind)) {
      const foreign = row.priceUnit !== "" && row.priceUnit !== baseUnit && priceUnits.includes(row.priceUnit);
      if (foreign) {
        // a price told in another currency is posted in that currency; a blank rate follows the server's table
        const market = rateOn(fxTable, row.priceUnit, workingDay()) ?? "";
        const fxText = row.fx.trim() ? parseUserDecimal(row.fx) : market;
        const price = row.rate.trim() ? parseUserDecimal(row.rate) : null;
        const typedTotal = row.lead === "total" && row.total.trim() ? toMinor(row.total, row.priceUnit) : null;
        const foreignTotal =
          typedTotal ?? (price ? toMinor(decMul(price, weight, currencyScale(row.priceUnit)), row.priceUnit) : null);
        if (!foreignTotal || BigInt(foreignTotal) <= 0n || !fxText) return t("gold.validation.required");
        const perGram = price ?? decDiv(decStr(foreignTotal), weight, currencyScale(row.priceUnit));
        line.rate_minor = toMinor(decMul(perGram, fxText, 6)) as VoucherLine["rate_minor"];
        line.unit = row.priceUnit;
        line.amount_minor = foreignTotal as VoucherLine["amount_minor"];
        if (row.fx.trim()) {
          line.rate = fxText as VoucherLine["rate"];
          line.rate_source = "manual";
        } else if (staleOk) line.accept_stale = true;
        return line;
      }
      const total = row.lead === "total" && row.total.trim() ? toMinor(row.total) : null;
      const rate = total ? toMinor(decDiv(total, weight, 0)) : row.rate.trim() ? toMinor(row.rate) : todayRate(row);
      if (!rate || BigInt(rate) <= 0n) return t("gold.validation.required");
      line.rate_minor = rate as VoucherLine["rate_minor"];
      if (total) line.amount_minor = total as VoucherLine["amount_minor"];
    } else {
      line.wage_minor = "0" as VoucherLine["wage_minor"];
    }
    return line;
  };

  // G-C117: weight that comes in (gold in, buy) against weight that goes out (gold out, sell), of the rows that read cleanly
  const flow = rows.reduce(
    (sum, row) => {
      const line = read(row);
      if (typeof line === "string") return sum;
      const incoming = row.kind === "gold_in" || row.kind === "buy";
      return incoming
        ? { ...sum, inW: decStr(decAdd(sum.inW, line.weight ?? "0")) }
        : { ...sum, outW: decStr(decAdd(sum.outW, line.weight ?? "0")) };
    },
    { inW: decStr("0"), outW: decStr("0") },
  );

  /** Posts one row; the row comes back with its reason when it could not be posted. */
  const postRow = async (row: Row, staleOk = false): Promise<Row | null> => {
    const line = read(row, staleOk);
    if (typeof line === "string") return { ...row, error: line };
    try {
      await save.mutateAsync({ party_id: row.party, lines: [line], note: row.note.trim() || undefined });
      return null;
    } catch (error) {
      return { ...row, error: errorText(error), stale: isRateStale(error) };
    }
  };

  // rows are posted one by one; the ones that fail stay on screen with the reason
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    const left: Row[] = [];
    let saved = 0;
    for (const row of rows) {
      const failed = await postRow(row);
      if (failed) left.push(failed);
      else saved += 1;
    }
    setBusy(false);
    if (saved) toast.add({ title: t("gold.voucher.batch.saved", { count: saved }), type: "success" });
    if (left.length) toast.add({ title: t("gold.voucher.batch.failed", { count: left.length }), type: "error" });
    if (left.length) return setRows(left);
    nextKey.current += 1;
    setRows([emptyRow(nextKey.current)]);
  };

  // G-A26: the one row that hit an old table rate, posted on the user's say-so
  const postStale = async (row: Row) => {
    if (busy) return;
    setBusy(true);
    const failed = await postRow(row, true);
    setBusy(false);
    if (failed) return setRows((all) => all.map((r) => (r.key === row.key ? failed : r)));
    toast.add({ title: t("gold.voucher.batch.saved", { count: 1 }), type: "success" });
    nextKey.current += 1;
    const fresh = nextKey.current;
    setRows((all) => (all.length > 1 ? all.filter((r) => r.key !== row.key) : [emptyRow(fresh)]));
  };

  const keys = (e: KeyboardEvent) => {
    if (matchKey(e.nativeEvent, "save")) {
      e.preventDefault();
      void submit();
      return;
    }
    walkForm(e);
  };

  return (
    <form onSubmit={submit} onKeyDown={keys} noValidate className="space-y-4" data-testid="voucher-batch">
      <p className="text-muted-foreground text-sm">{t("gold.voucher.batch.description")}</p>
      <WeightPenalty onAdd={addPenalty} />
      <ol className="space-y-3">
        {rows.map((row, i) => (
          <li key={row.key} className="grid gap-3 rounded-lg border p-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-8">
            <div className="flex items-end gap-1">
              <LookupField
                example={t("gold.example.name")}
                autoFocus
                label={t("gold.voucher.party")}
                value={row.party}
                onChange={(party) => change(row.key, { party })}
                options={parties}
                error={row.error}
                required
                className="flex-1"
                testId={`batch-party-${i}`}
              />
              <QuickParty onCreated={(party) => change(row.key, { party })} />
            </div>
            <LookupField
              example={t("gold.example.voucher_kind")}
              label={t("gold.voucher.kind")}
              value={row.kind}
              onChange={(kind) => change(row.key, { kind: kind as BatchKind })}
              options={BATCH_KINDS.map((k) => ({ value: k, label: t(`gold.voucher.kind.${k}`) }))}
              testId={`batch-kind-${i}`}
            />
            <TextField
              label={t("gold.tags.weight")}
              weigh
              value={row.weight}
              onChange={(weight) => change(row.key, { weight })}
              dir="ltr"
              inputMode="decimal"
              required
              testId={`batch-weight-${i}`}
              entry="weight"
              example={t("gold.example.weight")}
            />
            <LookupField
              example={t("gold.example.unit")}
              label={t("gold.voucher.batch.unit")}
              value={unitOf(row)}
              onChange={(unit) => change(row.key, { unit: unit as Row["unit"] })}
              options={[
                { value: "gram", label: t("gold.voucher.batch.unit_gram") },
                { value: "mithqal", label: t("gold.voucher.batch.unit_mithqal") },
                { value: "mazaneh", label: t("gold.voucher.batch.unit_mazaneh") },
              ]}
              testId={`batch-unit-${i}`}
            />
            <TextField
              label={t("gold.voucher.batch.count")}
              value={row.count}
              onChange={(count) => change(row.key, { count })}
              dir="ltr"
              inputMode="decimal"
              testId={`batch-count-${i}`}
              entry="number"
              example={t("gold.example.count")}
            />
            <LookupField
              example={t("gold.example.ayar")}
              label={t("gold.tags.karat")}
              value={String(row.karat)}
              onChange={(v) => change(row.key, { karat: Number(v) as Karat })}
              options={KARATS.map((k) => ({ value: String(k), label: g.karat(k) }))}
            />
            {isTrade(row.kind) ? (
              <TextField
                label={t("gold.voucher.rate")}
                value={row.rate}
                onChange={(rate) => change(row.key, { rate, lead: "rate" })}
                dir="ltr"
                inputMode="decimal"
                hint={todayRate(row) ? g.minor(todayRate(row) as Parameters<typeof g.minor>[0]) : undefined}
                entry="money"
                example={t("gold.example.amount")}
              />
            ) : null}
            {isTrade(row.kind) ? (
              <TextField
                label={t("gold.voucher.total")}
                value={row.total}
                onChange={(total) => change(row.key, { total, lead: "total" })}
                dir="ltr"
                inputMode="decimal"
                testId={`batch-total-${i}`}
                entry="money"
                example={t("gold.example.amount")}
              />
            ) : null}
            {isTrade(row.kind) ? (
              <LookupField
                example={t("gold.example.currency")}
                label={t("gold.voucher.rate_unit")}
                value={row.priceUnit || baseUnit}
                onChange={(priceUnit) =>
                  change(row.key, { priceUnit: priceUnit === baseUnit ? "" : priceUnit, fx: "" })
                }
                options={priceUnits.map((u) => ({ value: u, label: u }))}
                testId={`batch-price-unit-${i}`}
              />
            ) : null}
            {isTrade(row.kind) && row.priceUnit && row.priceUnit !== baseUnit ? (
              <TextField
                label={t("gold.voucher.rate_fx", { unit: row.priceUnit })}
                value={marketRateField(row.fx, rateOn(fxTable, row.priceUnit, workingDay())).value}
                onChange={(fx) => change(row.key, { fx })}
                dir="ltr"
                inputMode="decimal"
                readOnly={marketRateField(row.fx, rateOn(fxTable, row.priceUnit, workingDay())).readOnly}
                extra={
                  rateOn(fxTable, row.priceUnit, workingDay()) !== null ? (
                    <MarketRateTick
                      checked={row.fx.trim() === ""}
                      onChange={(on) =>
                        change(row.key, { fx: marketRateToggle(on, rateOn(fxTable, row.priceUnit, workingDay())) })
                      }
                      testId={`batch-fx-market-${i}`}
                    />
                  ) : undefined
                }
                entry="number"
                example={t("gold.example.rate_fx")}
                testId={`batch-fx-${i}`}
              />
            ) : null}
            {row.stale ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void postStale(row)}
                data-testid={`batch-stale-post-${i}`}
              >
                {t("gold.voucher.stale_post")}
              </Button>
            ) : null}
            <div className="flex items-end gap-2">
              <TextField
                label={t("gold.voucher.note")}
                value={row.note}
                onChange={(note) => change(row.key, { note })}
                className="flex-1"
                example={t("gold.example.note")}
              />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={t("gold.voucher.batch.remove_row")}
                disabled={rows.length === 1}
                onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          </li>
        ))}
      </ol>
      <GoldBalanceFooter debit={flow.inW} credit={flow.outW} />
      <div className="flex flex-wrap justify-between gap-3">
        <Button type="button" variant="outline" onClick={addRow} data-testid="batch-add-row">
          <Plus aria-hidden />
          {t("gold.voucher.batch.add_row")}
        </Button>
        <Button type="submit" disabled={busy} data-testid="batch-save">
          <Save aria-hidden />
          {t("gold.voucher.batch.save")}
        </Button>
      </div>
    </form>
  );
}
