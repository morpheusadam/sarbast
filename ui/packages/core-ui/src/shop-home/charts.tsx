import type { Money } from "@sarbast/client-core";
import { useFormat, useLocale, useT } from "@sarbast/i18n";
import { Button, cn, useFormFactor } from "@sarbast/ui-kit";
import { Link, type LinkProps, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useMoney } from "../lib";

export type Go = Pick<LinkProps, "to" | "params" | "search">;

/** Money on the home: hidden behind dots while the owner has the eye closed. */
export function useShown(hidden: boolean) {
  const fmt = useFormat();
  const locale = useLocale();
  const money = useMoney();
  const whole = (m: Money) => (hidden ? "•••" : money.full(m));
  return {
    hidden,
    full: whole,
    amount: (m: Money) => (hidden ? "•••" : money.amount(m)),
    unit: (m: Money) => fmt.currency(m.unit),
    /** Short form for an axis: 12.4 million. */
    short: (value: number) =>
      hidden ? "•••" : fmt.digits(new Intl.NumberFormat(locale, { notation: "compact" }).format(value)),
  };
}
export type Shown = ReturnType<typeof useShown>;

/** Major units of an amount as a number, only for the height of a mark. */
export function plot(m: Money | undefined): number {
  return m ? Number(m.minor) : 0;
}

export interface Series {
  label: string;
  /** A CSS colour token. */
  color: string;
}

export interface Column {
  key: string;
  label: string;
  /** Short caption under the column. */
  tick: string;
  values: (Money | undefined)[];
  go: Go;
}

/**
 * Columns from a zero line, one or two series on one axis. Pointing at or focusing a column names it above the
 * chart; clicking opens its report (on a phone the first tap names it and a link opens it). The table view holds
 * the same figures.
 */
export function ColumnChart({
  series,
  columns,
  shown,
  testId,
}: {
  series: Series[];
  columns: Column[];
  shown: Shown;
  testId: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  const phone = useFormFactor() === "compact";
  const [active, setActive] = useState<string | null>(null);
  const [table, setTable] = useState(false);
  const all = columns.flatMap((c) => c.values.map((v) => plot(v)));
  const max = Math.max(0, ...all);
  const min = Math.min(0, ...all);
  const span = max - min || 1;
  const zero = (max / span) * 100;
  const current = columns.find((c) => c.key === active) ?? columns.at(-1);
  const every =
    columns.length <= 6 ? (phone ? 2 : 1) : Math.ceil(columns.length / (phone || columns.length <= 14 ? 5 : 10));

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small">
        {series.length > 1
          ? series.map((s) => (
              <span key={s.label} className="flex items-center gap-1.5 text-muted-foreground">
                <span aria-hidden className="size-2.5 rounded-sm" style={{ background: s.color }} />
                {s.label}
              </span>
            ))
          : null}
        <Button variant="ghost" size="sm" className="ms-auto" aria-pressed={table} onClick={() => setTable((v) => !v)}>
          {t(table ? "core.shophome.as_chart" : "core.shophome.as_table")}
        </Button>
      </div>
      {table ? (
        <div className="max-h-56 overflow-auto">
          <table className="w-full text-small">
            <thead>
              <tr>
                <th scope="col" className="py-1 text-start font-medium">
                  {t("core.shophome.date")}
                </th>
                {series.map((s) => (
                  <th key={s.label} scope="col" className="py-1 text-end font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {columns.map((c) => (
                <tr key={c.key} className="border-t">
                  <th scope="row" className="py-1 text-start font-normal">
                    <Link {...c.go} className="underline-offset-4 hover:underline">
                      {c.label}
                    </Link>
                  </th>
                  {series.map((s, i) => (
                    <td key={s.label} className="py-1 text-end tabular-nums">
                      {c.values[i] ? shown.amount(c.values[i] as Money) : ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <p className="flex min-h-6 flex-wrap items-center gap-x-3 text-small" aria-live="polite">
            {current ? (
              <>
                <span className="font-medium">{current.label}</span>
                {series.map((s, i) =>
                  current.values[i] ? (
                    <span key={s.label} className="tabular-nums text-muted-foreground">
                      {s.label}: {shown.full(current.values[i] as Money)}
                    </span>
                  ) : null,
                )}
                {phone ? (
                  <Link {...current.go} className="font-medium underline underline-offset-4">
                    {t("core.shophome.open")}
                  </Link>
                ) : null}
              </>
            ) : null}
          </p>
          <div className="flex gap-2">
            <div
              aria-hidden
              className="flex h-40 w-14 shrink-0 flex-col justify-between whitespace-nowrap text-end text-caption text-muted-foreground"
            >
              <span>{shown.short(max)}</span>
              <span>{shown.short(min)}</span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="relative flex h-40 items-stretch gap-px md:gap-0.5">
                <span aria-hidden className="absolute inset-x-0 top-0 border-t border-border/60" />
                <span aria-hidden className="absolute inset-x-0 border-t" style={{ top: `${zero}%` }} />
                {columns.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    aria-label={`${c.label}: ${series
                      .map((s, i) => (c.values[i] ? `${s.label} ${shown.full(c.values[i] as Money)}` : ""))
                      .join(" ")}`}
                    className={cn(
                      "relative min-w-0 flex-1 rounded-sm",
                      current?.key === c.key ? "bg-muted" : "hover:bg-muted/60",
                    )}
                    onPointerEnter={() => setActive(c.key)}
                    onFocus={() => setActive(c.key)}
                    onClick={() => (phone ? setActive(c.key) : void navigate(c.go))}
                  >
                    <span className="absolute inset-0 flex justify-center gap-px px-px">
                      {series.map((s, i) => {
                        const v = plot(c.values[i]);
                        const height = (Math.abs(v) / span) * 100;
                        return (
                          <span key={s.label} className="relative h-full min-w-0 max-w-6 flex-1">
                            {v !== 0 ? (
                              <span
                                className={cn("absolute inset-x-0", v > 0 ? "rounded-t-sm" : "rounded-b-sm")}
                                style={{
                                  background: v > 0 ? s.color : "var(--loss)",
                                  top: `${v > 0 ? zero - height : zero}%`,
                                  height: `max(2px, ${height}%)`,
                                }}
                              />
                            ) : null}
                          </span>
                        );
                      })}
                    </span>
                  </button>
                ))}
              </div>
              <div aria-hidden className="flex gap-px text-caption text-muted-foreground md:gap-0.5">
                {columns.map((c, i) => (
                  <span key={c.key} className="min-w-0 flex-1 overflow-visible whitespace-nowrap">
                    {(columns.length - 1 - i) % every === 0 ? c.tick : ""}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** A small line under a headline figure; time runs with the reading direction. */
export function Spark({ values }: { values: Money[] }) {
  const ys = values.map((v) => plot(v));
  const max = Math.max(...ys, 0);
  const min = Math.min(...ys, 0);
  const span = max - min || 1;
  const points = ys.map((y, i) => `${(i / Math.max(1, ys.length - 1)) * 100},${22 - ((y - min) / span) * 20}`);
  return (
    <svg aria-hidden viewBox="0 0 100 24" preserveAspectRatio="none" className="h-6 w-full rtl:-scale-x-100">
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke="var(--chart-sales)"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export interface Bar {
  key: string;
  label: string;
  value: number;
  text: ReactNode;
  go: Go;
}

/** Sorted horizontal bars, each a link; they grow from the start edge. */
export function BarList({ rows, color, testId }: { rows: Bar[]; color: string; testId: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="flex flex-col gap-1" data-testid={testId}>
      {rows.map((r) => (
        <li key={r.key}>
          <Link {...r.go} className="flex min-h-touch flex-col justify-center gap-1 rounded-md px-1 hover:bg-muted">
            <span className="flex items-baseline justify-between gap-3">
              <span className="truncate">{r.label}</span>
              <span className="shrink-0 text-small font-medium tabular-nums">{r.text}</span>
            </span>
            <span aria-hidden className="h-2 w-full">
              <span
                className="block h-full rounded-e-sm"
                style={{ background: color, width: `${Math.max(0, (r.value / max) * 100)}%` }}
              />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
