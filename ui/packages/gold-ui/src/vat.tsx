import { capQuery, useCoreClient } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Amount, runPrintGate } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { iqdOf } from "./lib";

/** A gate that asks for the company print password (when one is set) before `go` runs. */
export function useGoldPrintGate(): (go: () => void) => void {
  const t = useT();
  const lock = useQuery(capQuery(useCoreClient(), "core.settings.get", {})).data?.print?.lock;
  return (go) => {
    void runPrintGate(lock, { ask: t("core.print.lock_ask"), wrong: t("core.print.lock_wrong") }, go);
  };
}

/** The company's VAT rate in percent from its country profile; "0" when there is none. */
export function useVatRate(): string {
  const settings = useQuery(capQuery(useCoreClient(), "core.settings.get", {})).data;
  const rate = settings?.profile.tax_rate_pct ?? "0";
  return Number(rate) > 0 ? rate : "0";
}

/** The VAT on what is charged above the metal, with the switch that exempts the document. */
export function VatToggle({
  rate,
  tax,
  exempt,
  onChange,
}: {
  rate: string;
  tax: string;
  exempt: boolean;
  onChange: (exempt: boolean) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  return (
    <div className="flex items-center justify-between gap-2 text-small">
      <label className="flex items-center gap-2">
        <input type="checkbox" data-testid="gold-vat" checked={!exempt} onChange={(e) => onChange(!e.target.checked)} />
        {t("core.invoice.tax_percent", { rate: fmt.number(rate) })}
      </label>
      <span data-testid="gold-vat-amount">
        <Amount value={fmt.amount(iqdOf(tax))} />
      </span>
    </div>
  );
}
