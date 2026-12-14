import type { Karat } from "@sarbast/client-gold";
import { baseUnit, dirOf, useFormat, useLocale } from "@sarbast/i18n";
import { Amount } from "@sarbast/ui-kit";
import { CircleCheck, Gem } from "lucide-react";
import { useEffect, useState } from "react";
import { iqdOf, useGoldFormat, useGoldQuery, useGoldT, useRefKarat } from "./lib";

export const DISPLAY_CHANNEL = "sarbast.gold.display";

/** What the counter sends to the customer display; amounts are minor-unit strings. */
export interface DisplayState {
  lines: { name: string; tag: string; karat: Karat | null; fineness?: string; weight: string; total: string }[];
  subtotal: string;
  credit: string;
  due: string;
  paid: string;
  change: string;
  done: string | null;
}

function parse(data: unknown): DisplayState | null {
  if (typeof data !== "string") return null;
  try {
    const v = JSON.parse(data) as DisplayState;
    return Array.isArray(v.lines) ? v : null;
  } catch {
    return null;
  }
}

/** Customer-facing second screen: today's rate and the live basket, large type, no controls. */
export function DisplayScreen() {
  const t = useGoldT();
  const refKarat = useRefKarat();
  const fmt = useFormat();
  const g = useGoldFormat();
  const locale = useLocale();
  const rate = useGoldQuery("gold.rate.today", {});
  const [state, setState] = useState<DisplayState | null>(null);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(DISPLAY_CHANNEL);
    ch.onmessage = (e: MessageEvent) => setState(parse(e.data));
    return () => ch.close();
  }, []);

  const r21 = rate.data?.karats.find((k) => k.karat === refKarat);
  const big = r21 ? (
    <p className="text-h1 font-bold text-brand-text">{t("gold.counter.rate", { rate: g.money(r21.sell) })}</p>
  ) : null;

  return (
    <main
      dir={dirOf(locale)}
      className="flex min-h-dvh flex-col bg-background text-foreground"
      data-testid="gold-display"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b bg-card px-6 py-4">
        <h1 className="flex items-center gap-2 text-h2 font-bold">
          <Gem aria-hidden className="size-6 text-brand-text" />
          {t("gold.display.title")}
        </h1>
        <dl className="flex flex-wrap gap-6">
          {(rate.data?.karats ?? []).map((k) => (
            <div key={k.karat} className="flex flex-col">
              <dt className="text-small text-muted-foreground">{g.karat(k.karat)}</dt>
              <dd className="text-h3 font-semibold">
                <Amount value={fmt.amount(k.sell)} />
              </dd>
            </div>
          ))}
        </dl>
      </header>
      <section className="flex flex-1 flex-col gap-4 p-6" aria-live="polite">
        {state?.done && state.lines.length === 0 ? (
          <div className="m-auto flex flex-col items-center gap-3 text-center">
            <CircleCheck aria-hidden className="size-16 text-profit" />
            <p className="text-h1 font-bold">{t("gold.display.thanks")}</p>
            <p className="text-h3 text-muted-foreground">{t("gold.counter.done", { number: state.done })}</p>
          </div>
        ) : !state || state.lines.length === 0 ? (
          <div className="m-auto flex flex-col items-center gap-3 text-center">
            <p className="text-h1 font-bold">{t("gold.display.welcome")}</p>
            {big}
          </div>
        ) : (
          <>
            {big}
            <ul className="flex flex-col divide-y rounded-2xl border bg-card">
              {state.lines.map((l) => (
                <li key={l.tag} className="flex items-center justify-between gap-4 px-5 py-4 text-h3">
                  <span className="flex flex-col">
                    <span className="font-semibold">{l.name}</span>
                    <span className="text-body text-muted-foreground">
                      {l.karat ? g.karat(l.karat) : `${l.fineness ?? ""}‰`}
                      <span className="ms-3">{g.grams(l.weight)}</span>
                    </span>
                  </span>
                  <Amount value={fmt.amount(iqdOf(l.total))} />
                </li>
              ))}
            </ul>
            <dl className="ms-auto flex w-full max-w-md flex-col gap-2 text-h3">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{t("gold.counter.trade_credit")}</dt>
                <dd>
                  <Amount value={fmt.amount(iqdOf(state.credit))} tone="credit" />
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-t pt-2 text-h1 font-bold">
                <dt>{t("gold.counter.due")}</dt>
                <dd>
                  <Amount value={fmt.amount(iqdOf(state.due))} unit={fmt.currency(baseUnit())} />
                </dd>
              </div>
              {state.change && state.change !== "0" ? (
                <div className="flex justify-between gap-4 text-h2 font-semibold">
                  <dt>{t("gold.counter.change")}</dt>
                  <dd>
                    <Amount value={fmt.amount(iqdOf(state.change))} tone="profit" />
                  </dd>
                </div>
              ) : null}
            </dl>
          </>
        )}
      </section>
    </main>
  );
}
