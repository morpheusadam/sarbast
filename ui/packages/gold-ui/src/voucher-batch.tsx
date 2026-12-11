import { decCmp } from "@sarbast/client-core";
import type { Karat, VoucherKind, VoucherLine } from "@sarbast/client-gold";
import { useT } from "@sarbast/i18n";
import { Button, matchKey, useToast } from "@sarbast/ui-kit";
import { Plus, Save, Trash2 } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import {
  KARATS,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
} from "./lib";
import { SelectField, TextField, walkForm } from "./ui";

const BATCH_KINDS = ["gold_in", "gold_out", "buy", "sell"] as const satisfies readonly VoucherKind[];
type BatchKind = (typeof BATCH_KINDS)[number];

interface Row {
  key: number;
  party: string;
  kind: BatchKind;
  weight: string;
  karat: Karat;
  rate: string;
  note: string;
  error: string | null;
}

const emptyRow = (key: number, kind: BatchKind = "gold_in", karat: Karat = 21): Row => ({
  key,
  party: "",
  kind,
  weight: "",
  karat,
  rate: "",
  note: "",
  error: null,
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
  const save = useGoldMutation("gold.voucher.save");
  const [rows, setRows] = useState<Row[]>(() => [emptyRow(1)]);
  const [busy, setBusy] = useState(false);
  const nextKey = useRef(1);

  const todayRate = (row: Row) => {
    const today = rates?.find((r) => r.karat === row.karat);
    return today ? (row.kind === "sell" ? today.sell.minor : today.buy.minor) : "";
  };

  const change = (key: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch, error: null } : r)));

  const addRow = () => {
    nextKey.current += 1;
    const key = nextKey.current;
    setRows((all) => [...all, emptyRow(key, all.at(-1)?.kind, all.at(-1)?.karat)]);
  };

  /** The line to post, or why the row cannot be posted. */
  const read = (row: Row): VoucherLine | string => {
    if (!row.party) return t("gold.error.voucher.party_required");
    const weight = toGrams(row.weight);
    if (!weight || decCmp(weight, "0") <= 0) return t("gold.error.voucher.weight_positive");
    const line: VoucherLine = { kind: row.kind, weight, karat: row.karat, note: row.note.trim() };
    if (isTrade(row.kind)) {
      const rate = row.rate.trim() ? toMinor(row.rate) : todayRate(row);
      if (!rate || BigInt(rate) <= 0n) return t("gold.validation.required");
      line.rate_minor = rate as VoucherLine["rate_minor"];
    } else {
      line.wage_minor = "0" as VoucherLine["wage_minor"];
    }
    return line;
  };

  // rows are posted one by one; the ones that fail stay on screen with the reason
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    const left: Row[] = [];
    let saved = 0;
    for (const row of rows) {
      const line = read(row);
      if (typeof line === "string") {
        left.push({ ...row, error: line });
        continue;
      }
      try {
        await save.mutateAsync({ party_id: row.party, lines: [line], note: row.note.trim() || undefined });
        saved += 1;
      } catch (error) {
        left.push({ ...row, error: errorText(error) });
      }
    }
    setBusy(false);
    if (saved) toast.add({ title: t("gold.voucher.batch.saved", { count: saved }), type: "success" });
    if (left.length) toast.add({ title: t("gold.voucher.batch.failed", { count: left.length }), type: "error" });
    if (left.length) return setRows(left);
    nextKey.current += 1;
    setRows([emptyRow(nextKey.current)]);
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
      <ol className="space-y-3">
        {rows.map((row, i) => (
          <li key={row.key} className="grid gap-3 rounded-lg border p-3 md:grid-cols-3 lg:grid-cols-6">
            <SelectField
              label={t("gold.voucher.party")}
              value={row.party}
              onChange={(party) => change(row.key, { party })}
              placeholder={t("gold.common.choose")}
              options={parties}
              error={row.error}
              required
              testId={`batch-party-${i}`}
            />
            <SelectField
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
            />
            <SelectField
              label={t("gold.tags.karat")}
              value={String(row.karat)}
              onChange={(v) => change(row.key, { karat: Number(v) as Karat })}
              options={KARATS.map((k) => ({ value: String(k), label: g.karat(k) }))}
            />
            {isTrade(row.kind) ? (
              <TextField
                label={t("gold.voucher.rate")}
                value={row.rate}
                onChange={(rate) => change(row.key, { rate })}
                dir="ltr"
                inputMode="numeric"
                hint={todayRate(row) ? g.minor(todayRate(row) as Parameters<typeof g.minor>[0]) : undefined}
              />
            ) : null}
            <div className="flex items-end gap-2">
              <TextField
                label={t("gold.voucher.note")}
                value={row.note}
                onChange={(note) => change(row.key, { note })}
                className="flex-1"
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
