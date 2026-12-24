import {
  type PartySearchHit,
  capQuery,
  usePartyApi,
  decCmp,
  decSub,
  decSum,
  intStr,
  useCoreClient,
  vatOf,
} from "@sarbast/client-core";
import type { CounterLine, GoldTag, Karat } from "@sarbast/client-gold";
import { baseUnit, useFormat, usePartyPickerTexts } from "@sarbast/i18n";
import {
  Amount,
  Button,
  DirectionalIcon,
  EmptyState,
  Input,
  NumberInput,
  Kbd,
  KEYS,
  type KeyId,
  Label,
  PartyPicker,
  matchesText,
  matchKey,
  QueryState,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Camera,
  Gem,
  History,
  MonitorSmartphone,
  PauseCircle,
  Printer,
  Recycle,
  Search,
  Trash2,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { useCodeScan } from "@sotun/kit/react";
import { useEffect, useId, useRef, useState } from "react";
import {
  type LineType,
  MetalDialog,
  PayDialog,
  Receipt,
  type ReceiptData,
  ReceiptPreview,
  RecallDialog,
  TradeDialog,
  TypePicker,
} from "./counter-dialogs";
import { type Held, readDraft, readHeld, writeDraft, writeHeld } from "./counter-hold";
import {
  counterTextErrors,
  equivRef,
  type Extra,
  extraTotal,
  type Line,
  lineParts,
  type Method,
  NO_TENDERS,
  rateOf,
  type Tenders,
  tenderSum,
  type Trade,
} from "./counter-math";
import { findTag } from "./find-tag";
import { PriceCheck } from "./price-check";
import { useGoldPrintGate, useVatRate, VatToggle } from "./vat";
import { DISPLAY_CHANNEL, type DisplayState } from "./display";
import {
  fxToBase,
  iqdOf,
  KARATS,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
  localToday,
  workingDay,
  useGoldT,
  useRefKarat,
} from "./lib";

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

type Dialog =
  | { kind: "types" | "trade" | "recall" }
  | { kind: "metal"; metal: "silver" | "platinum" }
  | { kind: "pay"; focus: Method }
  | { kind: "receipt" }
  | null;

/**
 * Counter (POS), UX reference pick 3.9: rates always visible, lines in one pane,
 * weight and money totals side by side in the other. Keyboard: F2 find, F3
 * customer, F5 trade-in, F6 rates, F7 hold, F8 recall, F9 pay, F11 display,
 * F12 reprint; F10 posts only inside the pay panel.
 */
/** Id and time of a parked basket; read outside render. */
const stamp = () => {
  const at = Date.now();
  return { id: String(at), at };
};

export function CounterScreen() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const t = useGoldT();
  const refKarat = useRefKarat();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const navigate = useNavigate();
  const rate = useGoldQuery("gold.rate.today", {});
  const tags = useGoldQuery("gold.tag.list", {});
  const settings = useGoldQuery("gold.settings.get", {});
  const parties = usePartyOptions();
  const partyApi = usePartyApi();
  const partyTexts = usePartyPickerTexts();
  const complete = useGoldMutation("gold.counter.complete");
  const moneyAccounts = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const vatRate = useVatRate();
  const [taxExempt, setTaxExempt] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const partyRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const invDiscountId = useId();

  const [query, setQuery] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [party, setParty] = useState("");
  const [tenders, setTenders] = useState<Tenders>(NO_TENDERS);
  // a payment into a cash box of another currency, counted at today's rate
  const [fx, setFx] = useState({ account: "", amount: "" });
  // the money account each tender lands in; "" = the default box or bank
  const [picks, setPicks] = useState<Record<Method, string>>({ cash: "", card: "", transfer: "" });
  // with a customer, an overpayment stays on their account unless handed back
  const [handBack, setHandBack] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [held, setHeld] = useState<Held[]>(readHeld);
  const [lastNumber, setLastNumber] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  // the invoice discount, off the whole bill after VAT
  const [invDiscount, setInvDiscount] = useState("");

  const balance = useGoldQuery("gold.party.balance", { party_id: party }, party !== "");
  const customer = parties.find((p) => p.value === party);

  const rates = rate.data?.karats;
  const inCart = new Set(lines.map((l) => l.tag.id));
  const q = query.trim().toLowerCase();
  const matches = q
    ? (tags.data ?? [])
        .filter((x) => x.status === "in_stock" && !inCart.has(x.id) && matchesText(`${x.tag} ${x.name}`, query))
        .slice(0, 6)
    : [];

  // made-goods option: show how many pieces of the same name are still in stock under each match
  const showSameName = settings.data?.made_goods.show_stock_under_name === true;
  const sameName = (name: string) => (tags.data ?? []).filter((x) => x.status === "in_stock" && x.name === name).length;

  const parts = lines.map((l) => lineParts(l, rates, settings.data?.made_goods));
  const metal = decSum(parts.map((p) => p.metal));
  const wage = decSum(parts.map((p) => p.wage));
  const profit = decSum(parts.map((p) => p.profit));
  const stone = decSum(parts.map((p) => p.stone));
  const discount = decSum(parts.map((p) => p.discount));
  const subtotal = decSum([...parts.map((p) => p.total), ...extras.map(extraTotal)]);
  const credit = decSum(trades.map((x) => x.value));
  // VAT is on what is charged above the metal, line by line, like the server
  const tax = taxExempt
    ? "0"
    : decSum(
        parts.map((p) => {
          const above = decSub(p.total, p.metal);
          return decCmp(above, "0") > 0 ? vatOf(above, vatRate) : "0";
        }),
      );
  const invDisc = toMinor(invDiscount) ?? "0";
  const invDiscBad =
    invDiscount !== "" && (toMinor(invDiscount) === null || decCmp(invDisc, decSum([subtotal, tax])) > 0);
  const due = decSub(decSum([subtotal, tax]), decSum([credit, invDiscBad ? "0" : invDisc]));
  const coreSettings = useQuery(capQuery(useCoreClient(), "core.settings.get", {}));
  const fxAccounts = (moneyAccounts.data ?? []).filter((a) => a.balance.unit !== baseUnit());
  const fxBox = fxAccounts.find((a) => a.id === fx.account) ?? fxAccounts[0];
  const fxBase =
    fxBox && fx.amount.trim() !== ""
      ? fxToBase(fx.amount, fxBox.balance.unit, coreSettings.data?.rates ?? [], localToday())
      : "0";
  const paid = decSum([tenderSum(tenders), fxBase ?? "0"]);
  // typed text that cannot be read is an error, never 0: the post stays blocked until it is fixed
  const textErrors = counterTextErrors(lines, extras, tenders);
  const over = decCmp(paid, due) > 0 ? decSub(paid, due) : "0";
  const toAccount = party !== "" && !handBack;
  const change = toAccount ? "0" : over;
  const weight = decSum([...lines.map((l) => l.tag.weight), ...extras.map((e) => e.weight)]);
  const equivalent = decSum(lines.map((l) => equivRef(l.tag.weight, l.tag.karat, refKarat)));
  const tradeWeight = decSum(trades.map((x) => equivRef(x.weight, x.karat, refKarat)));
  const stale = rate.data !== undefined && rate.data.date !== localToday();

  useBroadcast({
    lines: lines
      .map((l, n): DisplayState["lines"][number] => ({
        name: l.tag.name,
        tag: l.tag.tag,
        karat: l.tag.karat,
        weight: l.tag.weight,
        total: parts[n]?.total ?? "0",
      }))
      .concat(
        extras.map((e) => ({
          name: t(`gold.counter.type.${e.metal}`),
          tag: e.metal,
          karat: null,
          fineness: e.fineness,
          weight: e.weight,
          total: extraTotal(e),
        })),
      ),
    subtotal,
    credit,
    due,
    paid,
    change,
    done: lastNumber,
  });

  const add = (tag: GoldTag) => {
    setLines((ls) => [...ls, { tag, discount: "", profit: "" }]);
    setQuery("");
    setLastNumber(null);
    searchRef.current?.focus();
  };

  const [camera, setCamera] = useState(false);
  const onCamera = (code: string) => {
    const all = tags.data ?? [];
    const hit = findTag(all, code);
    if (hit && inCart.has(hit.id)) return;
    const pick = findTag(
      all.filter((x) => x.status === "in_stock" && !inCart.has(x.id)),
      code,
    );
    if (pick) add(pick);
    else toast.add({ title: t("gold.counter.not_found"), type: "error" });
  };
  const { attach, failed, supported } = useCodeScan(camera, onCamera);

  const reset = () => {
    setLines([]);
    setTrades([]);
    setExtras([]);
    setParty("");
    setTenders(NO_TENDERS);
    setFx({ account: "", amount: "" });
    setHandBack(false);
    setTaxExempt(false);
    setInvDiscount("");
    searchRef.current?.focus();
  };

  const saveHeld = (list: Held[]) => {
    setHeld(list);
    writeHeld(list);
  };

  const current = (): Held => ({
    ...stamp(),
    party,
    lines: lines.map((l) => ({ tagId: l.tag.id, name: l.tag.name, discount: l.discount, profit: l.profit })),
    trades,
    extras,
  });
  const empty = lines.length === 0 && trades.length === 0 && extras.length === 0;

  // The open basket survives a reload: restored once the tag list is here, saved on every change.
  const [restored, setRestored] = useState(false);
  if (!restored && tags.data) {
    setRestored(true);
    const d = readDraft();
    if (d) {
      setLines(
        d.lines.flatMap((l) => {
          const tag = tags.data?.find((x) => x.id === l.tagId && x.status === "in_stock");
          return tag ? [{ tag, discount: l.discount, profit: l.profit ?? "" }] : [];
        }),
      );
      setTrades(d.trades);
      setExtras(d.extras ?? []);
      setParty(d.party);
      setInvDiscount(d.invDiscount ?? "");
      setTaxExempt(d.taxExempt === true);
    }
  }
  useEffect(() => {
    if (!restored) return;
    if (lines.length === 0 && trades.length === 0 && extras.length === 0) {
      writeDraft(null);
      return;
    }
    writeDraft({
      party,
      lines: lines.map((l) => ({ tagId: l.tag.id, name: l.tag.name, discount: l.discount, profit: l.profit })),
      trades,
      extras,
      invDiscount,
      taxExempt,
    });
  }, [restored, lines, trades, extras, party, invDiscount, taxExempt]);

  const hold = () => {
    if (empty) return;
    saveHeld([...held, current()]);
    reset();
    toast.add({ title: t("gold.counter.held_saved"), type: "success" });
  };

  /** Brings a parked basket back; the open one is parked in its place. */
  const recall = (h: Held) => {
    const found = h.lines.flatMap((l) => {
      const tag = tags.data?.find((x) => x.id === l.tagId && x.status === "in_stock");
      return tag ? [{ tag, discount: l.discount, profit: l.profit ?? "" }] : [];
    });
    const rest = held.filter((x) => x.id !== h.id);
    saveHeld(empty ? rest : [...rest, current()]);
    if (found.length < h.lines.length) toast.add({ title: t("gold.counter.held_missing"), type: "error" });
    setLines(found);
    setTrades(h.trades);
    setExtras(h.extras ?? []);
    setParty(h.party);
    setTenders(NO_TENDERS);
    setFx({ account: "", amount: "" });
    setHandBack(false);
    setDialog(null);
  };

  const openPay = (focus: Method = "cash") => {
    if (lines.length === 0 && extras.length === 0) {
      toast.add({ title: t("gold.error.counter.no_lines"), type: "error" });
      searchRef.current?.focus();
      return;
    }
    if (textErrors.lineDiscounts.length + textErrors.lineProfits.length + textErrors.extraDiscounts.length > 0) {
      toast.add({ title: t("gold.validation.number"), type: "error" });
      return;
    }
    setDialog({ kind: "pay", focus });
  };

  const post = () => {
    if (complete.isPending) return;
    if (fxBase === null) {
      toast.add({ title: t("gold.counter.fx_no_rate"), type: "error" });
      return;
    }
    if (invDiscBad) {
      toast.add({ title: t("gold.counter.invoice_discount_over"), type: "error" });
      return;
    }
    if (textErrors.any) {
      toast.add({ title: t("gold.validation.number"), type: "error" });
      return;
    }
    if (decCmp(due, paid) > 0 && !party) {
      toast.add({ title: t("gold.error.counter.underpaid"), type: "error" });
      return;
    }
    // Non-cash tenders first, so any change comes out of the cash. An overpayment
    // kept on the customer's account is sent whole and credited there.
    let left = toAccount ? paid : decCmp(due, "0") > 0 ? due : "0";
    const fxPay =
      fxBox && decCmp(fxBase, "0") > 0
        ? [
            {
              method: "cash" as const,
              amount_minor: intStr(toMinor(fx.amount, fxBox.balance.unit) ?? "0"),
              account_id: fxBox.id,
            },
          ]
        : [];
    if (fxPay.length > 0) left = decSub(left, fxBase);
    const tendered = (["card", "transfer", "cash"] as const).flatMap((method) => {
      const typed = toMinor(tenders[method]) ?? "0";
      const amount = decCmp(typed, left) > 0 ? left : typed;
      left = decSub(left, amount);
      return decCmp(amount, "0") > 0
        ? [{ method, amount_minor: intStr(amount), ...(picks[method] ? { account_id: picks[method] } : {}) }]
        : [];
    });
    const payments = [...fxPay, ...tendered];
    const printed = {
      customer: customer?.label ?? t("gold.counter.walk_in"),
      lines: lines
        .map((l, n) => ({
          name: l.tag.name,
          weight: l.tag.weight,
          karat: l.tag.karat as Karat | null,
          total: parts[n]?.total ?? "0",
        }))
        .concat(
          extras.map((e) => ({
            name: t(`gold.counter.type.${e.metal}`),
            weight: e.weight,
            karat: null,
            fineness: e.fineness,
            total: extraTotal(e),
          })),
        ),
      trades,
      tax,
      discount: invDisc,
      due,
      paid,
    };
    complete.mutate(
      {
        party_id: party || null,
        lines: lines
          .map((l): CounterLine => {
            const p = lineParts(l, rates, settings.data?.made_goods);
            return {
              tag_id: l.tag.id,
              weight: l.tag.weight,
              karat: l.tag.karat,
              rate_minor: intStr(p.sell),
              wage_minor: intStr(p.wage),
              stone_minor: intStr(p.stone),
              profit_minor: intStr(p.profit),
              discount_minor: intStr(p.discount),
            };
          })
          .concat(
            extras.map((e) => ({
              metal: e.metal,
              weight: e.weight,
              fineness: e.fineness,
              rate_minor: intStr(e.rate),
              wage_minor: intStr("0"),
              stone_minor: intStr("0"),
              discount_minor: intStr(toMinor(e.discount) ?? "0"),
            })),
          ),
        trade_ins: trades.map((x) => ({
          weight: x.weight,
          karat: x.karat,
          deduction_pct: x.pct,
          value_minor: intStr(x.value),
        })),
        payments,
        discount_minor: decCmp(invDisc, "0") > 0 ? intStr(invDisc) : undefined,
        tax_exempt: taxExempt || undefined,
        excess: party && handBack ? "change" : undefined,
        date: workingDay(),
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.counter.done", { number: r.number }), type: "success" });
          setLastNumber(r.number);
          setReceipt({ ...printed, number: r.number });
          reset();
          setDialog({ kind: "receipt" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const printGate = useGoldPrintGate();

  const reprint = () => {
    if (receipt) printGate(() => window.print());
  };
  const openDisplay = () => window.open("/gold/display", "sarbast-display", "noopener");

  const actions: Partial<Record<KeyId, () => void>> = {
    find: () => searchRef.current?.focus(),
    party: () => partyRef.current?.focus(),
    tradeIn: () => setDialog({ kind: "trade" }),
    rates: () => void navigate({ to: "/gold/rates" as string }),
    hold,
    recall: () => setDialog({ kind: "recall" }),
    settle: () => openPay(),
    display: openDisplay,
    reprint,
  };
  const keyRef = useRef(actions);
  const dialogRef = useRef(dialog);
  useEffect(() => {
    keyRef.current = actions;
    dialogRef.current = dialog;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const id = (Object.keys(keyRef.current) as KeyId[]).find((k) => matchKey(e, k));
      if (!id) return;
      e.preventDefault();
      // A panel is open: its own keys apply, the screen keys stay quiet.
      if (!dialogRef.current) keyRef.current[id]?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pick = (type: LineType) => {
    if (type === "trade_in") setDialog({ kind: "trade" });
    else if (type === "silver" || type === "platinum") setDialog({ kind: "metal", metal: type });
    else if (type === "cash") openPay("cash");
    else if (type === "bank") openPay("transfer");
    else {
      setDialog(null);
      // The picker returns focus on close; take it back after that.
      setTimeout(() => searchRef.current?.focus(), 0);
    }
  };

  const goldBalance = (balance.data ?? []).filter((b) => decCmp(b.weight, "0") !== 0);
  const cash = customer?.balance.minor ?? "0";

  return (
    <section className="flex h-full min-h-0 flex-col" data-geo="counter" data-testid="counter">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-card px-4 py-2">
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
        <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small tabular-nums">
          {rate.data ? (
            [...KARATS].reverse().map((k) => {
              const r = rateOf(rates, k);
              return r ? (
                <div key={k} className="flex gap-1" data-testid={k === refKarat ? "counter-rate" : undefined}>
                  <dt className="text-muted-foreground">{g.karat(k)}</dt>
                  <dd className={k === refKarat ? "font-bold text-brand-text" : "font-semibold"}>{g.money(r.sell)}</dd>
                </div>
              ) : null;
            })
          ) : (
            <div>{t("gold.common.loading")}</div>
          )}
        </dl>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small">
          {rate.data ? (
            <>
              <span className="text-muted-foreground tabular-nums">
                {t("gold.counter.mithqal", { rate: g.money(rate.data.mithqal_21) })}
              </span>
              <StatusChip tone={rate.data.change_pct.startsWith("-") ? "loss" : "profit"}>
                <bdi dir="ltr">{g.pct(rate.data.change_pct)}</bdi>
              </StatusChip>
              {stale ? (
                <StatusChip tone="warning">
                  <TriangleAlert aria-hidden className="size-3" />
                  {t("gold.counter.rate_stale")}
                </StatusChip>
              ) : null}
              <span className="text-caption text-muted-foreground">
                {t("gold.counter.rate_age", {
                  minutes: fmt.number(String(Math.max(0, Math.floor((now - Number(rate.data.as_of_ms)) / 60000)))),
                })}
              </span>
            </>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => void navigate({ to: "/gold/rates" as string })}>
            {t("gold.nav.rates")}
            <Kbd>{KEYS.rates.label}</Kbd>
          </Button>
          <PriceCheck />
          <Button variant="outline" size="sm" onClick={openDisplay}>
            <MonitorSmartphone aria-hidden />
            {t("gold.counter.open_display")}
            <Kbd>{KEYS.display.label}</Kbd>
          </Button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-auto counter:grid-cols-[68fr_32fr] counter:overflow-hidden">
        <div className="flex min-h-0 flex-col gap-3 p-4 counter:overflow-auto">
          <div className="grid items-end gap-3 md:grid-cols-[18rem_1fr]">
            <div className="flex flex-col gap-1">
              <span className="flex items-center justify-between text-small font-medium">
                {t("gold.counter.customer")}
                <Kbd>{KEYS.party.label}</Kbd>
              </span>
              <PartyPicker<PartySearchHit, { kind: "customer" }>
                ref={partyRef}
                label={t("gold.counter.customer")}
                placeholder={t("gold.counter.walk_in")}
                api={partyApi}
                filter={{ kind: "customer" }}
                texts={partyTexts}
                extra={[{ id: "", label: t("gold.counter.walk_in"), cells: [t("gold.counter.walk_in"), ""] }]}
                value={party}
                onSelect={setParty}
                onNext={() => searchRef.current?.focus()}
                testId="counter-customer"
              />
            </div>
            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-small" data-testid="counter-balance">
              {party ? (
                <>
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">{t("gold.counter.cash_balance")}</dt>
                    <dd className="flex gap-1">
                      <Amount value={fmt.amount(iqdOf(cash.replace("-", "")))} />
                      {cash === "0" ? null : (
                        <span>{t(cash.startsWith("-") ? "gold.counter.we_owe" : "gold.counter.owes_us")}</span>
                      )}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">{t("gold.counter.gold_balance")}</dt>
                    <dd className="flex flex-wrap gap-x-3 tabular-nums">
                      {goldBalance.length === 0
                        ? g.grams("0")
                        : goldBalance.map((b) => (
                            <span key={b.karat}>
                              {g.karat(b.karat)} <bdi dir="ltr">{g.grams(b.weight)}</bdi>
                            </span>
                          ))}
                    </dd>
                  </div>
                </>
              ) : null}
            </dl>
          </div>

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
              className="min-h-11 ps-9 pe-12"
              data-testid="counter-search"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                // A scanner types the whole code, then Enter: the exact piece beats a partial match.
                const scanned = findTag(
                  (tags.data ?? []).filter((x) => x.status === "in_stock" && !inCart.has(x.id)),
                  query,
                );
                const pick = scanned ?? matches[0];
                if (pick) add(pick);
                else if (!q) setDialog({ kind: "types" });
                else {
                  toast.add({ title: t("gold.counter.not_found"), type: "error" });
                  e.currentTarget.select();
                }
              }}
            />
            <Kbd className="absolute end-2 top-1/2 -translate-y-1/2">{KEYS.find.label}</Kbd>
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
                          {showSameName ? (
                            <span className="ms-2" data-testid="counter-match-stock">
                              {t("gold.counter.same_name_stock", { count: fmt.number(String(sameName(m.name))) })}
                            </span>
                          ) : null}
                        </span>
                      </span>
                      <span className="tabular-nums">{g.grams(m.weight)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <p className="text-caption text-muted-foreground">{t("gold.counter.type.hint")}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!supported}
            onClick={() => setCamera((c) => !c)}
            data-testid="counter-camera"
          >
            <Camera aria-hidden />
            {camera ? t("kit.scan_camera_off") : t("kit.scan_camera")}
          </Button>
          {camera && failed ? <p className="text-small text-loss">{t("kit.camera_failed")}</p> : null}
          {camera && supported && !failed ? (
            <video ref={attach} autoPlay muted playsInline className="aspect-video w-full rounded-md bg-black" />
          ) : null}

          <QueryState
            pending={rate.isPending || tags.isPending || settings.isPending}
            error={rate.error || tags.error ? errorText(rate.error ?? tags.error) : null}
            onRetry={() => {
              void rate.refetch();
              void tags.refetch();
            }}
            rows={4}
          >
            {empty ? (
              <EmptyState icon={Gem} title={t("gold.counter.lines")}>
                {lastNumber ? t("gold.counter.done", { number: lastNumber }) : t("gold.counter.empty")}
              </EmptyState>
            ) : (
              <Table data-testid="counter-lines" aria-label={t("gold.counter.lines")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("gold.counter.col_type")}</TableHead>
                    <TableHead>{t("gold.counter.col_item")}</TableHead>
                    <TableHead className="text-end">{t("gold.counter.weight")}</TableHead>
                    <TableHead>{t("gold.counter.trade_karat")}</TableHead>
                    <TableHead className="text-end">{t("gold.counter.equiv")}</TableHead>
                    <TableHead className="text-end">{t("gold.counter.wage")}</TableHead>
                    <TableHead className="text-end">{t("gold.counter.stone")}</TableHead>
                    <TableHead>{t("gold.counter.profit_pct")}</TableHead>
                    <TableHead>{t("gold.counter.discount")}</TableHead>
                    <TableHead className="text-end">{t("gold.counter.line_total")}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((l, n) => {
                    const p = parts[n];
                    return (
                      <TableRow key={l.tag.id}>
                        <TableCell>{t("gold.counter.type.jewelry")}</TableCell>
                        <TableCell>
                          <span className="font-medium">{l.tag.name}</span>
                          <bdi dir="ltr" className="ms-2 text-caption text-muted-foreground">
                            {l.tag.tag}
                          </bdi>
                        </TableCell>
                        <TableCell className="text-end tabular-nums">{g.grams(l.tag.weight)}</TableCell>
                        <TableCell>{g.karat(l.tag.karat)}</TableCell>
                        <TableCell className="text-end tabular-nums">
                          {g.grams(equivRef(l.tag.weight, l.tag.karat, refKarat))}
                        </TableCell>
                        <TableCell className="text-end tabular-nums">{fmt.amount(iqdOf(p?.wage ?? "0"))}</TableCell>
                        <TableCell className="text-end tabular-nums">{fmt.amount(iqdOf(p?.stone ?? "0"))}</TableCell>
                        <TableCell>
                          <NumberInput
                            aria-label={t("gold.counter.profit_pct")}
                            dir="ltr"
                            inputMode="decimal"
                            spreadsheet="percent"
                            group={false}
                            className="w-16"
                            placeholder={settings.data?.made_goods.default_profit_pct ?? "0"}
                            value={l.profit}
                            aria-invalid={
                              l.profit.trim() !== "" && (toGrams(l.profit) ?? "-").startsWith("-") ? true : undefined
                            }
                            onValueChange={(v) =>
                              setLines((ls) => ls.map((x, i) => (i === n ? { ...x, profit: v } : x)))
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <NumberInput
                            aria-label={t("gold.counter.discount")}
                            dir="ltr"
                            inputMode="numeric"
                            spreadsheet="money"
                            className="w-24"
                            value={l.discount}
                            aria-invalid={l.discount !== "" && toMinor(l.discount) === null ? true : undefined}
                            onValueChange={(v) =>
                              setLines((ls) => ls.map((x, i) => (i === n ? { ...x, discount: v } : x)))
                            }
                          />
                        </TableCell>
                        <TableCell className="text-end">
                          <Amount value={fmt.amount(iqdOf(p?.total ?? "0"))} className="font-semibold" />
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon-lg"
                            aria-label={t("gold.counter.remove", { name: l.tag.name })}
                            onClick={() => setLines((ls) => ls.filter((_, i) => i !== n))}
                          >
                            <Trash2 aria-hidden />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {extras.map((e, n) => (
                    <TableRow key={`${e.metal}-${n}`}>
                      <TableCell>{t(`gold.counter.type.${e.metal}`)}</TableCell>
                      <TableCell>
                        <bdi dir="ltr" className="text-caption text-muted-foreground">
                          {e.fineness}‰
                        </bdi>
                      </TableCell>
                      <TableCell className="text-end tabular-nums">{g.grams(e.weight)}</TableCell>
                      <TableCell>{e.fineness}‰</TableCell>
                      <TableCell className="text-end tabular-nums">—</TableCell>
                      <TableCell className="text-end tabular-nums">{fmt.amount(iqdOf("0"))}</TableCell>
                      <TableCell className="text-end tabular-nums">{fmt.amount(iqdOf("0"))}</TableCell>
                      <TableCell />
                      <TableCell>
                        <NumberInput
                          aria-label={t("gold.counter.discount")}
                          dir="ltr"
                          inputMode="numeric"
                          spreadsheet="money"
                          className="w-24"
                          value={e.discount}
                          aria-invalid={e.discount !== "" && toMinor(e.discount) === null ? true : undefined}
                          onValueChange={(v) =>
                            setExtras((es) => es.map((x, i) => (i === n ? { ...x, discount: v } : x)))
                          }
                        />
                      </TableCell>
                      <TableCell className="text-end">
                        <Amount value={fmt.amount(iqdOf(extraTotal(e)))} className="font-semibold" />
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon-lg"
                          aria-label={t("gold.counter.remove", { name: t(`gold.counter.type.${e.metal}`) })}
                          onClick={() => setExtras((es) => es.filter((_, i) => i !== n))}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {trades.map((x, n) => (
                    <TableRow key={`trade-${n}`} className="bg-muted/40">
                      <TableCell>{t("gold.counter.type.trade_in")}</TableCell>
                      <TableCell>{g.pct(x.pct)}</TableCell>
                      <TableCell className="text-end tabular-nums">{g.grams(x.weight)}</TableCell>
                      <TableCell>{g.karat(x.karat)}</TableCell>
                      <TableCell className="text-end tabular-nums">
                        {g.grams(equivRef(x.weight, x.karat, refKarat))}
                      </TableCell>
                      <TableCell />
                      <TableCell />
                      <TableCell />
                      <TableCell />
                      <TableCell className="text-end">
                        <Amount value={fmt.amount(iqdOf(x.value))} tone="credit" />
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon-lg"
                          aria-label={t("gold.counter.trade_remove")}
                          onClick={() => setTrades((ts) => ts.filter((_, i) => i !== n))}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </QueryState>
        </div>

        <aside
          className="flex flex-col gap-4 border-t bg-muted p-4 counter:overflow-auto counter:border-t-0 counter:border-s"
          data-testid="counter-totals"
        >
          <h2 className="text-h3 font-semibold">{t("gold.counter.total")}</h2>
          <div className="grid grid-cols-2 gap-3 text-small">
            <dl className="flex flex-col gap-1 rounded-lg border bg-card p-2">
              <dt className="font-semibold">{t("gold.counter.weight")}</dt>
              <dd className="tabular-nums">{g.grams(weight)}</dd>
              <dt className="text-caption text-muted-foreground">{t("gold.counter.equiv")}</dt>
              <dd className="tabular-nums">{g.grams(equivalent)}</dd>
              <dt className="text-caption text-muted-foreground">{t("gold.counter.trade_in")}</dt>
              <dd className="tabular-nums">{g.grams(tradeWeight)}</dd>
            </dl>
            <dl className="flex flex-col gap-1 rounded-lg border bg-card p-2">
              <dt className="font-semibold">{t("gold.counter.money")}</dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(subtotal))} />
              </dd>
              <dt className="text-caption text-muted-foreground">{t("gold.counter.profit")}</dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(profit))} />
              </dd>
              <dt className="text-caption text-muted-foreground">{t("gold.counter.discount")}</dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(discount))} />
              </dd>
              <dt className="text-caption text-muted-foreground">{t("gold.counter.trade_credit")}</dt>
              <dd>
                <Amount value={fmt.amount(iqdOf(credit))} tone="credit" />
              </dd>
            </dl>
            {vatRate === "0" ? null : (
              <div className="col-span-full">
                <VatToggle rate={vatRate} tax={tax} exempt={taxExempt} onChange={setTaxExempt} />
              </div>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={invDiscountId}>{t("gold.counter.invoice_discount")}</Label>
            <NumberInput
              id={invDiscountId}
              dir="ltr"
              inputMode="numeric"
              spreadsheet="money"
              value={invDiscount}
              aria-invalid={invDiscBad ? true : undefined}
              onValueChange={setInvDiscount}
              data-testid="counter-invoice-discount"
            />
            {invDiscBad ? (
              <span role="alert" className="text-caption text-destructive">
                {t("gold.counter.invoice_discount_over")}
              </span>
            ) : null}
          </div>
          <div className="flex flex-col gap-1 border-t pt-3">
            <span className="text-small text-muted-foreground">{t("gold.counter.due")}</span>
            <Amount value={fmt.amount(iqdOf(due))} unit={fmt.currency(baseUnit())} className="text-display font-bold" />
          </div>
          <div className="mt-auto flex flex-col gap-2">
            <Button size="lg" className="min-h-14 text-body" onClick={() => openPay()} data-testid="counter-pay-open">
              <Wallet aria-hidden />
              {t("gold.counter.pay_button")}
              <Kbd className="ms-auto">{KEYS.settle.label}</Kbd>
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="min-h-11" onClick={hold} disabled={empty} data-testid="counter-hold">
                <PauseCircle aria-hidden />
                {t("gold.counter.hold")}
                <Kbd className="ms-auto">{KEYS.hold.label}</Kbd>
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setDialog({ kind: "recall" })}
                data-testid="counter-recall-open"
              >
                <History aria-hidden />
                {t("gold.counter.recall")} ({fmt.number(String(held.length))})
                <Kbd className="ms-auto">{KEYS.recall.label}</Kbd>
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setDialog({ kind: "trade" })}
                data-testid="counter-trade-open"
              >
                <Recycle aria-hidden />
                {t("gold.counter.trade_in")}
                <Kbd className="ms-auto">{KEYS.tradeIn.label}</Kbd>
              </Button>
              <Button variant="outline" className="min-h-11" onClick={reprint} disabled={!receipt}>
                <Printer aria-hidden />
                {t("gold.counter.reprint")}
                <Kbd className="ms-auto">{KEYS.reprint.label}</Kbd>
              </Button>
            </div>
          </div>
        </aside>
      </div>

      {dialog?.kind === "types" ? <TypePicker onPick={pick} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "metal" ? (
        <MetalDialog
          metal={dialog.metal}
          rates={rate.data?.metals}
          onAdd={(extra) => {
            setExtras((es) => [...es, extra]);
            setLastNumber(null);
            setDialog(null);
            setTimeout(() => searchRef.current?.focus(), 0);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "trade" ? (
        <TradeDialog
          rates={rates}
          defaultPct={settings.data?.default_deduction_pct ?? "0"}
          trades={trades}
          onAdd={(trade) => {
            setTrades((ts) => [...ts, trade]);
            setLastNumber(null);
          }}
          onRemove={(index) => setTrades((ts) => ts.filter((_, i) => i !== index))}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "recall" ? (
        <RecallDialog
          held={held}
          onRecall={recall}
          onDrop={(id) => saveHeld(held.filter((h) => h.id !== id))}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "pay" ? (
        <PayDialog
          breakdown={{
            metal,
            wage,
            profit,
            stone,
            discount,
            invoiceDiscount: invDisc,
            credit,
            due,
            tax,
            taxRate: vatRate,
          }}
          tenders={tenders}
          tenderErrors={textErrors.tenders}
          onChange={setTenders}
          focus={dialog.focus}
          rate21={rateOf(rates, refKarat)?.sell.minor}
          onAccount={party !== ""}
          accounts={(moneyAccounts.data ?? []).filter((a) => a.balance.unit === baseUnit())}
          fxAccounts={fxAccounts}
          fx={fx}
          onFx={setFx}
          fxBase={fxBase}
          picks={picks}
          onPick={(m, v) => setPicks((p) => ({ ...p, [m]: v }))}
          handBack={handBack}
          onHandBack={setHandBack}
          busy={complete.isPending}
          onPost={post}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "receipt" && receipt ? (
        <ReceiptPreview data={receipt} onPrint={reprint} onClose={() => setDialog(null)} />
      ) : null}
      {receipt ? <Receipt data={receipt} /> : null}
    </section>
  );
}
