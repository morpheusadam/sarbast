import { decCmp } from "@sarbast/client-core";
import type { KaratRate } from "@sarbast/client-gold";
import { type MessageKey, useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  ChartCard,
  Input,
  LineChart,
  QueryState,
  StatCard,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { Coins, Save, Scale, TrendingUp } from "lucide-react";
import { useId, useState } from "react";
import { plot, positiveError, toMinor, useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery } from "./lib";
import { Panel, Screen, walkForm } from "./ui";

type Draft = Record<number, { buy: string; sell: string }>;
const SIDES = ["buy", "sell"] as const;

function RatesForm({ karats }: { karats: readonly KaratRate[] }) {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const id = useId();
  const save = useGoldMutation("gold.rate.set");
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<Draft>(() =>
    Object.fromEntries(karats.map((k) => [k.karat, { buy: k.buy.minor, sell: k.sell.minor }])),
  );

  const errors = karats.map((k) => {
    const d = draft[k.karat] ?? { buy: "", sell: "" };
    const buy = toMinor(d.buy);
    const sell = toMinor(d.sell);
    const buyErr = positiveError(buy, d.buy);
    const sellErr = positiveError(sell, d.sell);
    const order: MessageKey | null =
      !buyErr && !sellErr && buy && sell && decCmp(buy, sell) > 0 ? "gold.error.rate.buy_above_sell" : null;
    return { karat: k.karat, buy, sell, buyErr, sellErr: sellErr ?? order };
  });
  const invalid = errors.some((e) => e.buyErr || e.sellErr);
  const dirty = karats.some((k) => draft[k.karat]?.buy !== k.buy.minor || draft[k.karat]?.sell !== k.sell.minor);

  const submit = () => {
    setTried(true);
    if (invalid) return;
    save.mutate(
      {
        karats: errors.flatMap((e) =>
          e.buy && e.sell ? [{ karat: e.karat, buy_minor: e.buy, sell_minor: e.sell }] : [],
        ),
      },
      {
        onSuccess: () => toast.add({ title: t("gold.rates.saved"), type: "success" }),
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const set = (karat: number, field: "buy" | "sell", value: string) =>
    setDraft((d) => ({ ...d, [karat]: { buy: d[karat]?.buy ?? "", sell: d[karat]?.sell ?? "", [field]: value } }));

  return (
    <Panel
      title={t("gold.rates.edit")}
      actions={<StatusChip tone="info">{t("gold.rates.per_gram")}</StatusChip>}
      testId="rates-form"
    >
      <form
        noValidate
        className="contents"
        onKeyDown={walkForm}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-small">
            <caption className="sr-only">{t("gold.rates.edit")}</caption>
            <thead>
              <tr className="border-b text-muted-foreground">
                <th scope="col" className="py-2 text-start font-medium">
                  {t("gold.rates.karat")}
                </th>
                <th scope="col" className="py-2 text-start font-medium">
                  {t("gold.rates.buy")}
                </th>
                <th scope="col" className="py-2 text-start font-medium">
                  {t("gold.rates.sell")}
                </th>
                <th scope="col" className="py-2 text-end font-medium">
                  {t("gold.rates.spread")}
                </th>
              </tr>
            </thead>
            <tbody>
              {errors.map((e) => {
                const d = draft[e.karat] ?? { buy: "", sell: "" };
                const spread = e.buy && e.sell ? (BigInt(e.sell) - BigInt(e.buy)).toString() : "0";
                return (
                  <tr key={e.karat} className="border-b last:border-0">
                    <th scope="row" className="py-2 pe-3 text-start font-semibold">
                      {g.karat(e.karat)}
                    </th>
                    {SIDES.map((f) => {
                      const err = tried ? (f === "buy" ? e.buyErr : e.sellErr) : null;
                      return (
                        <td key={f} className="py-2 pe-3 align-top">
                          <Input
                            dir="ltr"
                            inputMode="numeric"
                            aria-label={t(f === "buy" ? "gold.rates.buy_for" : "gold.rates.sell_for", {
                              karat: g.karat(e.karat),
                            })}
                            aria-invalid={err ? true : undefined}
                            aria-describedby={err ? `${id}-${e.karat}-${f}` : undefined}
                            value={d[f]}
                            onChange={(ev) => set(e.karat, f, ev.target.value)}
                            className="min-w-28 tabular-nums"
                            data-testid={`rate-${f}-${e.karat}`}
                          />
                          {err ? (
                            <p id={`${id}-${e.karat}-${f}`} className="mt-1 text-caption text-destructive">
                              {t(err)}
                            </p>
                          ) : null}
                        </td>
                      );
                    })}
                    <td className="py-2 text-end align-top">
                      <Amount value={fmt.number(spread)} className="leading-9" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-end gap-3">
          {dirty ? <span className="text-caption text-warning">{t("gold.common.unsaved")}</span> : null}
          <Button type="submit" disabled={save.isPending || !dirty} data-testid="rates-save">
            <Save aria-hidden />
            {t("gold.rates.save")}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** Today's buy/sell rate per karat, edited by the owner; with the 30-day trend of 21k. */
export function RatesScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const rate = useGoldQuery("gold.rate.today", {});
  const dash = useGoldQuery("gold.dashboard", {});
  const r = rate.data;
  const r21 = r?.karats.find((k) => k.karat === 21);
  const history = (dash.data?.rate_history ?? []).map((h) => ({
    label: fmt.day(h.date),
    value: plot(h.sell_21),
    display: fmt.amount(h.sell_21),
  }));

  return (
    <Screen title={t("gold.rates.title")} description={t("gold.rates.description")} testId="gold-rates">
      <QueryState
        pending={rate.isPending}
        error={rate.error ? errorText(rate.error) : null}
        onRetry={() => rate.refetch()}
        rows={6}
      >
        {r ? (
          <>
            <div className="grid gap-4 md:grid-cols-3">
              <StatCard
                label={t("gold.rates.sell_21")}
                icon={Coins}
                value={r21 ? <Amount value={fmt.amount(r21.sell)} unit={fmt.currency("IQD")} /> : null}
              />
              <StatCard
                label={t("gold.rates.mithqal")}
                icon={Scale}
                value={<Amount value={fmt.amount(r.mithqal_21)} unit={fmt.currency("IQD")} />}
              />
              <StatCard
                label={t("gold.rates.change")}
                icon={TrendingUp}
                value={<bdi dir="ltr">{g.pct(r.change_pct)}</bdi>}
                hint={t("gold.rates.as_of", { date: fmt.date(r.date) })}
              />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <RatesForm key={JSON.stringify(r.karats)} karats={r.karats} />
              <ChartCard
                title={t("gold.rates.trend")}
                description={t("gold.rates.trend_hint")}
                headers={[t("gold.common.date"), t("gold.rates.sell_21")]}
                data={history}
                testId="chart-gold-rate"
              >
                <LineChart data={history} />
              </ChartCard>
            </div>
          </>
        ) : null}
      </QueryState>
    </Screen>
  );
}
