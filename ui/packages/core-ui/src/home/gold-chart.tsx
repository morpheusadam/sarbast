import { dirOf, useFormat, useLocale, useT, type MessageKey } from "@sarbast/i18n";
import { useId, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { goldDates, goldUnitPrice, liveGoldSeries } from "../market/derive";
import { useHistoryVersion } from "../market/history";
import { useHistorySeed, useMetals } from "../market/live";
import { Panel } from "../ui";
import {
  GOLD_RANGES,
  type GoldRange,
  type GoldUnit,
  goldSeries,
  type SeriesPoint,
  seriesChange,
} from "./market-data";
import { MarketStatusLine } from "./market-status";
import { ChangeBadge, DOWN_CLASS, UP_CLASS } from "./metals";

const key = (k: string) => k as MessageKey;
const UNITS: readonly GoldUnit[] = ["gram18", "ounce"];

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  render,
  testId,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  render: (v: T) => string;
  testId: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      className="inline-flex rounded-lg border bg-muted p-0.5"
    >
      {options.map((o) => {
        const on = o === value;
        return (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={on}
            data-testid={`${testId}-${o}`}
            onClick={() => onChange(o)}
            className={`min-h-8 rounded-md px-2.5 text-caption font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
              on ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {render(o)}
          </button>
        );
      })}
    </div>
  );
}

interface TipProps {
  active?: boolean;
  payload?: { payload: SeriesPoint }[];
  unit: GoldUnit;
}

function GoldTooltip({ active, payload, unit }: TipProps) {
  const t = useT();
  const f = useFormat();
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-popover-foreground shadow-md">
      <div className="text-caption text-muted-foreground">{f.date(p.date)}</div>
      <div className="text-body font-semibold tabular-nums">
        {t(key(`core.home.gold.price_${unit}`), { value: f.number(p.price.toFixed(2)) })}
      </div>
    </div>
  );
}

export function GoldChartWidget() {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const rtl = dirOf(locale) === "rtl";
  const [range, setRange] = useState<GoldRange>("1m");
  const [unit, setUnit] = useState<GoldUnit>("ounce");
  const gradId = `gold-fill-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const metals = useMetals();
  const dates = useMemo(() => goldDates(range), [range]);
  useHistorySeed(dates);
  const version = useHistoryVersion();
  const liveOunce = metals.data?.prices.XAU;
  const liveSeries = useMemo(
    () => liveGoldSeries(range, unit, liveOunce),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version = new history days arrived
    [range, unit, liveOunce, version],
  );
  const sampleChart = liveSeries.length < 2;
  const series = useMemo(() => (sampleChart ? goldSeries(range, unit) : liveSeries), [sampleChart, liveSeries, range, unit]);
  const change = seriesChange(series);
  const current = liveOunce === undefined ? change.current : goldUnitPrice(liveOunce, unit);
  const { abs, pct } = change;
  const up = abs >= 0;
  const stroke = "var(--color-brand)";
  const prices = series.map((p) => p.price);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const pad = (hi - lo) * 0.15 || 1;

  return (
    <Panel
      title={t("core.home.gold.title")}
      testId="widget-gold-chart"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label={t("core.home.gold.unit_label")}
            testId="gold-unit"
            value={unit}
            options={UNITS}
            onChange={setUnit}
            render={(u) => t(key(`core.home.gold.unit.${u}`))}
          />
          <Segmented
            label={t("core.home.gold.range_label")}
            testId="gold-range"
            value={range}
            options={GOLD_RANGES}
            onChange={setRange}
            render={(r) => t(key(`core.home.gold.range.${r}`))}
          />
        </div>
      }
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-title font-semibold tabular-nums" data-testid="gold-current">
          {t(key(`core.home.gold.price_${unit}`), { value: f.number(current.toFixed(2)) })}
        </span>
        {liveOunce !== undefined && sampleChart ? null : (
          <span
            className={`inline-flex items-center gap-2 text-caption tabular-nums ${up ? UP_CLASS : DOWN_CLASS}`}
            title={t("core.home.gold.change_range")}
            data-testid="gold-change"
          >
            <span dir="ltr">
              {up ? "+" : "−"}
              {f.number(Math.abs(abs).toFixed(2))}
            </span>
            <ChangeBadge pct={pct} />
          </span>
        )}
      </div>
      <div
        className="h-64 w-full"
        dir="ltr"
        role="img"
        aria-label={t("core.home.gold.chart_label")}
      >
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={stroke} stopOpacity={0.35} />
                <stop offset="100%" stopColor={stroke} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              reversed={rtl}
              tickFormatter={(d: string) => (range === "1y" ? f.month(d) : f.day(d))}
              tickLine={false}
              axisLine={false}
              minTickGap={32}
              tick={{ fill: "var(--color-muted-foreground)", fontSize: 11 }}
            />
            <YAxis
              orientation={rtl ? "right" : "left"}
              domain={[lo - pad, hi + pad]}
              tickFormatter={(v: number) => f.number(Math.round(v))}
              tickLine={false}
              axisLine={false}
              width={52}
              tick={{ fill: "var(--color-muted-foreground)", fontSize: 11 }}
            />
            <Tooltip
              cursor={{ stroke: "var(--color-border-strong)", strokeDasharray: "3 3" }}
              content={<GoldTooltip unit={unit} />}
            />
            <Area
              type="monotone"
              dataKey="price"
              stroke={stroke}
              strokeWidth={2}
              fill={`url(#${gradId})`}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--color-background)" }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {liveOunce !== undefined && sampleChart ? (
        <p className="text-caption text-muted-foreground">{t("core.home.market.no_chart")}</p>
      ) : null}
      <MarketStatusLine
        status={metals.status}
        updatedAt={metals.updatedAt}
        source={metals.data?.source}
        sampleKey="core.home.gold.sample_note"
      />
    </Panel>
  );
}
