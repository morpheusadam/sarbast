import { type DecStr, decAbs, decCmp, decIsZero, decStr, decSub } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, cn } from "@sarbast/ui-kit";
import { Scale } from "lucide-react";
import { useGoldFormat } from "./lib";

/**
 * Live Dr/Cr footer of the gold forms (G-C117). Built on ui-kit only (gold-ui must not depend on core-ui).
 * Weights are decimal grams (strings, never floats); `value` is an optional money difference already formatted.
 * `debit` = what comes in / is owed to us, `credit` = what goes out / we owe.
 */
export function GoldBalanceFooter({
  debit,
  credit,
  value,
  onBalance,
  balanceLabel,
  className,
}: {
  debit: DecStr;
  credit: DecStr;
  /** Optional formatted value difference (money), shown beside the weight difference. */
  value?: string;
  onBalance?: () => void;
  balanceLabel?: string;
  className?: string;
}) {
  const t = useT();
  const g = useGoldFormat();
  const diff = decStr(decSub(debit, credit));
  const empty = decIsZero(debit) && decIsZero(credit);
  const balanced = decIsZero(diff) && !empty;
  return (
    <div
      role="status"
      data-testid="gold-balance-footer"
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg p-3 text-small font-medium",
        balanced ? "bg-profit/10 text-profit" : "bg-warning/10 text-warning",
        className,
      )}
    >
      <Scale className="size-4" aria-hidden />
      <span data-testid="gold-balance-debit" className="tabular-nums">
        {t("core.report.col.debit")}: {g.grams(debit)}
      </span>
      <span data-testid="gold-balance-credit" className="tabular-nums">
        {t("core.report.col.credit")}: {g.grams(credit)}
      </span>
      <span data-testid="gold-balance-state" className="tabular-nums">
        {balanced
          ? t("core.journal.balanced")
          : t("core.journal.difference", { amount: g.grams(decStr(decAbs(diff))) })}
      </span>
      {value ? (
        <span data-testid="gold-balance-value" className="tabular-nums">
          {t("gold.footer.value", { amount: value })}
        </span>
      ) : null}
      {!balanced && onBalance && balanceLabel && decCmp(diff, "0") !== 0 ? (
        <Button type="button" size="sm" variant="outline" onClick={onBalance} data-testid="gold-balance-fill">
          {balanceLabel}
        </Button>
      ) : null}
    </div>
  );
}
