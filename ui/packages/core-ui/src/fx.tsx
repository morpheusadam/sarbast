import { useShop } from "./shop";
import type { IsoDate, MoneyAccount } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Input, NativeSelect, useDevicePref } from "@sarbast/ui-kit";
import { useEffect, useMemo, useRef, useState } from "react";
import { baseEquivalent, loadRecent, recentFirst, rememberCurrency } from "./fx-math";
import { liveRateFiatCodes, useLiveRates } from "./home/live-rates";
import { useCoreMutation, useCoreQuery, useMoney } from "./lib";
import { useShop } from "./shop";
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
  always = false,
}: {
  units: string[];
  value: string;
  onChange: (unit: string) => void;
  label: string;
  always?: boolean;
}) {
  // a shop reads «تومان», not «IRT»
  const shop = useShop();
  const fmt = useFormat();
  // `always`: foreign currencies are enabled, so the picker stays even when only the base unit is on offer.
  if (units.length < 2 && !always) return null;
  return (
    <div className="w-[5.5rem]">
      <NativeSelect
        aria-label={label}
        data-testid="currency-chip"
        className="h-8 rounded-full ps-2.5 text-caption font-medium"
        value={value}
        onChange={(e) => {
          rememberCurrency(e.target.value);
          onChange(e.target.value);
        }}
      >
        {units.map((u) => (
          <option key={u} value={u}>
            {shop ? fmt.currency(u) : u}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/**
 * Currency choices of a document: the currencies the accounts hold plus the fiat codes of the live-rate
 * list (Settings, R4; by default the country profile's currencies, USD and EUR), base first.
 */
export function useDocCurrencies(accounts: MoneyAccount[]): string[] {
  const [items] = useLiveRates();
  // G-A41: the company's currency list (Settings > Currencies) feeds every picker
  const company = useCoreQuery("core.currency.list", {}).data;
  return useMemo(() => {
    const base = baseUnit();
    const listed = (Array.isArray(company) ? company : []).filter((c) => c.active && !c.base).map((c) => c.code);
    const set = new Set<string>([base, ...accountUnits(accounts), ...listed, ...liveRateFiatCodes(items)]);
    set.delete(base);
    return [base, ...recentFirst([...set], loadRecent())];
  }, [accounts, items, company]);
}

/** A market rate older than this is shown with a stale warning. */
export const MARKET_RATE_MAX_AGE_MS = 24 * 3600 * 1000;

/** Device pref names: how many days a market rate stays fresh, and whether a foreign row starts on the live rate. */
export const FX_PREF_STALE_DAYS = "fx.staleDays";
export const FX_PREF_DEFAULT_MODE = "fx.defaultMode";

/** Days (settings value) to milliseconds; anything not a positive number falls back to the 24 h default. */
export function staleMsFromDays(days: number): number {
  return Number.isFinite(days) && days > 0 ? days * 24 * 3600 * 1000 : MARKET_RATE_MAX_AGE_MS;
}

/** How old a fetched rate is, as a whole number of minutes, hours or days (null = no usable time). */
export function rateAge(at: string, now: number = Date.now()): { unit: "min" | "hour" | "day"; n: number } | null {
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return null;
  const mins = Math.max(0, Math.floor((now - ms) / 60000));
  if (mins < 60) return { unit: "min", n: mins };
  if (mins < 60 * 24) return { unit: "hour", n: Math.floor(mins / 60) };
  return { unit: "day", n: Math.floor(mins / 1440) };
}

/** The two rate preferences of Settings (rate_stale_days, default rate mode). */
export function useRatePrefs(): { maxAgeMs: number; defaultLive: boolean } {
  const [days] = useDevicePref<number>(FX_PREF_STALE_DAYS, 1);
  // A shop keeps the rate its owner typed: nothing is asked from the internet unless they tick "market rate".
  const shop = useShop();
  const [mode] = useDevicePref<string>(FX_PREF_DEFAULT_MODE, shop ? "manual" : "live");
  return { maxAgeMs: staleMsFromDays(Number(days)), defaultLive: mode !== "manual" };
}

/** The one place the rate screens reach the server rate APIs: a quote, a live fetch and "save as company rate". */
export function useRateService(unit: string, date: IsoDate) {
  const quote = useCoreQuery("core.rate.quote", { unit, date });
  const live = useCoreMutation("core.rate.quote");
  const save = useCoreMutation("core.rate.set");
  return { quote, live, save };
}

/** True when the fetch time `at` (ISO) is missing-safe older than `maxAgeMs`. */
export function isStaleMarketRate(
  at: string,
  now: number = Date.now(),
  maxAgeMs: number = MARKET_RATE_MAX_AGE_MS,
): boolean {
  const ms = Date.parse(at);
  return Number.isFinite(ms) && now - ms > maxAgeMs;
}

/**
 * A base amount typed by hand is kept: the rate block fills that field only while the user has not typed in it,
 * or after the user sets a rate. `field` names the input, for forms where either side can be the base one.
 */
export function useTypedBase(fx: FxState, setFx: (next: FxState) => void, kept: string[] = []) {
  const typed = useRef(new Set<string>(kept));
  return {
    typedBase: (text: string, field = "base") => {
      if (text.trim() === "") typed.current.delete(field);
      else typed.current.add(field);
    },
    mayFill: (field = "base") => !typed.current.has(field),
    /** The first automatic market rate leaves typed amounts alone; any later change of rate is the user's. */
    changeFx: (next: FxState) => {
      if (next.source === "manual" || next.rate === "" || fx.rate !== "") typed.current.clear();
      setFx(next);
    },
  };
}

/**
 * Rate line of a foreign-currency document row (generic R2/R3 block): the "market rate" tick is ON by default
 * (OFF in a shop, or as Settings say) and fetches today's rate from the feed chosen in Settings (live-rate list); while ticked the rate field is
 * read-only and shows source, time and a stale warning. Unticking (or a failed fetch) leaves the field for a
 * manual rate, pre-filled from the rate table of the document date. A typed rate always wins.
 * Set `defaultLive={false}` to start unticked.
 */
export function FxRateBlock({
  unit,
  date,
  amount,
  value,
  onChange,
  liveSource,
  onBase,
  defaultLive: defaultLiveProp,
}: {
  unit: string;
  date: IsoDate;
  amount: string;
  value: FxState;
  onChange: (next: FxState) => void;
  /** Feed id; left out = the source chosen for this currency in the live-rate list. */
  liveSource?: string;
  /** Called with the base-currency equivalent and the rate behind it whenever they change (null when unknown). */
  onBase?: (baseMinor: bigint | null, rate: string) => void;
  defaultLive?: boolean;
}) {
  const t = useT();
  const money = useMoney();
  const base = baseUnit();
  const prefs = useRatePrefs();
  const defaultLive = defaultLiveProp ?? prefs.defaultLive;
  const [rateList] = useLiveRates();
  const source = liveSource ?? rateList.find((i) => i.kind === "fiat" && i.code === unit)?.source;
  const { quote, live, save: saveRate } = useRateService(unit, date);
  // Live-rate flags belong to one unit: a unit change resets them without an effect (back to the default).
  const [flags, setFlags] = useState<{ unit: string; ticked: boolean; failed: boolean }>({
    unit,
    ticked: defaultLive,
    failed: false,
  });
  const same = flags.unit === unit;
  const ticked = same ? flags.ticked : defaultLive;
  const failed = same && flags.failed;
  const setTicked = (v: boolean) => setFlags((p) => ({ unit, ticked: v, failed: p.unit === unit && p.failed }));
  const setFailed = (v: boolean) =>
    setFlags((p) => ({ unit, failed: v, ticked: p.unit === unit ? p.ticked : defaultLive }));
  // A reply counts only while it is the latest wish: typing a rate, unticking or another currency drops it.
  const wanted = useRef(0);
  const fetchLive = async () => {
    const mine = ++wanted.current;
    try {
      const q = await live.mutateAsync({ unit, date, live: true, source });
      if (mine !== wanted.current) return;
      if (!q.rate) throw new Error("no rate");
      setTicked(true);
      onChange({ rate: q.rate, source: q.source, at: q.at });
    } catch {
      if (mine !== wanted.current) return;
      setTicked(false);
      setFailed(true);
    }
  };
  // Ticked by default: fetch once per currency while no rate is set yet.
  useEffect(() => {
    // fetchLive sets state only after the awaited request, never synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (defaultLive && value.rate.trim() === "") void fetchLive();
    return () => {
      // the counter itself is wanted here, not a DOM node
      // eslint-disable-next-line react-hooks/exhaustive-deps
      wanted.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unit]);
  const age = ticked && value.at !== "" ? rateAge(value.at) : null;
  // eslint-disable-next-line react-hooks/purity
  const staleLive = ticked && value.at !== "" && isStaleMarketRate(value.at, Date.now(), prefs.maxAgeMs);
  const table = quote.data?.rate ?? "";
  const shown = value.rate || table;
  const tableDate = quote.data?.rate_date ?? "";
  // A table rate older than the document date is used only with a visible warning (never silently).
  const stale = !value.rate && !!table && quote.data?.stale === true;
  const typed = value.rate.trim() !== "" && Number(value.rate.replace(/,/g, "")) > 0;
  const canSave = typed && (!table || quote.data?.stale === true || tableDate !== date) && !saveRate.isPending;

  const equivalent = useMemo(() => {
    const minor = toMinor(amount, unit);
    if (minor === null || !shown) return null;
    return baseEquivalent(BigInt(minor), unit, shown, base);
  }, [amount, unit, shown, base]);

  useEffect(() => {
    onBase?.(equivalent, shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [equivalent, shown]);

  const sourceKey = value.rate ? value.source || "manual" : table ? "table" : "";

  return (
    <div className="col-span-full flex flex-wrap items-center gap-2 text-caption" data-testid="fx-block">
      <label className="flex items-center gap-1 text-muted-foreground">
        {t("core.fx.rate", { unit, base })}
        <Input
          aria-label={t("core.fx.rate", { unit, base })}
          data-testid="fx-rate"
          inputMode="decimal"
          dir="ltr"
          className="h-8 w-28 text-end tabular-nums"
          placeholder={table || t("core.fx.rate_missing")}
          value={value.rate}
          readOnly={ticked && value.rate !== ""}
          onChange={(e) => {
            wanted.current++;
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
          onChange={(e) => {
            setFailed(false);
            if (!e.target.checked) {
              // manual: keep the market rate as the starting point to edit
              wanted.current++;
              setTicked(false);
              onChange({ rate: value.rate || table, source: "manual", at: "" });
              return;
            }
            setTicked(true);
            void fetchLive();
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
      {age ? (
        <span className="text-muted-foreground" data-testid="fx-age">
          {t(`core.fx.age_${age.unit}` as never, { n: age.n })}
        </span>
      ) : null}
      {failed ? <span className="text-destructive">{t("core.fx.live_failed")}</span> : null}
      {!shown ? (
        <span className="text-destructive" data-testid="fx-missing">
          {t("core.fx.rate_missing")}
        </span>
      ) : null}
      {staleLive ? (
        <span className="text-warning-text" data-testid="fx-stale-live">
          {t("core.fx.stale_live", { time: value.at.slice(0, 16).replace("T", " ") })}
        </span>
      ) : null}
      {stale ? (
        <span className="text-warning-text" data-testid="fx-stale">
          {t("core.fx.stale", { date: tableDate })}
        </span>
      ) : null}
      {canSave ? (
        <button
          type="button"
          className="text-primary underline"
          data-testid="fx-save-rate"
          onClick={async () => {
            await saveRate.mutateAsync({ code: unit, rate: value.rate.trim(), date });
            await quote.refetch();
          }}
        >
          {t("core.fx.set_rate", { date })}
        </button>
      ) : null}
      {equivalent !== null ? (
        <span className="ms-auto font-medium" data-testid="fx-equivalent">
          {t("core.fx.equals", { amount: money.full({ unit: base, minor: equivalent.toString() } as never) })}
        </span>
      ) : null}
    </div>
  );
}

/** A currency picker that is always shown (the chip hides itself with fewer than two units). */
export function CurrencyPicker({
  accounts,
  value,
  onChange,
  label,
}: {
  accounts: MoneyAccount[];
  value: string;
  onChange: (unit: string) => void;
  label: string;
}) {
  const units = useDocCurrencies(accounts);
  return <CurrencyChip units={units} value={value} onChange={onChange} label={label} always />;
}

/** The shared document-currency block: the picker plus, for a foreign currency, the rate line with its live tick. */
export function RatePanel({
  accounts,
  unit,
  onUnit,
  date,
  amount,
  value,
  onChange,
  onBase,
  label,
}: {
  accounts: MoneyAccount[];
  unit: string;
  onUnit: (unit: string) => void;
  date: IsoDate;
  amount: string;
  value: FxState;
  onChange: (next: FxState) => void;
  onBase?: (baseMinor: bigint | null) => void;
  label: string;
}) {
  const foreign = unit !== baseUnit();
  return (
    <div className="col-span-full flex flex-col gap-2" data-testid="rate-panel">
      <CurrencyPicker
        accounts={accounts}
        value={unit}
        onChange={(u) => {
          onUnit(u);
          onChange(NO_FX);
        }}
        label={label}
      />
      {foreign ? (
        <FxRateBlock unit={unit} date={date} amount={amount} value={value} onChange={onChange} onBase={onBase} />
      ) : null}
    </div>
  );
}
