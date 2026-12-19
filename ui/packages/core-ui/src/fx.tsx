import type { IsoDate, MoneyAccount } from "@sarbast/client-core";
import { baseUnit, useT } from "@sarbast/i18n";
import { Input, NativeSelect } from "@sarbast/ui-kit";
import { useEffect, useMemo, useState } from "react";
import { baseEquivalent, loadRecent, recentFirst, rememberCurrency } from "./fx-math";
import { useCoreMutation, useCoreQuery, useMoney } from "./lib";
import { toMinor } from "./ui";

/** The rate facts of one foreign document row, frozen on the document when it is saved. */
export interface FxState {
  /** Base units per 1 unit; empty = take the company rate table for the document date. */
  rate: string;
  source: string;
  at: string;
}

export const NO_FX: FxState = { rate: "", source: "", at: "" };

/** The currencies the cash and bank accounts hold, base first, then recently used ones. */
export function accountUnits(accounts: MoneyAccount[]): string[] {
  const units = [...new Set(accounts.map((a) => a.balance.unit))];
  const base = baseUnit();
  const rest = recentFirst(
    units.filter((u) => u !== base),
    loadRecent(),
  );
  return units.includes(base) ? [base, ...rest] : rest;
}

/** A small currency chip: the base currency until changed; picking another switches to an account of that currency. */
export function CurrencyChip({
  units,
  value,
  onChange,
  label,
}: {
  units: string[];
  value: string;
  onChange: (unit: string) => void;
  label: string;
}) {
  if (units.length < 2) return null;
  return (
    <NativeSelect
      aria-label={label}
      data-testid="currency-chip"
      className="h-8 w-[5.5rem] rounded-full px-2 text-caption font-medium"
      value={value}
      onChange={(e) => {
        rememberCurrency(e.target.value);
        onChange(e.target.value);
      }}
    >
      {units.map((u) => (
        <option key={u} value={u}>
          {u}
        </option>
      ))}
    </NativeSelect>
  );
}

/**
 * Rate line of a foreign-currency row: the rate (pre-filled from the rate table of the document date),
 * a "live rate" tick that fetches it now, and a one-line base-currency equivalent. A typed rate always wins.
 */
export function FxRateBlock({
  unit,
  date,
  amount,
  value,
  onChange,
  liveSource,
  onBase,
}: {
  unit: string;
  date: IsoDate;
  amount: string;
  value: FxState;
  onChange: (next: FxState) => void;
  liveSource?: string;
  /** Called with the base-currency equivalent whenever it changes (null when unknown). */
  onBase?: (baseMinor: bigint | null) => void;
}) {
  const t = useT();
  const money = useMoney();
  const base = baseUnit();
  const quote = useCoreQuery("core.rate.quote", { unit, date });
  const live = useCoreMutation("core.rate.quote");
  // Live-rate flags belong to one unit: a unit change resets them without an effect.
  const [flags, setFlags] = useState({ unit, ticked: false, failed: false });
  const same = flags.unit === unit;
  const ticked = same && flags.ticked;
  const failed = same && flags.failed;
  const setTicked = (v: boolean) => setFlags((p) => ({ unit, ticked: v, failed: p.unit === unit && p.failed }));
  const setFailed = (v: boolean) => setFlags((p) => ({ unit, failed: v, ticked: p.unit === unit && p.ticked }));
  const table = quote.data?.rate ?? "";
  const shown = value.rate || table;


  const equivalent = useMemo(() => {
    const minor = toMinor(amount, unit);
    if (minor === null || !shown) return null;
    return baseEquivalent(BigInt(minor), unit, shown, base);
  }, [amount, unit, shown, base]);

  useEffect(() => {
    onBase?.(equivalent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [equivalent]);

  const sourceKey = value.rate
    ? value.source || "manual"
    : table
      ? "table"
      : "";

  return (
    <div className="col-span-full flex flex-wrap items-center gap-2 text-caption" data-testid="fx-block">
      <label className="flex items-center gap-1 text-muted-foreground">
        {t("core.fx.rate", { unit, base })}
        <Input
          aria-label={t("core.fx.rate", { unit, base })}
          data-testid="fx-rate"
          inputMode="decimal"
          dir="ltr"
          className="h-8 w-28 text-end"
          placeholder={table || t("core.fx.rate_missing")}
          value={value.rate}
          onChange={(e) => {
            setTicked(false);
            onChange({ rate: e.target.value, source: "manual", at: "" });
          }}
        />
      </label>
      <label className="flex items-center gap-1">
        <input
          type="checkbox"
          data-testid="fx-live"
          checked={ticked}
          disabled={live.isPending}
          onChange={async (e) => {
            setTicked(e.target.checked);
            setFailed(false);
            if (!e.target.checked) return;
            try {
              const q = await live.mutateAsync({ unit, date, live: true, source: liveSource });
              onChange({ rate: q.rate ?? "", source: q.source, at: q.at });
            } catch {
              setTicked(false);
              setFailed(true);
            }
          }}
        />
        {t("core.fx.live")}
      </label>
      {sourceKey ? (
        <span className="text-muted-foreground" data-testid="fx-source">
          {t(`core.fx.source_${sourceKey}` as never)}
          {value.at ? ` ${value.at.slice(0, 16).replace("T", " ")}` : ""}
        </span>
      ) : null}
      {failed ? <span className="text-destructive">{t("core.fx.live_failed")}</span> : null}
      {!shown ? <span className="text-destructive">{t("core.fx.rate_missing")}</span> : null}
      {equivalent !== null ? (
        <span className="ms-auto font-medium" data-testid="fx-equivalent">
          {t("core.fx.equals", { amount: money.full({ unit: base, minor: equivalent.toString() } as never) })}
        </span>
      ) : null}
    </div>
  );
}
