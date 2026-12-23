import { useFormat, useT, type MessageKey } from "@sarbast/i18n";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { Panel } from "../ui";
import { type MetalId, metalQuotes } from "./market-data";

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

const QUOTES = metalQuotes();

export function MetalsWidget() {
  const t = useT();
  const f = useFormat();
  return (
    <Panel title={t("core.home.metals.title")} testId="widget-metals">
      <ul className="flex flex-col divide-y" aria-label={t("core.home.metals.title")}>
        {QUOTES.map((q) => {
          const name = t(key(`core.home.metals.${q.id}`));
          const unit = t(key(`core.home.metals.unit.${q.unit}`));
          return (
            <li key={q.id} className="flex items-center gap-3 py-2" data-testid={`metal-row-${q.id}`}>
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: DOT[q.id] }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-body font-medium">{name}</span>
              <Spark data={q.spark} up={q.changePct >= 0} />
              <span className="flex w-28 shrink-0 flex-col items-end text-end">
                <span className="text-body font-semibold tabular-nums">
                  {t("core.home.metals.price", { value: f.number(q.price.toFixed(2)), unit })}
                </span>
                <ChangeBadge pct={q.changePct} className="text-caption" />
              </span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
