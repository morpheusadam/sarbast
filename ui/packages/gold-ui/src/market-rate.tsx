import { useT } from "@sarbast/i18n";
import { useId } from "react";

/**
 * R3: tick = use today's market rate (the field shows it and cannot be typed over), untick = type the rate by hand.
 * Rendered under a rate field; only offered while a market rate exists.
 */
export function MarketRateTick({
  checked,
  onChange,
  testId,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
}) {
  const t = useT();
  const id = useId();
  return (
    <label htmlFor={id} className="flex w-fit cursor-pointer items-center gap-2 text-caption text-muted-foreground">
      <input
        id={id}
        type="checkbox"
        className="size-4 accent-primary"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        data-testid={testId}
      />
      {t("gold.voucher.market_rate")}
    </label>
  );
}
