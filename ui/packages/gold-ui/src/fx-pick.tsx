import { capQuery, parseUserDecimal, useCoreClient } from "@sarbast/client-core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useBaseUnit } from "./base-unit";
import { rateOn, useGoldT, workingDay } from "./lib";
import { MarketRateTick } from "./market-rate";
import { FormDialog, SelectField, TextField } from "./ui";

/** What a document that carries money sends for a price told in another currency (G-A26/36/37). */
export interface FxProps {
  unit?: string;
  fx_rate?: string;
  rate_source?: "manual";
  accept_stale?: true;
}

/**
 * The unit + exchange-rate state of one document: the currency it is told in (the base unit by default),
 * the day's market rate or a typed one, and the request fields that go with them.
 */
export function useFx(date?: string, init?: { unit?: string | null; fx_rate?: string | null }) {
  const baseUnit = useBaseUnit();
  const currencies = useQuery(capQuery(useCoreClient(), "core.currency.list", {}));
  const settings = useQuery(capQuery(useCoreClient(), "core.settings.get", {}));
  const [unitPick, setUnitPick] = useState(init?.unit ?? "");
  const [fxText, setFxText] = useState(init?.fx_rate ?? "");
  const [manual, setManual] = useState(Boolean(init?.fx_rate));
  const units = Array.from(new Set([baseUnit, ...(currencies.data ?? []).filter((c) => c.active).map((c) => c.code)]));
  const unit = unitPick && units.includes(unitPick) ? unitPick : baseUnit;
  const foreign = unit !== baseUnit;
  const market = foreign ? (rateOn(settings.data?.rates ?? [], unit, date || workingDay()) ?? "") : "";
  const useMarket = foreign && market !== "" && !manual;
  const typed = fxText.trim() ? parseUserDecimal(fxText) : null;
  const rate = useMarket ? market : typed;
  /** a foreign document needs a rate: the day's table or a typed one */
  const missing = foreign && !useMarket && !typed;
  return {
    baseUnit,
    units,
    unit,
    foreign,
    market,
    useMarket,
    fxText,
    missing,
    rate,
    setUnit: (u: string) => {
      setUnitPick(u === baseUnit ? "" : u);
      setFxText("");
      setManual(false);
    },
    setFxText,
    setManual,
    reset: () => {
      setUnitPick("");
      setFxText("");
      setManual(false);
    },
    /** request fields: a ticked market rate is left to the server's table (and its stale check) */
    props: (staleOk = false): FxProps =>
      foreign
        ? {
            unit,
            ...(useMarket ? {} : { fx_rate: typed ?? undefined, rate_source: "manual" as const }),
            ...(staleOk && useMarket ? { accept_stale: true as const } : {}),
          }
        : {},
  };
}

export type Fx = ReturnType<typeof useFx>;

/** Unit select, plus the exchange rate (market tick or typed) once another currency is chosen. */
export function FxFields({ fx, testId, error }: { fx: Fx; testId: string; error?: string | null | undefined }) {
  const t = useGoldT();
  return (
    <>
      <SelectField
        label={t("gold.voucher.rate_unit")}
        value={fx.unit}
        onChange={fx.setUnit}
        options={fx.units.map((u) => ({ value: u, label: u }))}
        testId={`${testId}-unit`}
      />
      {fx.foreign ? (
        <TextField
          label={t("gold.voucher.rate_fx", { unit: fx.unit })}
          value={fx.useMarket ? fx.market : fx.fxText}
          onChange={fx.setFxText}
          dir="ltr"
          inputMode="decimal"
          entry="number"
          example={t("gold.example.rate_fx")}
          readOnly={fx.useMarket}
          error={error ?? null}
          extra={
            fx.market !== "" ? (
              <MarketRateTick
                checked={fx.useMarket}
                onChange={(on) => {
                  fx.setManual(!on);
                  fx.setFxText(on ? "" : fx.market);
                }}
                testId={`${testId}-market`}
              />
            ) : undefined
          }
          testId={`${testId}-fx`}
        />
      ) : null}
    </>
  );
}

/** Asks whether to post with an old table rate (the server answers 409 `rate_stale`). */
export function StaleRateDialog({
  message,
  pending,
  onConfirm,
  onClose,
}: {
  message: string;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useGoldT();
  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.voucher.stale_title")}
      description={message}
      submitLabel={t("gold.voucher.stale_post")}
      pending={pending}
      onSubmit={onConfirm}
      testId="stale-rate-dialog"
    >
      {null}
    </FormDialog>
  );
}
