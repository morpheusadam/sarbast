import { intStr } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, cn } from "@sarbast/ui-kit";
import { Scale } from "lucide-react";
import { useMoney } from "./lib";

/** Debit minus credit, and whether the entry balances (both sides empty counts as not balanced). */
export function drCrDiff(debit: bigint, credit: bigint): { diff: bigint; balanced: boolean } {
  const diff = debit - credit;
  return { diff, balanced: diff === 0n && debit > 0n };
}

/**
 * Live Dr/Cr totals for any balancing form (G-A48, G-C13):
 * `<DrCrFooter debit={d} credit={c} unit="IQD" onBalance={fill} balanceLabel={t("core.journal.balance_line")} />`.
 * Totals are minor units (bigint, never floats). Shows balanced / off-by; the balance button shows while unbalanced.
 */
export function DrCrFooter({
  debit,
  credit,
  unit,
  onBalance,
  balanceLabel,
  className,
}: {
  debit: bigint;
  credit: bigint;
  unit: string;
  onBalance?: () => void;
  /** Label of the balance button (already translated); the button is hidden without it. */
  balanceLabel?: string;
  className?: string;
}) {
  const t = useT();
  const money = useMoney();
  const { diff, balanced } = drCrDiff(debit, credit);
  const show = (v: bigint) => money.amount({ unit, minor: intStr(v.toString()) });
  return (
    <div
      role="status"
      data-testid="drcr-footer"
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg p-3 text-small font-medium",
        balanced ? "bg-profit/10 text-profit" : "bg-warning/10 text-warning",
        className,
      )}
    >
      <Scale className="size-4" aria-hidden />
      <span data-testid="drcr-debit">
        {t("core.report.col.debit")}: {show(debit)}
      </span>
      <span data-testid="drcr-credit">
        {t("core.report.col.credit")}: {show(credit)}
      </span>
      <span data-testid="drcr-state">
        {balanced
          ? t("core.journal.balanced")
          : t("core.journal.difference", { amount: show(diff < 0n ? -diff : diff) })}
      </span>
      {!balanced && onBalance && balanceLabel && diff !== 0n ? (
        <Button type="button" size="sm" variant="outline" onClick={onBalance} data-testid="drcr-balance">
          {balanceLabel}
        </Button>
      ) : null}
    </div>
  );
}
