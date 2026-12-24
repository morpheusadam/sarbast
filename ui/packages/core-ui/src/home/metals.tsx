import { useFormat, useT, type MessageKey } from "@sarbast/i18n";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { useMemo } from "react";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { liveMetalQuotes } from "../market/derive";
import { useHistoryVersion } from "../market/history";
import { useHistorySeed, useMetals } from "../market/live";
import { Panel } from "../ui";
import { metalOrder, useLiveRates } from "./live-rates";
import { type MetalId, metalQuotes } from "./market-data";
import { MarketStatusLine } from "./market-status";

const key = (k: string) => k as MessageKey;

export const UP_CLASS = "text-profit";
export const DOWN_CLASS = "text-loss";
const UP_COLOR = "var(--profit)";
const DOWN_COLOR = "var(--loss)";

/** Dot colour per metal (decorative; the name is always shown). */
const DOT: Record<MetalId, string> = {
  gold18: "#d4a72c",
  gold24: "#f0c43c",
  silver: "#9aa3ad",
  platinum: "#6b7f99",
  palladium: "#8a8f98",
  copper: "#c0713f",
};

/** Signed percent with arrow icon; colour is never the only cue (arrow + sign). */
export function ChangeBadge({ pct, className = "" }: { pct: number; className?: string }) {
  const t = useT();
  const f = useFormat();
  const dir = pct > 0 ? "up" : pct < 0 ? "down" : "flat";
  const Icon = dir === "up" ? ArrowUpRight : dir === "down" ? ArrowDownRight : Minus;
  const tone = dir === "up" ? UP_CLASS : dir === "down" ? DOWN_CLASS : "text-muted-foreground";
  const sign = dir === "up" ? "+" : dir === "down" ? "−" : "";
  return (
    <span
      className={`inline-flex items-center gap-0.5 font-medium tabular-nums ${tone} ${className}`}
      dir="ltr"
      title={dir === "flat" ? undefined : t(key(`core.home.gold.${dir}`))}
    >
      <Icon className="size-4" aria-hidden />
      {sign}
      {f.number(Math.abs(pct).toFixed(2))}%
    </span>
  );
}

function Spark({ data, up }: { data: number[]; up: boolean }) {
  if (data.length < 2) return <div className="h-8 w-20 shrink-0" aria-hidden />;
  const points = data.map((v, i) => ({ i, v }));
  return (
    <div className="h-8 w-20 shrink-0" dir="ltr" aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
          <Line
            type="monotone"
            dataKey="v"
            stroke={up ? UP_COLOR : DOWN_COLOR}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

const SAMPLE = metalQuotes().map((q) => ({ ...q, changePct: q.changePct as number | null }));
const DASH = "\u2013";
const NO_DATES: readonly string[] = [];

export function MetalsWidget() {
  const t = useT();
  const f = useFormat();
  const metals = useMetals();
  useHistorySeed(NO_DATES);
  const version = useHistoryVersion();
  const [liveList] = useLiveRates();
  const quotes = useMemo(
    () => {
      const all = metals.data ? liveMetalQuotes(metals.data.prices) : SAMPLE;
      const order = metalOrder(liveList);
      if (!order) return all;
      return order.flatMap((id) => all.filter((q) => q.id === id));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version = new history days arrived
    [metals.data, version, liveList],
  );
  return (
    <Panel title={t("core.home.metals.title")} testId="widget-metals">
      <ul className="flex flex-col divide-y" aria-label={t("core.home.metals.title")}>
        {quotes.map((q) => {
          const name = t(key(`core.home.metals.${q.id}`));
          const unit = t(key(`core.home.metals.unit.${q.unit}`));
          return (
            <li key={q.id} className="flex items-center gap-3 py-2" data-testid={`metal-row-${q.id}`}>
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: DOT[q.id] }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-body font-medium">{name}</span>
              <Spark data={q.spark} up={(q.changePct ?? 0) >= 0} />
              <span className="flex w-28 shrink-0 flex-col items-end text-end">
                <span className="text-body font-semibold tabular-nums">
                  {t("core.home.metals.price", { value: f.number(q.price.toFixed(2)), unit })}
                </span>
                {q.changePct === null ? (
                  <span className="text-caption text-muted-foreground" aria-hidden>
                    {DASH}
                  </span>
                ) : (
                  <ChangeBadge pct={q.changePct} className="text-caption" />
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <MarketStatusLine
        status={metals.status}
        updatedAt={metals.updatedAt}
        source={metals.data?.source}
        sampleKey="core.home.gold.sample_note"
      />
    </Panel>
  );
}
