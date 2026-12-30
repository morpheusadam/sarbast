import type { Item, MoneyAccount } from "@sarbast/client-core";
import { decStr, intStr, isoDate } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, cn, EmptyState, getDevicePref, Input, setDevicePref, useToast } from "@sarbast/ui-kit";
import { useNavigate } from "@tanstack/react-router";
import { Minus, Plus, Printer, ShoppingBasket, Star, Trash2, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { atPriceList, PACK, withPackCodes } from "../customer-price";
import { iqdOf, useCoreMutation, useCoreQuery, useErrorText, useQuotedRates, workingDate } from "../lib";
import { PartyField } from "../party-field";
import { ScanBox, type ScanFound } from "../screens/scan-box";
import { convertMinor, ownPrice } from "../shop-invoice-math";
import { useShop } from "../shop";
import { Panel, plainAmount, Screen, toMinor } from "../ui";
import { type CartLine, cartTotal, type PayWay, split, step, typedQty } from "./counter-math";
import { setIntake, useIntake } from "./intake";
import { foldName } from "./sentence";

interface Sale {
  id: number;
  lines: CartLine[];
  party: string;
  way: PayWay;
  /** Cash handed over, as typed. */
  given: string;
}

const SALES = "counter.sales";
const STARS = "counter.favourites";
const WAYS: readonly PayWay[] = ["cash", "card", "mixed", "credit"];
const emptySale = (id: number): Sale => ({ id, lines: [], party: "", way: "cash", given: "" });

/** The counter takes home money only, so a box or bank in another currency is left alone. */
const accountOf = (accounts: readonly MoneyAccount[], kind: "cash" | "bank", unit: string) =>
  accounts.find((a) => a.kind === kind && a.balance.unit === unit);

/** A list kept on this device (the preference store holds text only). */
function kept<T>(name: string): T[] {
  try {
    const list: unknown = JSON.parse(getDevicePref<string>(name, "[]"));
    return Array.isArray(list) ? (list as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * The counter of a shop: scan or pick the goods, say how it is paid, done. Several customers can be
 * served side by side; open sales stay on this device until they are sold or closed.
 */
export function CounterScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const intake = useIntake();
  const unit = baseUnit();
  const shop = useShop();

  const items = useCoreQuery("core.item.list", {});
  const accounts = useCoreQuery("core.money.accounts", {});
  const settings = useCoreQuery("core.settings.get", {});
  const save = useCoreMutation("core.invoice.save");

  const [sales, setSales] = useState<Sale[]>(() => {
    const open = kept<Sale>(SALES);
    return open.length ? open : [emptySale(1)];
  });
  const [at, setAt] = useState(() => sales[0]?.id ?? 1);
  const [stars, setStars] = useState<string[]>(() => kept<string>(STARS));
  const [search, setSearch] = useState("");
  const [pick, setPick] = useState(0);
  const [selling, setSelling] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const givenRef = useRef<HTMLInputElement>(null);
  const codesRef = useRef<((code: string) => void) | null>(null);

  useEffect(() => setDevicePref(SALES, JSON.stringify(sales)), [sales]);

  const sale = sales.find((s) => s.id === at) ?? sales[0] ?? emptySale(1);
  // A sale on its way to the books takes no more changes.
  const change = (patch: Partial<Sale>) => {
    if (sale.id === selling) return;
    setSales((all) => all.map((s) => (s.id === sale.id ? { ...s, ...patch } : s)));
  };

  // In the shop a customer on the wholesale or colleague list is charged from it, as on the invoice form.
  const priceLists = useCoreQuery("core.price.levels", {}, shop);
  const level = priceLists.data?.find((l) => l.party_id === sale.party)?.level;
  const list = (items.data ?? []).filter((i) => i.active).map((i) => atPriceList(i, level));
  const itemOf = (id: string) => list.find((i) => i.id === id);
  const scannable = shop ? withPackCodes(list) : list;

  const quoted = useQuotedRates(
    list.flatMap((i) => [i.price.unit, i.pack?.price?.unit ?? unit]).filter((u) => u !== unit),
    isoDate(workingDate()),
  );
  const rateOf = (code: string) => quoted.rows.find((r) => r.code === code)?.rate ?? "";
  /** The price of one piece or pack in home money at today's rate; null when there is no rate. */
  const homePrice = (item: Item, pack: boolean) => {
    const minor = ownPrice(item, "sale", pack, (m, from) => convertMinor(m, from, unit, unit, rateOf));
    return minor === null ? null : String(minor);
  };
  const lines = sale.lines.map((l) => {
    const item = l.auto ? itemOf(l.item) : undefined;
    return item ? { ...l, price: homePrice(item, !!l.pack) ?? l.price } : l;
  });
  const nameOf = (item: Item | undefined, pack: boolean) =>
    pack && item?.pack
      ? `${item.name} (${t("core.shop.by_pack", { pack: item.pack.label || t("core.shop.pack"), n: fmt.number(item.pack.size) })})`
      : (item?.name ?? "");

  const companyTax = settings.data?.profile.tax_rate_pct ?? "0";
  const rates = lines.map((l) => itemOf(l.item)?.tax_rate ?? companyTax);
  const total = cartTotal(lines, rates).total;
  const given = sale.given.trim() ? toMinor(sale.given, unit) : null;
  const paid = split(total, sale.way, given === null ? null : BigInt(given));
  const money = (minor: bigint) => fmt.money(iqdOf(String(minor)));

  const add = (found: Item, qty?: string, priceMinor?: string) => {
    const pack = found.id.endsWith(PACK);
    const item = pack ? itemOf(found.id.slice(0, -PACK.length)) : found;
    if (!item) return;
    const price = priceMinor ?? homePrice(item, pack);
    if (price === null) {
      toast.add({ title: t("core.counter.no_rate", { name: item.name, unit: item.price.unit }), type: "error" });
      return;
    }
    const same = lines.findIndex((l) => l.item === item.id && !!l.pack === pack && l.price === price);
    change({
      lines:
        same >= 0 && !qty
          ? sale.lines.map((l, n) => (n === same ? { ...l, qty: step(l.qty, 1) } : l))
          : [
              ...sale.lines,
              {
                item: item.id,
                qty: qty ?? "1",
                price,
                ...(pack ? { pack } : {}),
                ...(shop && priceMinor === undefined ? { auto: true } : {}),
              },
            ],
    });
    setSearch("");
    setPick(0);
  };
  const scanned = (f: ScanFound) => add(f.item, f.qty, f.priceMinor);

  // A code scanned on another screen arrives here once the goods are loaded.
  const code = intake?.scan;
  useEffect(() => {
    if (!code || !items.data || quoted.pending || !codesRef.current) return;
    setIntake(null);
    codesRef.current(code);
  }, [code, items.data, quoted.pending]);

  const needle = foldName(search);
  const hits = needle
    ? scannable
        .filter(
          (i) =>
            i.barcode === needle ||
            (!i.id.endsWith(PACK) && (foldName(i.name).includes(needle) || i.code.startsWith(needle))),
        )
        .slice(0, 8)
    : [];
  const favourites = list.filter((i) => stars.includes(i.id));
  const shelf = (favourites.length ? favourites : list).slice(0, 12);
  const star = (id: string) => {
    const next = stars.includes(id) ? stars.filter((s) => s !== id) : [...stars, id];
    setStars(next);
    setDevicePref(STARS, JSON.stringify(next));
  };

  const another = () => {
    const id = Math.max(0, ...sales.map((s) => s.id)) + 1;
    setSales([...sales, emptySale(id)]);
    setAt(id);
    searchRef.current?.focus();
  };
  // Works on the latest list: a sale saved a moment ago must not undo what was added elsewhere since.
  // A closed current sale falls back to the first one.
  const closeSale = (id: number) => {
    setSales((all) => {
      const rest = all.filter((s) => s.id !== id);
      return rest.length ? rest : [emptySale(1)];
    });
    searchRef.current?.focus();
  };

  const till = accountOf(accounts.data ?? [], "cash", unit);
  const bank = accountOf(accounts.data ?? [], "bank", unit);
  const badQty = sale.lines.some((l) => typedQty(l.qty) === null);
  const ready =
    sale.lines.length > 0 &&
    !badQty &&
    total > 0n &&
    (sale.way === "credit" || paid.owed === 0n ? true : !!sale.party) &&
    (sale.way !== "credit" || !!sale.party) &&
    (paid.cash === 0n || !!till) &&
    (paid.card === 0n || !!bank) &&
    // the customer's price list is still on its way
    !(shop && sale.party && priceLists.isPending) &&
    !save.isPending;

  const sell = (print: boolean) => {
    if (!ready) return;
    const today = isoDate(workingDate());
    const payments = [
      ...(paid.cash > 0n
        ? [{ account_id: till?.id ?? "", amount_minor: intStr(String(paid.cash)), method: "cash" as const }]
        : []),
      ...(paid.card > 0n
        ? [{ account_id: bank?.id ?? "", amount_minor: intStr(String(paid.card)), method: "card" as const }]
        : []),
    ];
    setSelling(sale.id);
    save.mutate(
      {
        kind: "sale",
        party_id: sale.party ?? "",
        ...(sale.party ? {} : { walk_in: true }),
        date: today,
        due_date: today,
        notes: "",
        post: true,
        ...(payments.length ? { payments } : {}),
        lines: lines.map((l) => ({
          item_id: l.item,
          ...(l.pack ? { pack: true } : {}),
          qty: decStr(typedQty(l.qty) ?? "0"),
          unit_price_minor: intStr(l.price || "0"),
          discount_minor: intStr("0"),
        })),
      },
      {
        onSuccess: (done) => {
          toast.add({
            title: t("core.counter.sold", { number: done.number }),
            ...(paid.change > 0n ? { description: t("core.counter.give_back", { amount: money(paid.change) }) } : {}),
            type: "success",
          });
          closeSale(sale.id);
          if (print) void navigate({ to: "/print/$id", params: { id: done.id } });
        },
        onSettled: () => setSelling(null),
      },
    );
  };

  const keys = (e: KeyboardEvent) => {
    const run: Record<string, () => void> = {
      F2: () => searchRef.current?.focus(),
      F7: another,
      F6: () => setAt(sales[(sales.findIndex((s) => s.id === sale.id) + 1) % sales.length]?.id ?? sale.id),
      F8: () => givenRef.current?.focus(),
      F9: () => sell(false),
      F10: () => sell(true),
    };
    const action = run[e.key];
    if (!action) return;
    e.preventDefault();
    action();
  };

  const searchKeys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setPick((p) => (p + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % Math.max(1, hits.length));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const hit = hits[pick];
      // Digits are a scanned code (a scale's label included); words pick from the list.
      if (/^\d{6,}$/.test(search.trim())) {
        codesRef.current?.(search);
        setSearch("");
      } else if (hit) add(hit);
    } else if (!search && (e.key === "+" || e.key === "-") && sale.lines.length) {
      e.preventDefault();
      change({
        lines: sale.lines.map((l, n) =>
          n === sale.lines.length - 1 ? { ...l, qty: step(l.qty, e.key === "+" ? 1 : -1) } : l,
        ),
      });
    }
  };

  const patchLine = (n: number, patch: Partial<CartLine>) =>
    change({ lines: sale.lines.map((l, i) => (i === n ? { ...l, ...patch } : l)) });

  return (
    <Screen title={t("core.counter.title")} description={t("core.counter.keys")} testId="counter">
      {/* The keys work from anywhere on the counter. */}
      <div className="flex flex-col gap-4" onKeyDown={keys}>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("core.counter.open_sales")}>
          {sales.map((s, n) => (
            <span key={s.id} className="flex items-center">
              <Button
                variant={s.id === sale.id ? "default" : "outline"}
                size="sm"
                className="max-md:min-h-11"
                aria-pressed={s.id === sale.id}
                onClick={() => setAt(s.id)}
                data-testid={`counter-sale-${n}`}
              >
                {t("core.counter.sale_n", { n: fmt.number(String(n + 1)) })}
                {s.lines.length ? ` (${fmt.number(String(s.lines.length))})` : ""}
              </Button>
              {sales.length > 1 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="max-md:min-h-11"
                  aria-label={t("core.counter.close_sale", { n: fmt.number(String(n + 1)) })}
                  disabled={s.id === selling}
                  onClick={() => closeSale(s.id)}
                >
                  <X aria-hidden />
                </Button>
              ) : null}
            </span>
          ))}
          <Button variant="ghost" size="sm" onClick={another} className="max-md:min-h-11" data-testid="counter-new">
            <Plus aria-hidden />
            {t("core.counter.another")}
          </Button>
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Panel title={t("core.counter.goods")}>
              <div className="flex flex-col gap-2">
                <Input
                  ref={searchRef}
                  autoFocus
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPick(0);
                  }}
                  onKeyDown={searchKeys}
                  placeholder={t("core.counter.find")}
                  aria-label={t("core.counter.find")}
                  className="h-12 text-body"
                  data-testid="counter-search"
                />
                {hits.length ? (
                  <ul className="divide-y rounded-lg border" data-testid="counter-hits">
                    {hits.map((i, n) => {
                      const pack = i.id.endsWith(PACK);
                      const id = pack ? i.id.slice(0, -PACK.length) : i.id;
                      const price = pack ? homePrice(itemOf(id) ?? i, true) : null;
                      const name = nameOf(i, pack);
                      return (
                        <li key={i.id} className={cn("flex items-center", n === pick && "bg-muted")}>
                          <button
                            type="button"
                            className="flex min-h-11 flex-1 items-center gap-3 px-3 text-start"
                            onClick={() => add(i)}
                          >
                            <span className="min-w-0 flex-1 truncate">{name}</span>
                            <span className="tabular-nums">
                              {price === null ? fmt.money(i.price) : money(BigInt(price))}
                            </span>
                          </button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="max-md:min-h-11"
                            aria-pressed={stars.includes(id)}
                            aria-label={t("core.counter.favourite", { name })}
                            onClick={() => star(id)}
                          >
                            <Star aria-hidden className={stars.includes(id) ? "fill-current" : ""} />
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                ) : needle ? (
                  <p className="text-small text-muted-foreground">{t("core.counter.no_hit")}</p>
                ) : null}
                <ScanBox
                  items={scannable}
                  codesRef={codesRef}
                  waiting={items.isPending || quoted.pending}
                  onFound={scanned}
                  onCreate={(barcode) => void navigate({ to: "/items", search: { new: "1", barcode } as never })}
                />
                <ul
                  className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4"
                  aria-label={t("core.counter.quick_goods")}
                >
                  {shelf.map((i) => (
                    <li key={i.id} className={favourites.length ? undefined : "max-md:nth-[n+7]:hidden"}>
                      <button
                        type="button"
                        className="flex min-h-16 w-full flex-col justify-between gap-1 rounded-lg border p-2 text-start hover:bg-muted"
                        onClick={() => add(i)}
                        data-testid="counter-quick"
                      >
                        <span className="line-clamp-2 text-small font-medium">{i.name}</span>
                        <span className="text-caption text-muted-foreground tabular-nums">{fmt.money(i.price)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {favourites.length ? null : (
                  <p className="text-caption text-muted-foreground">{t("core.counter.star_hint")}</p>
                )}
              </div>
            </Panel>

            <Panel title={t("core.counter.cart")}>
              {sale.lines.length ? (
                <ul className="divide-y" data-testid="counter-cart">
                  {lines.map((l, n) => {
                    const name = nameOf(itemOf(l.item), !!l.pack);
                    return (
                      <li key={`${l.item}-${n}`} className="flex flex-wrap items-center gap-2 py-2">
                        <span className="min-w-0 flex-1 basis-40 truncate font-medium">{name}</span>
                        <span className="flex items-center gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            className="max-md:size-11"
                            aria-label={t("core.counter.less", { name })}
                            onClick={() => patchLine(n, { qty: step(l.qty, -1) })}
                          >
                            <Minus aria-hidden />
                          </Button>
                          <Input
                            value={l.qty}
                            onChange={(e) => patchLine(n, { qty: e.target.value })}
                            inputMode="decimal"
                            dir="ltr"
                            className="h-9 w-16 text-center max-md:h-11"
                            aria-label={t("core.counter.qty", { name })}
                            data-testid={`counter-qty-${n}`}
                          />
                          <Button
                            variant="outline"
                            size="sm"
                            className="max-md:size-11"
                            aria-label={t("core.counter.more", { name })}
                            onClick={() => patchLine(n, { qty: step(l.qty, 1) })}
                          >
                            <Plus aria-hidden />
                          </Button>
                        </span>
                        <span className="w-32 text-end font-medium tabular-nums">
                          {money(cartTotal([l], ["0"]).total)}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="max-md:size-11"
                          aria-label={t("core.counter.remove", { name })}
                          onClick={() => change({ lines: sale.lines.filter((_, i) => i !== n) })}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <EmptyState icon={ShoppingBasket} title={t("core.counter.empty")} />
              )}
            </Panel>
          </div>

          <Panel title={t("core.counter.payment")}>
            <div className="flex flex-col gap-3">
              <p className="flex items-baseline justify-between gap-2">
                <span>{t("core.counter.total")}</span>
                <span className="text-title font-bold tabular-nums" data-testid="counter-total">
                  {money(total)}
                </span>
              </p>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label={t("core.counter.payment")}>
                {WAYS.map((w) => (
                  <Button
                    key={w}
                    variant={sale.way === w ? "default" : "outline"}
                    className="min-h-11"
                    aria-pressed={sale.way === w}
                    onClick={() => change({ way: w })}
                    data-testid={`counter-way-${w}`}
                  >
                    {t(`core.counter.way.${w}`)}
                  </Button>
                ))}
              </div>
              {sale.way !== "card" ? (
                <label className="flex flex-col gap-1 text-small">
                  {t("core.counter.given")}
                  <Input
                    ref={givenRef}
                    value={sale.given}
                    onChange={(e) => change({ given: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") sell(false);
                    }}
                    inputMode="decimal"
                    dir="ltr"
                    placeholder={total > 0n && sale.way === "cash" ? plainAmount(iqdOf(String(total))) : ""}
                    className="h-11"
                    data-testid="counter-given"
                  />
                </label>
              ) : null}
              {paid.change > 0n ? (
                <p className="flex items-baseline justify-between rounded-lg bg-muted p-3" data-testid="counter-change">
                  <span>{t("core.counter.change")}</span>
                  <span className="text-title font-bold tabular-nums">{money(paid.change)}</span>
                </p>
              ) : null}
              {sale.way === "mixed" && paid.card > 0n ? (
                <p className="flex justify-between text-small">
                  <span>{t("core.counter.by_card")}</span>
                  <span className="tabular-nums">{money(paid.card)}</span>
                </p>
              ) : null}
              <div className="flex flex-col gap-1 text-small">
                <span>{t("core.counter.customer")}</span>
                <PartyField
                  id="counter-customer"
                  label={t("core.counter.customer")}
                  value={sale.party}
                  onSelect={(party) => change({ party })}
                />
              </div>
              {paid.owed > 0n && !sale.party && sale.lines.length ? (
                <p className="text-small text-warning">{t("core.counter.need_customer")}</p>
              ) : null}
              {paid.card > 0n && !bank && accounts.data ? (
                <p className="text-small text-warning">{t("core.counter.no_bank")}</p>
              ) : null}
              {save.error ? (
                <p role="alert" className="text-small text-destructive">
                  {errorText(save.error)}
                </p>
              ) : null}
              {badQty ? (
                <p role="alert" className="text-small text-destructive">
                  {t("core.error.invoice.line.qty_positive")}
                </p>
              ) : null}
              <Button
                size="lg"
                className="min-h-12"
                disabled={!ready}
                onClick={() => sell(false)}
                data-testid="counter-sell"
              >
                {t("core.counter.sell")}
              </Button>
              <Button variant="outline" className="min-h-11" disabled={!ready} onClick={() => sell(true)}>
                <Printer aria-hidden />
                {t("core.counter.sell_print")}
              </Button>
            </div>
          </Panel>
        </div>
      </div>
    </Screen>
  );
}
