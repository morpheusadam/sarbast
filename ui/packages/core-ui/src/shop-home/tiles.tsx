import type { Money, ShopDashboard } from "@sarbast/client-core";
import { baseUnit, currencyScale, useFormat, useT } from "@sarbast/i18n";
import { cn } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";
import { type Go, type Shown, Spark } from "./charts";
import { change, dollarCents } from "./period";

/** How a figure moved, in words and an arrow, never by colour alone. */
export function Change({ amount, prev, costly }: { amount: Money; prev: Money; costly?: boolean }) {
  const t = useT();
  const fmt = useFormat();
  const percent = change(amount.minor, prev.minor);
  if (percent === null) return <span className="text-muted-foreground">{t("core.shophome.no_base")}</span>;
  if (percent === 0) return <span className="text-muted-foreground">{t("core.shophome.same")}</span>;
  const up = percent > 0;
  const Arrow = up ? ArrowUp : ArrowDown;
  const n = fmt.number(String(Math.abs(percent)));
  return (
    <span className={cn("inline-flex items-center gap-1", up !== !!costly ? "text-profit" : "text-loss")}>
      <Arrow aria-hidden className="size-3.5" />
      {t(up ? "core.shophome.more" : "core.shophome.less", { percent: n })}
    </span>
  );
}

interface TileProps {
  label: string;
  value: Money;
  go: Go;
  shown: Shown;
  rate: string | null;
  wide?: boolean;
  spark?: Money[];
  foreign?: Money[];
  children?: ReactNode;
  testId: string;
}

function Tile({ label, value, go, shown, rate, wide, spark, foreign, children, testId }: TileProps) {
  const t = useT();
  const cents = rate && !shown.hidden ? dollarCents(value.minor, rate, currencyScale(baseUnit())) : null;
  return (
    <Link
      {...go}
      data-testid={testId}
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-3 hover:border-primary/60 md:p-4",
        wide && "col-span-2 md:col-span-1",
      )}
    >
      <span className="text-small text-muted-foreground">{label}</span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1">
        <span className="truncate text-h2 font-bold tabular-nums">{shown.amount(value)}</span>
        <span className="text-small text-muted-foreground">{shown.unit(value)}</span>
      </span>
      {foreign?.map((m) => (
        <span key={m.unit} className="text-small font-medium tabular-nums">
          {t("core.shophome.also", { amount: shown.full(m) })}
        </span>
      ))}
      {cents && cents !== "0" ? (
        <span className="text-caption text-muted-foreground">
          {t("core.shophome.about_dollars", { amount: shown.full({ minor: cents as never, unit: "USD" }) })}
        </span>
      ) : null}
      {children ? <span className="flex flex-col gap-0.5 text-small">{children}</span> : null}
      {spark ? (
        <span className="mt-auto pt-1">
          <Spark values={spark} />
        </span>
      ) : null}
    </Link>
  );
}

export function HeadTiles({
  data,
  range,
  shown,
}: {
  data: ShopDashboard;
  range: { from: string; to: string };
  shown: Shown;
}) {
  const t = useT();
  const fmt = useFormat();
  const rate = data.usd_rate?.rate ?? null;
  const search = { period: "custom", from: range.from, to: range.to };
  const { sales, received, cash, profit } = data;
  const owed = (
    [
      ["tile-receivable", "core.shophome.receivable", "/reports/aged_receivables", data.receivable],
      ["tile-payable", "core.shophome.payable", "/reports/aged_payables", data.payable],
    ] as const
  ).flatMap(([testId, label, to, total]) =>
    total && (total.amount.minor !== "0" || total.foreign.length > 0) ? [{ testId, label, to, total }] : [],
  );
  return (
    <div className="grid grid-cols-2 gap-2 md:gap-3 xl:grid-cols-4" data-testid="shop-tiles">
      {sales ? (
        <Tile
          testId="tile-sales"
          wide
          label={t("core.shophome.sales")}
          value={sales.amount}
          go={{ to: "/reports/sales_daily", search }}
          shown={shown}
          rate={rate}
          spark={sales.spark}
          foreign={sales.foreign}
        >
          <Change amount={sales.amount} prev={sales.prev} />
          <span className="text-muted-foreground">
            {t("core.shophome.today_is", { amount: shown.full(sales.today) })}
          </span>
        </Tile>
      ) : null}
      {received ? (
        <Tile
          testId="tile-received"
          label={t("core.shophome.received")}
          value={received.amount}
          go={{ to: "/money", search: { from: range.from, to: range.to, kind: "receipt" } }}
          shown={shown}
          rate={rate}
          spark={received.spark}
          foreign={received.foreign}
        >
          <Change amount={received.amount} prev={received.prev} />
          {received.methods.map((m) => (
            <span key={m.method} className="text-caption text-muted-foreground">
              {t(`core.shophome.method.${m.method}` as never)}: {shown.amount(m.amount)}
            </span>
          ))}
        </Tile>
      ) : null}
      {cash ? (
        <Tile
          testId="tile-cash"
          label={t("core.shophome.cash")}
          value={cash.amount}
          go={{ to: "/reports/bank_accounts" }}
          shown={shown}
          rate={rate}
          spark={cash.spark}
          foreign={cash.foreign}
        >
          <Change amount={cash.amount} prev={cash.start} />
        </Tile>
      ) : null}
      {profit ? (
        <Tile
          testId="tile-profit"
          wide
          label={t("core.shophome.profit")}
          value={profit.amount}
          go={{ to: "/reports/profit_loss", search }}
          shown={shown}
          rate={rate}
          spark={profit.spark}
        >
          <Change amount={profit.amount} prev={profit.prev} />
          {shown.hidden ? null : (
            <span className="text-muted-foreground">
              {t("core.shophome.margin", { percent: fmt.number(profit.margin_pct) })}
            </span>
          )}
          {profit.missing_cost ? <span className="text-warning">{t("core.shophome.incomplete")}</span> : null}
        </Tile>
      ) : null}
      {owed.map((o) => (
        <Tile
          key={o.testId}
          testId={o.testId}
          label={t(o.label)}
          value={o.total.amount}
          go={{ to: o.to }}
          shown={shown}
          rate={rate}
          foreign={o.total.foreign}
        />
      ))}
    </div>
  );
}
