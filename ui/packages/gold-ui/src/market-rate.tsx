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

/**
 * What a rate field shows next to a MarketRateTick: blank typed text means "follow the market rate"
 * (ticked, read-only, showing the market value); typed text is a manual rate. No market rate = always manual.
 */
export function marketRateField(
  typed: string,
  market: string | null,
): { value: string; ticked: boolean; readOnly: boolean } {
  const ticked = typed.trim() === "" && market !== null;
  return { value: typed.trim() === "" ? (market ?? "") : typed, ticked, readOnly: ticked };
}

/** The typed text after the tick changes: ticking clears it (follow the market), unticking prefills the market value. */
export function marketRateToggle(on: boolean, market: string | null): string {
  return on ? "" : (market ?? "");
}
