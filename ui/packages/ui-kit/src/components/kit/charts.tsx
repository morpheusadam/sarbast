import { useDirection } from "@base-ui/react/direction-provider";
import { BarChart3Icon, TableIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { useKitLabels } from "./labels";

/** One datum: `value` drives geometry only; `display` is the preformatted text. */
export interface ChartDatum {
  label: string;
  value: number;
  display: string;
}

const W = 600;

function useOrder<T>(data: readonly T[]): T[] {
  // Time and category axes run with the reading direction (UXR-R10).
  return useDirection() === "rtl" ? [...data].reverse() : [...data];
}

export function BarChart({
  data,
  height = 220,
  tone = "primary",
}: {
  data: readonly ChartDatum[];
  height?: number;
  tone?: "primary" | "brand" | "debit" | "credit";
}) {
  const ordered = useOrder(data);
  const max = Math.max(1, ...data.map((d) => Math.abs(d.value)));
  const pad = 24;
  const bw = (W - pad * 2) / Math.max(1, ordered.length);
  const fill = { primary: "fill-primary", brand: "fill-brand", debit: "fill-debit", credit: "fill-credit" }[tone];
  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="h-auto w-full" role="img" aria-hidden>
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <line
          key={f}
          x1={pad}
          x2={W - pad}
          y1={height - 28 - (height - 44) * f}
          y2={height - 28 - (height - 44) * f}
          className="stroke-border"
          strokeDasharray="3 4"
        />
      ))}
      {ordered.map((d, n) => {
        const h = (Math.abs(d.value) / max) * (height - 44);
        const x = pad + n * bw + bw * 0.18;
        return (
          <g key={`${d.label}-${n}`}>
            <rect
              x={x}
              y={height - 28 - h}
              width={bw * 0.64}
              height={Math.max(h, 1)}
              rx={3}
              className={cn(fill, d.value < 0 && "fill-loss")}
            >
              <title>{`${d.label}: ${d.display}`}</title>
            </rect>
            {ordered.length <= 12 ? (
              <text x={x + bw * 0.32} y={height - 10} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                {d.label.length > 10 ? `${d.label.slice(0, 9)}…` : d.label}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

export function LineChart({ data, height = 220 }: { data: readonly ChartDatum[]; height?: number }) {
  const ordered = useOrder(data);
  const gid = useId();
  const values = data.map((d) => d.value);
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const pad = 16;
  const span = max - min || 1;
  const x = (n: number) => pad + (n * (W - pad * 2)) / Math.max(1, ordered.length - 1);
  const y = (v: number) => pad + (1 - (v - min) / span) * (height - pad * 2 - 16);
  const path = ordered.map((d, n) => `${n === 0 ? "M" : "L"}${x(n).toFixed(1)},${y(d.value).toFixed(1)}`).join(" ");
  const area = `${path} L${x(ordered.length - 1).toFixed(1)},${height - 16} L${x(0).toFixed(1)},${height - 16} Z`;
  const step = Math.max(1, Math.ceil(ordered.length / 6));
  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="h-auto w-full" role="img" aria-hidden>
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((f) => (
        <line
          key={f}
          x1={pad}
          x2={W - pad}
          y1={pad + (height - pad * 2 - 16) * f}
          y2={pad + (height - pad * 2 - 16) * f}
          className="stroke-border"
          strokeDasharray="3 4"
        />
      ))}
      <path d={area} fill={`url(#${gid})`} />
      <path d={path} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" />
      {ordered.map((d, n) => (
        <g key={`${d.label}-${n}`}>
          <circle
            cx={x(n)}
            cy={y(d.value)}
            r={ordered.length > 20 ? 2 : 3}
            className="fill-background stroke-primary"
            strokeWidth={1.5}
          >
            <title>{`${d.label}: ${d.display}`}</title>
          </circle>
          {n % step === 0 ? (
            <text x={x(n)} y={height - 2} textAnchor="middle" className="fill-muted-foreground text-[11px]">
              {d.label}
            </text>
          ) : null}
        </g>
      ))}
    </svg>
  );
}

const DONUT_FILLS = [
  "var(--color-primary)",
  "var(--color-brand)",
  "var(--color-info)",
  "var(--color-profit)",
  "var(--color-credit)",
  "var(--color-muted-foreground)",
];

export function DonutChart({
  data,
  centerLabel,
  centerValue,
}: {
  data: readonly ChartDatum[];
  centerLabel?: string;
  centerValue?: string;
}) {
  const total = data.reduce((s, d) => s + Math.max(0, d.value), 0) || 1;
  const r = 70;
  const c = 2 * Math.PI * r;
  const segments = data.reduce<{ d: ChartDatum; n: number; len: number; offset: number }[]>((acc, d, n) => {
    const prev = acc.at(-1);
    const offset = prev ? prev.offset + prev.len : 0;
    acc.push({ d, n, len: (Math.max(0, d.value) / total) * c, offset });
    return acc;
  }, []);
  return (
    <div className="@container">
      <div className="flex flex-col items-center gap-4 @md:flex-row">
        <svg viewBox="0 0 180 180" className="size-40 shrink-0" role="img" aria-hidden>
          <g transform="rotate(-90 90 90)">
            <circle cx={90} cy={90} r={r} fill="none" className="stroke-muted" strokeWidth={22} />
            {segments.map(({ d, n, len, offset }) => (
              <circle
                key={d.label}
                cx={90}
                cy={90}
                r={r}
                fill="none"
                stroke={DONUT_FILLS[n % DONUT_FILLS.length]}
                strokeWidth={22}
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
              >
                <title>{`${d.label}: ${d.display}`}</title>
              </circle>
            ))}
          </g>
          {centerValue ? (
            <text x={90} y={88} textAnchor="middle" className="fill-foreground text-[15px] font-bold">
              {centerValue}
            </text>
          ) : null}
          {centerLabel ? (
            <text x={90} y={108} textAnchor="middle" className="fill-muted-foreground text-[11px]">
              {centerLabel}
            </text>
          ) : null}
        </svg>
        <ul className="flex w-full min-w-0 flex-col gap-1.5 text-small">
          {data.map((d, n) => (
            <li key={d.label} className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden
                className="size-2.5 shrink-0 rounded-sm"
                style={{ background: DONUT_FILLS[n % DONUT_FILLS.length] }}
              />
              <span className="min-w-0 flex-1 truncate">{d.label}</span>
              <bdi dir="ltr" className="tabular-nums text-muted-foreground">
                {d.display}
              </bdi>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Card around a chart with a "view as table" toggle so the data is never
 * locked inside a picture (accessibility + copyable numbers).
 */
export function ChartCard({
  title,
  description,
  data,
  headers,
  actions,
  children,
  className,
  testId,
}: {
  title: string;
  description?: string;
  data: readonly ChartDatum[];
  headers: readonly [string, string];
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const labels = useKitLabels();
  const [asTable, setAsTable] = useState(false);
  return (
    <section
      data-testid={testId}
      className={cn("flex flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground", className)}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-body font-semibold">{title}</h2>
          {description ? <p className="text-caption text-muted-foreground">{description}</p> : null}
        </div>
        <div className="flex items-center gap-1">
          {actions}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-pressed={asTable}
            aria-label={asTable ? labels.viewChart : labels.viewTable}
            title={asTable ? labels.viewChart : labels.viewTable}
            onClick={() => setAsTable((v) => !v)}
          >
            {asTable ? <BarChart3Icon aria-hidden /> : <TableIcon aria-hidden />}
          </Button>
        </div>
      </div>
      {asTable ? (
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-small">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-1.5 text-start font-medium">{headers[0]}</th>
                <th className="py-1.5 text-end font-medium">{headers[1]}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d, n) => (
                <tr key={`${d.label}-${n}`} className="border-b last:border-0">
                  <td className="py-1.5">{d.label}</td>
                  <td className="py-1.5 text-end tabular-nums">
                    <bdi dir="ltr">{d.display}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          {children}
          <span className="sr-only">{data.map((d) => `${d.label}: ${d.display}`).join("; ")}</span>
        </>
      )}
    </section>
  );
}
