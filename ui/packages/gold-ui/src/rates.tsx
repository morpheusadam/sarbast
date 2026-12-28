import { decCmp } from "@sarbast/client-core";
import type { KaratRate, MetalRate } from "@sarbast/client-gold";
import { baseUnit, type MessageKey, useFormat } from "@sarbast/i18n";
import {
  Amount,
  Button,
  ChartCard,
  NumberInput,
  LineChart,
  QueryState,
  StatCard,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { type UiModule, useModules } from "@sarbast/sdk";
import { Coins, Save, Scale, TrendingUp } from "lucide-react";
import { useId, useState } from "react";
import {
  plot,
  positiveError,
  toMinor,
  workingDay,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  useGoldT,
  useRefKarat,
} from "./lib";
import { CurrencyDialog, OnlinePricesDialog } from "./rates-extra";
import { Panel, Screen, TextField, walkForm } from "./ui";

type Draft = Record<number, { buy: string; sell: string }>;
type MetalDraft = Record<string, { buy: string; sell: string }>;
const METALS = ["silver", "platinum"] as const;
const SIDES = ["buy", "sell"] as const;

/** A rate that was never set comes back as 0; the form shows it as an empty box. */
const savedRate = (minor: string) => (minor === "0" ? "" : minor);

/** USD cents as the text typed in the ounce box ("4650.25"; empty when none is set). */
function centsText(minor: string | undefined): string {
  if (!minor || minor === "0") return "";
  const n = BigInt(minor);
  return `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
}

type PriceHook = NonNullable<UiModule["useMetalPrice"]>;

/** The live world price beside the ounce box. It only fills the box; the owner still saves. */
function WorldOunce(props: { current: string; onUse: (usd: string) => void }) {
  const hook = useModules().enabled.find((m) => m.useMetalPrice)?.useMetalPrice;
  return hook ? <WorldOunceOffer {...props} usePrice={hook} /> : null;
}

export function WorldOunceOffer({
  current,
  onUse,
  usePrice,
}: {
  current: string;
  onUse: (usd: string) => void;
  usePrice: PriceHook;
}) {
  const t = useGoldT();
  const fmt = useFormat();
  const live = usePrice("XAU");
  if (!live) return null;
  const at = new Date(live.updatedAt);
  const clock = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
  // a price of another day (closed market, no internet) says so
  const time = day === workingDay() ? clock : `${fmt.date(day)} ${clock}`;
  return (
    <div className="flex flex-wrap items-center gap-2 text-small" data-testid="world-ounce">
      <span>{t("gold.rates.world_now", { price: live.usd, time })}</span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={current === live.usd}
        onClick={() => onUse(live.usd)}
        data-testid="world-ounce-use"
      >
        {t("gold.rates.world_use")}
      </Button>
    </div>
  );
}

function RatesForm({
  karats,
  metals,
  ounce,
}: {
  karats: readonly KaratRate[];
  metals: readonly MetalRate[];
  ounce: string;
}) {
  const t = useGoldT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const id = useId();
  const save = useGoldMutation("gold.rate.set");
  const [tried, setTried] = useState(false);
  const todayIso = workingDay();
  const [rateDate, setRateDate] = useState(todayIso);
  const [oz, setOz] = useState(() => centsText(ounce));
  const [draft, setDraft] = useState<Draft>(() =>
    Object.fromEntries(karats.map((k) => [k.karat, { buy: savedRate(k.buy.minor), sell: savedRate(k.sell.minor) }])),
  );

  const [metalDraft, setMetalDraft] = useState<MetalDraft>(() =>
    Object.fromEntries(
      METALS.map((m) => {
        const r = metals.find((x) => x.metal === m);
        return [m, { buy: r?.buy.minor ?? "", sell: r?.sell.minor ?? "" }];
      }),
    ),
  );
  const metalErrors = METALS.map((m) => {
    const d = metalDraft[m] ?? { buy: "", sell: "" };
    const blank = !d.buy.trim() && !d.sell.trim();
    const buy = toMinor(d.buy);
    const sell = toMinor(d.sell);
    const buyErr = blank ? null : positiveError(buy, d.buy);
    const sellErr = blank ? null : positiveError(sell, d.sell);
    const order: MessageKey | null =
      !buyErr && !sellErr && buy && sell && decCmp(buy, sell) > 0 ? "gold.error.rate.buy_above_sell" : null;
    return { metal: m, blank, buy, sell, buyErr, sellErr: sellErr ?? order };
  });

  const noneSet =
    karats.every((k) => !draft[k.karat]?.buy.trim() && !draft[k.karat]?.sell.trim()) &&
    metalErrors.every((m) => m.blank);
  const errors = karats.map((k) => {
    const d = draft[k.karat] ?? { buy: "", sell: "" };
    const buy = toMinor(d.buy);
    const sell = toMinor(d.sell);
    // A karat the shop has never priced may stay empty; one that has a rate cannot be emptied.
    const blank = !d.buy.trim() && !d.sell.trim() && !savedRate(k.buy.minor) && !savedRate(k.sell.minor);
    const buyErr = blank && !noneSet ? null : positiveError(buy, d.buy);
    const sellErr = blank && !noneSet ? null : positiveError(sell, d.sell);
    const order: MessageKey | null =
      !buyErr && !sellErr && buy && sell && decCmp(buy, sell) > 0 ? "gold.error.rate.buy_above_sell" : null;
    return { karat: k.karat, buy, sell, buyErr, sellErr: sellErr ?? order };
  });
  const ozMinor = oz.trim() ? toMinor(oz, "USD") : null;
  const ozErr = oz.trim() ? positiveError(ozMinor, oz, true) : null;
  const invalid =
    errors.some((e) => e.buyErr || e.sellErr) ||
    metalErrors.some((e) => e.buyErr || e.sellErr) ||
    ozErr !== null ||
    !rateDate ||
    rateDate > todayIso;
  const dirty =
    oz !== centsText(ounce) ||
    METALS.some((m) => {
      const r = metals.find((x) => x.metal === m);
      return (
        (metalDraft[m]?.buy ?? "") !== (r?.buy.minor ?? "") || (metalDraft[m]?.sell ?? "") !== (r?.sell.minor ?? "")
      );
    }) ||
    karats.some(
      (k) => draft[k.karat]?.buy !== savedRate(k.buy.minor) || draft[k.karat]?.sell !== savedRate(k.sell.minor),
    );

  const submit = () => {
    setTried(true);
    if (invalid || save.isPending) return;
    save.mutate(
      {
        karats: errors.flatMap((e) =>
          e.buy && e.sell ? [{ karat: e.karat, buy_minor: e.buy, sell_minor: e.sell }] : [],
        ),
        metals: metalErrors.flatMap((e) =>
          e.buy && e.sell ? [{ metal: e.metal, buy_minor: e.buy, sell_minor: e.sell }] : [],
        ),
        ...(ozMinor ? { ounce_minor: ozMinor } : {}),
        ...(rateDate && rateDate < todayIso ? { date: rateDate } : {}),
      },
      {
        onSuccess: () => toast.add({ title: t("gold.rates.saved"), type: "success" }),
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const set = (karat: number, field: "buy" | "sell", value: string) =>
    setDraft((d) => ({ ...d, [karat]: { buy: d[karat]?.buy ?? "", sell: d[karat]?.sell ?? "", [field]: value } }));

  const setMetal = (metal: string, field: "buy" | "sell", value: string) =>
    setMetalDraft((d) => ({ ...d, [metal]: { buy: d[metal]?.buy ?? "", sell: d[metal]?.sell ?? "", [field]: value } }));

  /** Prices the other karats from the highest karat that has a rate: price x karat / source karat, nearest minor unit. */
  const derive = () => {
    const src = errors.find((e) => e.buy && e.sell);
    if (!src || !src.buy || !src.sell) return;
    const scale = (v: string, k: number) =>
      ((BigInt(v) * BigInt(k) * 2n + BigInt(src.karat)) / (2n * BigInt(src.karat))).toString();
    setDraft((d) => ({
      ...d,
      ...Object.fromEntries(
        errors
          .filter((e) => e.karat !== src.karat)
          .map((e) => [e.karat, { buy: scale(src.buy!, e.karat), sell: scale(src.sell!, e.karat) }]),
      ),
    }));
  };
  const canDerive = errors.some((e) => e.buy && e.sell) && errors.length > 1;
  return (
    <Panel
      title={t("gold.rates.edit")}
      actions={
        <>
          {canDerive ? (
            <Button type="button" variant="outline" size="sm" onClick={derive} data-testid="rates-derive">
              {t("gold.rates.derive")}
            </Button>
          ) : null}
          <StatusChip tone="info">{t("gold.rates.per_gram")}</StatusChip>
        </>
      }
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
        <TextField
          autoFocus
          label={t("gold.rates.date")}
          type="date"
          value={rateDate}
          onChange={setRateDate}
          hint={rateDate < todayIso ? t("gold.rates.date_past_hint") : undefined}
          testId="rates-date"
        />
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
                          <NumberInput
                            dir="ltr"
                            inputMode="numeric"
                            spreadsheet="money"
                            aria-label={t(f === "buy" ? "gold.rates.buy_for" : "gold.rates.sell_for", {
                              karat: g.karat(e.karat),
                            })}
                            aria-invalid={err ? true : undefined}
                            aria-describedby={err ? `${id}-${e.karat}-${f}` : undefined}
                            value={d[f]}
                            onValueChange={(v) => set(e.karat, f, v)}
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
              <tr className="border-b bg-muted/40">
                <th
                  scope="colgroup"
                  colSpan={4}
                  className="py-1.5 text-start text-caption font-medium text-muted-foreground"
                >
                  {t("gold.rates.metals")}
                </th>
              </tr>
              {metalErrors.map((e) => {
                const d = metalDraft[e.metal] ?? { buy: "", sell: "" };
                const spread = e.buy && e.sell ? (BigInt(e.sell) - BigInt(e.buy)).toString() : "0";
                const name = t(`gold.metal.${e.metal}`);
                return (
                  <tr key={e.metal} className="border-b last:border-0">
                    <th scope="row" className="py-2 pe-3 text-start font-semibold">
                      {name}
                    </th>
                    {SIDES.map((f) => {
                      const err = tried ? (f === "buy" ? e.buyErr : e.sellErr) : null;
                      return (
                        <td key={f} className="py-2 pe-3 align-top">
                          <NumberInput
                            dir="ltr"
                            inputMode="numeric"
                            spreadsheet="money"
                            aria-label={`${t(f === "buy" ? "gold.rates.buy_for" : "gold.rates.sell_for", { karat: name })} ${name}`}
                            aria-invalid={err ? true : undefined}
                            value={d[f]}
                            onValueChange={(v) => setMetal(e.metal, f, v)}
                            className="min-w-28 tabular-nums"
                            data-testid={`rate-${f}-${e.metal}`}
                          />
                          {err ? <p className="mt-1 text-caption text-destructive">{t(err)}</p> : null}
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
        <div className="grid gap-1 sm:max-w-xs">
          <label htmlFor={`${id}-oz`} className="text-small font-medium">
            {t("gold.rates.ounce")}
          </label>
          <NumberInput
            id={`${id}-oz`}
            dir="ltr"
            inputMode="decimal"
            spreadsheet="money"
            aria-invalid={tried && ozErr ? true : undefined}
            value={oz}
            onValueChange={setOz}
            className="tabular-nums"
            data-testid="rate-ounce"
          />
          <WorldOunce current={oz} onUse={setOz} />
          <p className="text-caption text-muted-foreground">{t("gold.rates.ounce_hint")}</p>
          {tried && ozErr ? <p className="text-caption text-destructive">{t(ozErr)}</p> : null}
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
  const t = useGoldT();
  const refKarat = useRefKarat();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const [extra, setExtra] = useState<"currency" | "online" | null>(null);
  const rate = useGoldQuery("gold.rate.today", {});
  const dash = useGoldQuery("gold.dashboard", {});
  const r = rate.data;
  const r21 = r?.karats.find((k) => k.karat === refKarat);
  const history = (dash.data?.rate_history ?? []).map((h) => ({
    label: fmt.day(h.date),
    value: plot(h.sell_21),
    display: fmt.amount(h.sell_21),
  }));

  const ounceHistory = (dash.data?.rate_history ?? [])
    .filter((h) => h.ounce.minor !== "0")
    .map((h) => ({
      label: fmt.day(h.date),
      value: plot(h.ounce) / 100,
      display: fmt.amount(h.ounce),
    }));
  const latestOunce = dash.data?.rate_history.at(-1)?.ounce.minor ?? "0";
  return (
    <Screen
      title={t("gold.rates.title")}
      description={t("gold.rates.description")}
      testId="gold-rates"
      actions={
        <>
          <Button variant="outline" onClick={() => setExtra("currency")} data-testid="rates-currencies">
            {t("gold.pmast.currency.open")}
          </Button>
          <Button variant="outline" onClick={() => setExtra("online")} data-testid="rates-online">
            {t("gold.pmast.online.open")}
          </Button>
        </>
      }
    >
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
                value={r21 ? <Amount value={fmt.amount(r21.sell)} unit={fmt.currency(baseUnit())} /> : null}
              />
              <StatCard
                label={t("gold.rates.mithqal")}
                icon={Scale}
                value={<Amount value={fmt.amount(r.mithqal_21)} unit={fmt.currency(baseUnit())} />}
              />
              <StatCard
                label={t("gold.rates.change")}
                icon={TrendingUp}
                value={<bdi dir="ltr">{g.pct(r.change_pct)}</bdi>}
                hint={t("gold.rates.as_of", { date: fmt.date(r.date) })}
              />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <RatesForm
                key={`${JSON.stringify(r.karats)}|${JSON.stringify(r.metals)}|${latestOunce}`}
                karats={r.karats}
                metals={r.metals}
                ounce={latestOunce}
              />
              <ChartCard
                title={t("gold.rates.trend")}
                description={t("gold.rates.trend_hint")}
                headers={[t("gold.common.date"), t("gold.rates.sell_21")]}
                data={history}
                testId="chart-gold-rate"
              >
                <LineChart data={history} />
              </ChartCard>
              <ChartCard
                title={t("gold.rates.ounce_trend")}
                description={t("gold.rates.ounce_trend_hint")}
                headers={[t("gold.common.date"), t("gold.rates.ounce")]}
                data={ounceHistory}
                testId="chart-gold-ounce"
              >
                <LineChart data={ounceHistory} />
              </ChartCard>
            </div>
          </>
        ) : null}
      </QueryState>
      {extra === "currency" ? <CurrencyDialog onClose={() => setExtra(null)} /> : null}
      {extra === "online" ? <OnlinePricesDialog onClose={() => setExtra(null)} /> : null}
    </Screen>
  );
}
