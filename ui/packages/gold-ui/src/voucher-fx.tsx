import type { IsoDate } from "@sarbast/client-core/contract";
import { capCall, parseUserDecimal, decCmp, useCoreClient } from "@sarbast/client-core";
import { useToast } from "@sarbast/ui-kit";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { rateDateOn, useGoldT } from "./lib";

/**
 * R3: under a foreign-currency rate field: where the rate came from (table day or typed by hand), a warning when
 * the table rate is older than the document day, and a mini-form that saves a typed rate as the day's table rate.
 */
export function VoucherFxNote({
  unit,
  day,
  rows,
  market,
  typed,
}: {
  unit: string;
  day: string;
  rows: readonly { code: string; rate: string; date?: string | undefined }[];
  /** true: the field shows the table rate; false: it holds the typed one */
  market: boolean;
  typed: string;
}) {
  const t = useGoldT();
  const toast = useToast();
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (rate: string) =>
      capCall(
        client,
        "core.rate.set",
        { code: unit, rate, date: day as IsoDate },
        { idempotencyKey: globalThis.crypto?.randomUUID?.() },
      ),
    onSuccess: () => {
      toast.add({ title: t("gold.voucher.fx_saved"), type: "success" });
      return queryClient.invalidateQueries({ queryKey: ["cap"] });
    },
  });
  const tableDate = rateDateOn(rows, unit, day);
  const stale = market && tableDate !== null && tableDate !== "" && tableDate < day;
  const parsed = typed.trim() ? parseUserDecimal(typed) : null;
  const canSave = !market && parsed !== null && decCmp(parsed, "0") > 0 && !save.isPending;
  const source = market
    ? tableDate
      ? t("gold.voucher.fx_src_market", { date: tableDate })
      : t("gold.voucher.fx_src_undated")
    : t("gold.voucher.fx_src_manual");
  return (
    <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground" data-testid="voucher-fx-note">
      <span data-testid="voucher-fx-source">{source}</span>
      {stale ? (
        <span className="text-warning-text" data-testid="voucher-fx-stale">
          {t("gold.voucher.fx_stale", { date: tableDate })}
        </span>
      ) : null}
      {canSave ? (
        <button
          type="button"
          className="text-primary underline"
          data-testid="voucher-fx-save"
          onClick={() => save.mutate(parsed)}
        >
          {t("gold.voucher.fx_save", { date: day as IsoDate })}
        </button>
      ) : null}
    </div>
  );
}
