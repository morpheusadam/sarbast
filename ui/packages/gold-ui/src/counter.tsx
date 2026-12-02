import { type DecStr, decCmp, decDiv, decIsZero, decMul, decNeg, decSub, decSum, intStr } from "@sarbast/client-core";
import type { CounterPayment, GoldTag, Karat, KaratRate } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  cn,
  DirectionalIcon,
  EmptyState,
  Input,
  Kbd,
  Label,
  QueryState,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Banknote,
  CreditCard,
  Gem,
  Landmark,
  MonitorSmartphone,
  Plus,
  Recycle,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { DISPLAY_CHANNEL, type DisplayState } from "./display";
import {
  iqdOf,
  KARATS,
  positiveError,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
} from "./lib";
import { SelectField } from "./ui";

interface Line {
  tag: GoldTag;
  discount: string;
}

interface Trade {
  weight: DecStr;
  karat: Karat;
  pct: DecStr;
  value: string;
}

/** Counter shortcuts (matched by KeyboardEvent.code, layout independent). */
const KEY = { search: "F2", pay: "F9", complete: "F10" } as const;
const DETAIL = { weight: "gold.counter.weight", metal: "gold.counter.metal", stone: "gold.counter.stone" } as const;
const WAGE_KEY = { per_gram: "gold.counter.wage_per_gram", fixed: "gold.counter.wage_fixed" } as const;

const METHODS = [
  { id: "cash", icon: Banknote },
  { id: "card", icon: CreditCard },
  { id: "transfer", icon: Landmark },
] as const;

function rateOf(rates: readonly KaratRate[] | undefined, karat: Karat) {
  return rates?.find((r) => r.karat === karat);
}

/** Metal + wage (per gram or fixed) + stone − discount, in minor units. */
function lineParts(line: Line, rates: readonly KaratRate[] | undefined) {
  const sell = rateOf(rates, line.tag.karat)?.sell.minor ?? "0";
  const metal = decMul(line.tag.weight, sell, 0);
  const wage =
    line.tag.wage_mode === "per_gram" ? decMul(line.tag.weight, line.tag.wage.minor, 0) : line.tag.wage.minor;
  const stone = line.tag.stone.minor;
  const discount = toMinor(line.discount) ?? "0";
  return { sell, metal, wage, stone, discount, total: decSub(decSum([metal, wage, stone]), discount) };
}

/** Old gold taken back: weight × buy rate × (1 − deduction %), whole dinars. */
function tradeValue(weight: string, buyMinor: string, pct: string): string {
  return decDiv(decMul(decMul(weight, buyMinor, 6), decSub("100", pct), 6), "100", 0);
}

/** Mirrors the sale to the customer display window (same device, BroadcastChannel). */
function useBroadcast(state: DisplayState) {
  const channel = useRef<BroadcastChannel | null>(null);
  const json = JSON.stringify(state);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    channel.current = new BroadcastChannel(DISPLAY_CHANNEL);
    return () => channel.current?.close();
  }, []);
  useEffect(() => {
    channel.current?.postMessage(json);
  }, [json]);
}

/**
 * Counter (POS), UX-Blueprint §6.4: rate header, lines 62% / totals 38%.
 * F2 = tag search, F9 = payment amount, F10 = complete the sale.
 */
export function CounterScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const rate = useGoldQuery("gold.rate.today", {});
  const tags = useGoldQuery("gold.tag.list", {});
  const settings = useGoldQuery("gold.settings.get", {});
  const parties = usePartyOptions();
  const complete = useGoldMutation("gold.counter.complete");
  const searchRef = useRef<HTMLInputElement>(null);
  const payRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const payId = useId();
  const tradeId = useId();

  const [query, setQuery] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [party, setParty] = useState("");
  const [method, setMethod] = useState<CounterPayment["method"]>("cash");
  const [payText, setPayText] = useState("");
  const [tradeWeight, setTradeWeight] = useState("");
  const [tradeKarat, setTradeKarat] = useState<Karat>(21);
  const [tradePct, setTradePct] = useState<string | null>(null);
  const [tradeTried, setTradeTried] = useState(false);
  const [lastNumber, setLastNumber] = useState<string | null>(null);

  const rates = rate.data?.karats;
  const r21 = rateOf(rates, 21);
  const inCart = new Set(lines.map((l) => l.tag.id));
  const q = query.trim().toLowerCase();
  const matches = q
    ? (tags.data ?? [])
        .filter(
          (x) =>
            x.status === "in_stock" &&
            !inCart.has(x.id) &&
            (x.tag.toLowerCase().includes(q) || x.name.includes(query.trim())),
        )
        .slice(0, 6)
    : [];

  const parts = lines.map((l) => lineParts(l, rates));
  const subtotal = decSum(parts.map((p) => p.total));
  const credit = decSum(trades.map((x) => x.value));
  const due = decSub(subtotal, credit);
  const paid = toMinor(payText) ?? "0";
  const remaining = decSub(due, paid);
  const owes = decCmp(remaining, "0") > 0;
  const change = decCmp(remaining, "0") < 0 ? decNeg(remaining) : "0";

  const pctText = tradePct ?? settings.data?.default_deduction_pct ?? "0";
  const pct = toGrams(pctText);
  const pctBad = pct === null || pct.startsWith("-") || decCmp(pct, "100") > 0;
  const tradeGrams = toGrams(tradeWeight);
  const tradeError = tradeTried ? positiveError(tradeGrams, tradeWeight) : null;
  const tradePreview =
    tradeGrams && !tradeGrams.startsWith("-") && pct && !pctBad
      ? tradeValue(tradeGrams, rateOf(rates, tradeKarat)?.buy.minor ?? "0", pct)
      : "0";

  useBroadcast({
    lines: lines.map((l, n) => ({
      name: l.tag.name,
      tag: l.tag.tag,
      karat: l.tag.karat,
      weight: l.tag.weight,
      total: parts[n]?.total ?? "0",
    })),
    subtotal,
    credit,
    due,
    paid,
    done: lastNumber,
  });

  const add = (tag: GoldTag) => {
    setLines((ls) => [...ls, { tag, discount: "" }]);
    setQuery("");
    setLastNumber(null);
    searchRef.current?.focus();
  };

  const addTrade = () => {
    setTradeTried(true);
    if (positiveError(tradeGrams, tradeWeight) || !tradeGrams || pctBad || !pct) return;
    setTrades((ts) => [...ts, { weight: tradeGrams, karat: tradeKarat, pct, value: tradePreview }]);
    setTradeWeight("");
    setTradeTried(false);
  };

  const submit = () => {
    if (lines.length === 0) {
      toast.add({ title: t("gold.error.counter.no_lines"), type: "error" });
      searchRef.current?.focus();
      return;
    }
    if (owes && !party) {
      toast.add({ title: t("gold.error.counter.underpaid"), type: "error" });
      payRef.current?.focus();
      return;
    }
    const pay = decCmp(paid, due) > 0 ? due : paid;
    complete.mutate(
      {
        party_id: party || null,
        lines: lines.map((l) => {
          const p = lineParts(l, rates);
          return {
            tag_id: l.tag.id,
            weight: l.tag.weight,
            karat: l.tag.karat,
            rate_minor: intStr(p.sell),
            wage_minor: intStr(p.wage),
            stone_minor: intStr(p.stone),
            discount_minor: intStr(p.discount),
          };
        }),
        trade_ins: trades.map((x) => ({
          weight: x.weight,
          karat: x.karat,
          deduction_pct: x.pct,
          value_minor: intStr(x.value),
        })),
        payments: decCmp(pay, "0") > 0 ? [{ method, amount_minor: intStr(pay) }] : [],
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.counter.done", { number: r.number }), type: "success" });
          setLastNumber(r.number);
          setLines([]);
          setTrades([]);
          setParty("");
          setPayText("");
          setMethod("cash");
          searchRef.current?.focus();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === KEY.search) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.code === KEY.pay) {
        e.preventDefault();
        payRef.current?.focus();
      } else if (e.code === KEY.complete) {
        e.preventDefault();
        submitRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <section className="flex h-full min-h-0 flex-col" data-geo="counter" data-testid="counter">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          <Link
            to="/"
            aria-label={t("gold.counter.back")}
            className="grid size-9 place-items-center rounded-lg hover:bg-accent"
          >
            <DirectionalIcon icon={ArrowLeft} mirror className="size-4" />
          </Link>
          <h1 className="text-h2 font-bold">{t("gold.counter.title")}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small">
          <p className="font-semibold text-brand-text tabular-nums" data-testid="counter-rate">
            {r21 ? t("gold.counter.rate", { rate: g.money(r21.sell) }) : t("gold.common.loading")}
          </p>
          {rate.data ? (
            <>
              <span className="text-muted-foreground tabular-nums">
                {t("gold.counter.mithqal", { rate: g.money(rate.data.mithqal_21) })}
              </span>
              <StatusChip tone={rate.data.change_pct.startsWith("-") ? "loss" : "profit"}>
                <bdi dir="ltr">{g.pct(rate.data.change_pct)}</bdi>
              </StatusChip>
            </>
          ) : null}
          <Button variant="outline" size="sm" render={<a href="/gold/display" target="_blank" rel="noopener" />}>
            <MonitorSmartphone aria-hidden />
            {t("gold.counter.open_display")}
          </Button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-auto counter:grid-cols-[62fr_38fr] counter:overflow-hidden">
        <div className="flex min-h-0 flex-col gap-3 p-4 counter:overflow-auto">
          <div className="relative">
            <Label htmlFor={searchId} className="sr-only">
              {t("gold.counter.search")}
            </Label>
            <Search
              aria-hidden
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={searchId}
              ref={searchRef}
              type="search"
              dir="auto"
              autoFocus
              value={query}
              placeholder={t("gold.counter.search")}
              className="ps-9 pe-12"
              data-testid="counter-search"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches[0]) {
                  e.preventDefault();
                  add(matches[0]);
                }
              }}
            />
            <Kbd className="absolute end-2 top-1/2 -translate-y-1/2">{KEY.search}</Kbd>
            {matches.length > 0 ? (
              <ul
                className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border bg-popover shadow-md"
                aria-label={t("gold.counter.search")}
              >
                {matches.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-start text-small hover:bg-accent"
                      onClick={() => add(m)}
                      data-testid="counter-match"
                    >
                      <span className="flex flex-col">
                        <span className="font-medium">{m.name}</span>
                        <span className="text-caption text-muted-foreground">
                          <bdi dir="ltr">{m.tag}</bdi>
                          <span className="ms-2">{g.karat(m.karat)}</span>
                        </span>
                      </span>
                      <span className="tabular-nums">{g.grams(m.weight)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <QueryState
            pending={rate.isPending || tags.isPending}
            error={rate.error || tags.error ? errorText(rate.error ?? tags.error) : null}
            onRetry={() => {
              void rate.refetch();
              void tags.refetch();
            }}
            rows={4}
          >
            {lines.length === 0 ? (
              <EmptyState icon={Gem} title={t("gold.counter.lines")}>
                {lastNumber ? t("gold.counter.done", { number: lastNumber }) : t("gold.counter.empty")}
              </EmptyState>
            ) : (
              <ul className="flex flex-col gap-2" aria-label={t("gold.counter.lines")} data-testid="counter-lines">
                {lines.map((l, n) => {
                  const p = parts[n];
                  const discBad = l.discount !== "" && toMinor(l.discount) === null;
                  return (
                    <li key={l.tag.id} className="grid gap-3 rounded-xl border bg-card p-3 md:grid-cols-[1fr_auto]">
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{l.tag.name}</span>
                          <StatusChip tone="brand">{g.karat(l.tag.karat)}</StatusChip>
                          <span className="text-caption text-muted-foreground">
                            <bdi dir="ltr">{l.tag.tag}</bdi>
                          </span>
                        </div>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-caption text-muted-foreground md:grid-cols-4">
                          {(
                            [
                              [DETAIL.weight, g.grams(l.tag.weight)],
                              [DETAIL.metal, fmt.amount(iqdOf(p?.metal ?? "0"))],
                              [WAGE_KEY[l.tag.wage_mode], fmt.amount(iqdOf(p?.wage ?? "0"))],
                              [DETAIL.stone, fmt.amount(iqdOf(p?.stone ?? "0"))],
                            ] as const
                          ).map(([key, value]) => (
                            <div key={key} className="flex gap-1">
                              <dt>{t(key)}</dt>
                              <dd className="tabular-nums text-foreground">{value}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                      <div className="flex items-end gap-2">
                        <div className="flex w-32 flex-col gap-1">
                          <Label htmlFor={`${searchId}-${l.tag.id}`} className="text-caption">
                            {t("gold.counter.discount")}
                          </Label>
                          <Input
                            id={`${searchId}-${l.tag.id}`}
                            dir="ltr"
                            inputMode="numeric"
                            value={l.discount}
                            aria-invalid={discBad ? true : undefined}
                            onChange={(e) =>
                              setLines((ls) => ls.map((x, i) => (i === n ? { ...x, discount: e.target.value } : x)))
                            }
                          />
                        </div>
                        <div className="flex min-w-28 flex-col items-end">
                          <span className="text-caption text-muted-foreground">{t("gold.counter.line_total")}</span>
                          <Amount value={fmt.amount(iqdOf(p?.total ?? "0"))} className="font-semibold" />
                        </div>
                        <Button
                          variant="ghost"
                          size="icon-lg"
                          aria-label={t("gold.counter.remove", { name: l.tag.name })}
                          onClick={() => setLines((ls) => ls.filter((_, i) => i !== n))}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </QueryState>

          <section className="flex flex-col gap-3 rounded-xl border border-dashed p-3" aria-labelledby={tradeId}>
            <h2 id={tradeId} className="flex items-center gap-2 text-body font-semibold">
              <Recycle aria-hidden className="size-4 text-brand-text" />
              {t("gold.counter.trade_in")}
            </h2>
            <div className="grid items-start gap-3 md:grid-cols-[1fr_8rem_8rem_auto]">
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${tradeId}-w`}>{t("gold.counter.trade_weight")}</Label>
                <Input
                  id={`${tradeId}-w`}
                  dir="ltr"
                  inputMode="decimal"
                  value={tradeWeight}
                  aria-invalid={tradeError ? true : undefined}
                  data-testid="trade-weight"
                  onChange={(e) => setTradeWeight(e.target.value)}
                />
                {tradeError ? <p className="text-caption text-destructive">{t(tradeError)}</p> : null}
              </div>
              <SelectField
                label={t("gold.counter.trade_karat")}
                value={String(tradeKarat)}
                onChange={(v) => setTradeKarat(Number(v) as Karat)}
                options={KARATS.map((k) => ({ value: String(k), label: g.karat(k) }))}
              />
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${tradeId}-p`}>{t("gold.counter.trade_deduction")}</Label>
                <Input
                  id={`${tradeId}-p`}
                  dir="ltr"
                  inputMode="decimal"
                  value={pctText}
                  aria-invalid={pctBad ? true : undefined}
                  onChange={(e) => setTradePct(e.target.value)}
                />
                {pctBad ? <p className="text-caption text-destructive">{t("gold.validation.pct")}</p> : null}
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-small font-medium">{t("gold.counter.trade_value")}</span>
                <div className="flex min-h-9 items-center gap-2">
                  <Amount value={fmt.amount(iqdOf(tradePreview))} />
                  <Button variant="outline" size="sm" onClick={addTrade} data-testid="trade-add">
                    <Plus aria-hidden />
                    {t("gold.counter.trade_add")}
                  </Button>
                </div>
              </div>
            </div>
            {trades.length > 0 ? (
              <ul className="flex flex-col gap-1 text-small" data-testid="trade-list">
                {trades.map((x, n) => (
                  <li
                    key={`${x.weight}-${n}`}
                    className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-1"
                  >
                    <span className="flex flex-wrap gap-x-3 tabular-nums">
                      <span>{g.grams(x.weight)}</span>
                      <span>{g.karat(x.karat)}</span>
                      <span>{g.pct(x.pct)}</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <Amount value={fmt.amount(iqdOf(x.value))} tone="credit" />
                      <Button
                        variant="ghost"
                        size="icon-lg"
                        aria-label={t("gold.counter.trade_remove")}
                        onClick={() => setTrades((ts) => ts.filter((_, i) => i !== n))}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>

        <aside
          className="flex flex-col gap-4 border-t bg-muted p-4 counter:overflow-auto counter:border-t-0 counter:border-s"
          data-testid="counter-totals"
        >
          <h2 className="text-h3 font-semibold">{t("gold.counter.total")}</h2>
          <dl className="flex flex-col gap-2 text-small">
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{t("gold.counter.subtotal")}</dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(subtotal))} />
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{t("gold.counter.trade_credit")}</dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(credit))} tone="credit" />
              </dd>
            </div>
          </dl>
          <div className="flex flex-col gap-1 border-t pt-3">
            <span className="text-small text-muted-foreground">{t("gold.counter.due")}</span>
            <Amount value={fmt.amount(iqdOf(due))} unit={fmt.currency("IQD")} className="text-display font-bold" />
          </div>
          <SelectField
            label={t("gold.counter.customer")}
            value={party}
            onChange={setParty}
            placeholder={t("gold.counter.walk_in")}
            options={parties}
            testId="counter-customer"
          />
          <div className="flex flex-col gap-2">
            <span className="text-small font-medium" id={`${payId}-m`}>
              {t("gold.counter.method")}
            </span>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-labelledby={`${payId}-m`}>
              {METHODS.map((m) => (
                <Button
                  key={m.id}
                  variant={method === m.id ? "default" : "outline"}
                  role="radio"
                  aria-checked={method === m.id}
                  className="min-h-11"
                  onClick={() => setMethod(m.id)}
                >
                  <m.icon aria-hidden />
                  {t(`gold.counter.pay.${m.id}`)}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={payId}>{t("gold.counter.paid")}</Label>
              <Button
                variant="link"
                size="sm"
                onClick={() => setPayText(decCmp(due, "0") > 0 ? due : "0")}
                data-testid="counter-pay-full"
              >
                {t("gold.counter.pay_full")}
              </Button>
            </div>
            <div className="relative">
              <Input
                id={payId}
                ref={payRef}
                dir="ltr"
                inputMode="numeric"
                value={payText}
                className="h-11 pe-12 text-h3 tabular-nums"
                aria-invalid={payText !== "" && toMinor(payText) === null ? true : undefined}
                data-testid="counter-paid"
                onChange={(e) => setPayText(e.target.value)}
              />
              <Kbd className="absolute end-2 top-1/2 -translate-y-1/2">{KEY.pay}</Kbd>
            </div>
          </div>
          <dl className="flex flex-col gap-1 text-small">
            <div className={cn("flex justify-between gap-2", owes ? "text-warning" : "text-muted-foreground")}>
              <dt>{t(party ? "gold.counter.on_account" : "gold.counter.remaining")}</dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(owes ? remaining : "0"))} />
              </dd>
            </div>
            <div className="flex justify-between gap-2 text-muted-foreground">
              <dt>{t("gold.counter.change")}</dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(change))} tone={decIsZero(change) ? "neutral" : "profit"} />
              </dd>
            </div>
          </dl>
          <Button
            size="lg"
            className="mt-auto min-h-12 text-body"
            onClick={submit}
            disabled={complete.isPending}
            data-testid="counter-complete"
          >
            {t("gold.counter.complete")}
            <Kbd className="ms-auto">{KEY.complete}</Kbd>
          </Button>
        </aside>
      </div>
    </section>
  );
}
