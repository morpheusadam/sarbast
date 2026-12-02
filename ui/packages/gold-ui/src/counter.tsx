import { capQuery } from "@sarbast/client-core";
import { useGoldClient } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { EmptyState } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Gem } from "lucide-react";

/**
 * Counter (POS) skeleton, UX-Blueprint §6.4: rate header, lines 62% / totals 38%,
 * action bar. Empty in M0; the sale flow arrives in M2.
 */
export function CounterScreen() {
  const t = useT();
  const fmt = useFormat();
  const rate = useQuery(capQuery(useGoldClient(), "gold.rate.today", {}));

  return (
    <section className="flex h-full min-h-0 flex-col" data-geo="counter">
      <header className="flex items-center justify-between gap-4 border-b bg-card px-4 py-3">
        <h1 className="text-h2 font-bold">{t("gold.counter.title")}</h1>
        <p className="text-brand-text font-semibold tabular-nums" data-testid="counter-rate">
          {rate.data
            ? t("gold.counter.rate", {
                rate: `${fmt.number(rate.data.per_gram_750.minor)} ${t("core.money.irr")}`,
              })
            : " "}
        </p>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 counter:grid-cols-[62fr_38fr]">
        <div className="min-h-0 overflow-auto p-4">
          <h2 className="sr-only">{t("gold.counter.lines")}</h2>
          <EmptyState icon={Gem} title={t("gold.counter.lines")}>
            {t("gold.counter.empty")}
          </EmptyState>
        </div>
        <aside className="border-t bg-muted p-4 counter:border-t-0 counter:border-s">
          <h2 className="text-h3 font-semibold">{t("gold.counter.total")}</h2>
          <p className="mt-2 text-display font-bold tabular-nums">{fmt.number("0")}</p>
        </aside>
      </div>
    </section>
  );
}
