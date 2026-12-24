import { type MessageKey, useFormat, useT } from "@sarbast/i18n";
import { cn } from "@sarbast/ui-kit";
import { TrendingDown, TrendingUp } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Area, AreaChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { type LiveRow, liveFiatRow } from "../market/derive";
import { useHistoryVersion } from "../market/history";
import { useCrypto, useFx, useFxRates, useHistorySeed } from "../market/live";
import type { HourPoint } from "../market/providers/crypto";
import { Panel } from "../ui";
import {
  type CurrencyDef,
  type CurrencyMode,
  getQuote,
  getSeries,
} from "./currency-data";
import { resolveCurrencySet, useLiveRates } from "./live-rates";
import { ManualBadge, MarketStatusLine, RatesAttribution } from "./market-status";

const STORAGE_KEY = "sarbast.home.currencies";
const MODES: readonly CurrencyMode[] = ["fiat", "crypto"];

function readMode(): CurrencyMode {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    return v === "crypto" ? "crypto" : "fiat";
  } catch {
    return "fiat";
  }
}

function writeMode(mode: CurrencyMode): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, mode);
  } catch {
    /* storage can be blocked; the choice then lasts for this visit only */
  }
}

/** Keys of this widget are merged into the catalog by the lead; until then t() returns the key. */
const k = (key: string) => key as MessageKey;

const UP = "var(--profit)";
const DOWN = "var(--loss)";

interface View {
  price: number;
  change24h: number | null;
  series: HourPoint[] | undefined;
  manual: boolean;
}

const DASH = "\u2013";
const NO_DATES: readonly string[] = [];
const NONE: View = { price: Number.NaN, change24h: null, series: undefined, manual: false };

/** True when real data exists for this mode, so a missing row is shown empty instead of as a sample. */
const liveFor = (mode: CurrencyMode, cryptoStatus: string, fxStatus: string): boolean =>
  (mode === "crypto" ? cryptoStatus : fxStatus) !== "sample";

function sampleView(symbol: string): View {
  const q = getQuote(symbol);
  return { price: q.price, change24h: q.change24h, series: getSeries(symbol), manual: false };
}

function Change({ value, className }: { value: number | null; className?: string }) {
  const f = useFormat();
  if (value === null) return <span className={cn("text-muted-foreground", className)} aria-hidden>{DASH}</span>;
  const up = value >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span
      className={cn("inline-flex items-center gap-1 font-medium tabular-nums", className)}
      style={{ color: up ? UP : DOWN }}
      data-direction={up ? "up" : "down"}
    >
      <Icon className="size-3.5" aria-hidden />
      <bdi dir="ltr">{`${up ? "+" : ""}${f.number(value.toFixed(2))}%`}</bdi>
    </span>
  );
}

function Sparkline({ data, up }: { data: HourPoint[] | undefined; up: boolean }) {
  if (!data || data.length < 2) return <div className="h-6 w-16 shrink-0" aria-hidden />;
  return (
    <div dir="ltr" className="h-6 w-16 shrink-0" aria-hidden>
      <LineChart width={64} height={24} data={data} margin={{ top: 2, right: 1, bottom: 2, left: 1 }}>
        <YAxis hide domain={["dataMin", "dataMax"]} />
        <Line
          type="monotone"
          dataKey="value"
          stroke={up ? UP : DOWN}
          strokeWidth={1.5}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </div>
  );
}

function MainChart({ def, view }: { def: CurrencyDef; view: View }) {
  const f = useFormat();
  const t = useT();
  const gradId = useId().replace(/:/g, "");
  const data = view.series;
  const color = (view.change24h ?? 0) >= 0 ? UP : DOWN;
  const fmt = (v: number) => f.number(v.toFixed(def.decimals));
  if (!data || data.length < 2) {
    return (
      <div
        className="flex h-48 w-full items-center justify-center text-caption text-muted-foreground"
        data-testid="currency-chart"
        data-symbol={def.symbol}
      >
        {t("core.home.market.no_chart")}
      </div>
    );
  }
  return (
    <div
      dir="ltr"
      className="h-48 w-full"
      role="img"
      aria-label={`${t("core.home.currencies.chart_label")}: ${t(k(def.nameKey))}`}
      data-testid="currency-chart"
      data-symbol={def.symbol}
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 4 }}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis dataKey="hoursAgo" hide reversed />
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Tooltip
            cursor={{ stroke: "var(--border-strong)", strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as { hoursAgo: number; value: number } | undefined;
              if (!active || !p) return null;
              return (
                <div className="rounded-md border bg-popover px-2 py-1 text-caption text-popover-foreground shadow-sm">
                  <div className="font-semibold tabular-nums">
                    <bdi dir="ltr">{fmt(p.value)}</bdi>
                  </div>
                  <div className="text-muted-foreground tabular-nums">
                    <bdi dir="ltr">{`−${f.number(p.hoursAgo)}h`}</bdi>
                  </div>
                </div>
              );
            }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={2}
            fill={`url(#${gradId})`}
            dot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CurrenciesWidget() {
  const t = useT();
  const f = useFormat();
  const priceText = (v: number, decimals: number) => (Number.isFinite(v) ? f.number(v.toFixed(decimals)) : DASH);
  const [mode, setMode] = useState<CurrencyMode>(readMode);
  const [liveList] = useLiveRates();
  const set = useMemo(() => resolveCurrencySet(mode, liveList), [mode, liveList]);
  const [picked, setPicked] = useState<string | null>(null);
  const selected = useMemo(() => set.find((c) => c.symbol === picked) ?? set[0]!, [set, picked]);
  const fx = useFx();
  const crypto = useCrypto();
  const manual = useFxRates(fx);
  useHistorySeed(NO_DATES);
  const version = useHistoryVersion();

  const views = useMemo(() => {
    const out = new Map<string, View>();
    for (const c of set) {
      let v: View | undefined;
      if (mode === "crypto") {
        const q = crypto.data?.quotes[c.symbol];
        if (q) v = { price: q.price, change24h: q.changePct, series: crypto.data?.series[c.symbol], manual: false };
      } else if (manual) {
        const row: LiveRow | undefined = liveFiatRow(c.symbol, manual.rates, manual.manual);
        if (row) v = row;
      }
      out.set(c.symbol, v ?? (liveFor(mode, crypto.status, fx.status) ? NONE : sampleView(c.symbol)));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version = new history days arrived
  }, [set, mode, crypto.data, crypto.status, fx.status, manual, version]);
  const view = (symbol: string): View => views.get(symbol) ?? NONE;
  const sel = view(selected.symbol);
  const status = mode === "crypto" ? crypto : fx;

  const choose = (next: CurrencyMode) => {
    if (next === mode) return;
    setMode(next);
    setPicked(null);
    writeMode(next);
  };

  return (
    <Panel
      testId="widget-currencies"
      title={t("core.home.currencies.title")}
      actions={
        <div
          role="group"
          aria-label={t("core.home.currencies.mode_label")}
          data-testid="currency-mode"
          className="inline-flex rounded-lg border bg-muted p-0.5"
        >
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              data-testid={`currency-mode-${m}`}
              onClick={() => choose(m)}
              className={cn(
                "min-h-8 rounded-md px-3 text-caption font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                mode === m
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(k(`core.home.currencies.mode.${m}`))}
            </button>
          ))}
        </div>
      }
    >
      <div className="flex items-end justify-between gap-3" data-testid="currency-selected" data-symbol={selected.symbol}>
        <div className="min-w-0">
          <div className="text-caption text-muted-foreground">
            {t(k(selected.nameKey))} · <bdi dir="ltr">{selected.pair}</bdi>
            {sel.manual ? <ManualBadge /> : null}
          </div>
          <div className="text-h2 font-semibold tabular-nums">
            <bdi dir="ltr">{priceText(sel.price, selected.decimals)}</bdi>
          </div>
        </div>
        <Change value={sel.change24h} className="text-body" />
      </div>

      <MainChart key={selected.symbol} def={selected} view={sel} />

      <ul aria-label={t("core.home.currencies.list_label")} className="flex flex-col divide-y" data-testid="currency-list">
        {set.map((c) => {
          const q = view(c.symbol);
          const active = c.symbol === selected.symbol;
          return (
            <li key={c.symbol}>
              <button
                type="button"
                aria-pressed={active}
                data-testid={`currency-row-${c.symbol}`}
                onClick={() => setPicked(c.symbol)}
                className={cn(
                  "flex min-h-touch w-full items-center gap-3 rounded-md px-2 py-2 text-start transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                  active && "bg-muted",
                )}
              >
                <span
                  dir="ltr"
                  className="inline-flex h-8 min-w-12 items-center justify-center rounded-md bg-primary/10 px-2 text-caption font-semibold text-primary"
                >
                  {c.symbol}
                </span>
                <span className="min-w-0 flex-1 truncate text-body">{t(k(c.nameKey))}</span>
                <Sparkline data={q.series} up={(q.change24h ?? 0) >= 0} />
                <span className="flex w-28 shrink-0 flex-col items-end text-end">
                  <span className="text-body font-medium tabular-nums">
                    <bdi dir="ltr">{priceText(q.price, c.decimals)}</bdi>
                    {q.manual ? <ManualBadge /> : null}
                  </span>
                  <Change value={q.change24h} className="text-caption" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <MarketStatusLine
        status={status.status}
        updatedAt={status.updatedAt}
        source={status.data?.source}
        sampleKey="core.home.currencies.simulated"
      />
      {mode === "fiat" && fx.data?.source.includes("open-er-api") ? <RatesAttribution /> : null}
    </Panel>
  );
}
