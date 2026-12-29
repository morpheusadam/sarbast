import { atPriceList } from "../customer-price";
import {
  decAdd,
  decCmp,
  decStr,
  intStr,
  type Invoice,
  type InvoiceDraft,
  isoDate,
  isOverLimit,
  type Item,
  parseUserDecimal,
  toUserDecimal,
} from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { useDraftClose, useDraftState } from "@sarbast/sdk";
import {
  Amount,
  Button,
  getAfterSave,
  Kbd,
  KEYS,
  lastOr,
  Lookup,
  type LookupOption,
  matchKey,
  NumberInput,
  QueryState,
  StatusChip,
  TemplateMenu,
  useDevicePref,
  useFormTemplates,
  useToast,
  writeLast,
} from "@sarbast/ui-kit";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { type Prefill, prefillOf } from "../smart/intake";
import { PhotoBeside, useAttachPhoto } from "../smart/photo";
import { PenLine } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CurrencyChip, FxRateBlock, type FxState, NO_FX, useDocCurrencies } from "../fx";
import {
  addDaysIso,
  iqdOf,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useFieldErrors,
  useMoney,
  useQuotedRates,
  workingDate,
} from "../lib";
import { PartyField } from "../party-field";
import { useShop, warehouseName } from "../shop";
import {
  convertMinor,
  discountText,
  invoiceSum,
  lineSum,
  ownPrice,
  type ShopLine,
  shopLine,
  typedAmount,
} from "../shop-invoice-math";
import { FormDialog, Panel, Screen, SelectField, TextField, toMinor } from "../ui";
import { VoiceLauncher } from "../voice/voice-entry";
import { ItemPanel } from "./item-panel";
import { QuickParty } from "./quick-party";
import { ScanBox, type ScanFound } from "./scan-box";
import { PREF } from "./settings-prefs";
import { type LineErrors, ShopLineRow } from "./shop-line-row";
import { priceWarnings } from "../shop-invoice-warnings";
import { ShopExtra } from "./shop-invoice-extra";
import { ItemThumb } from "./shop-common";
import {
  type SettleMode,
  ShopSettle,
  shopTender,
  type ShopTender,
  sumTenders,
  tenderInput,
  useTenderRates,
} from "./shop-settle";
import { useAltT, useTemplateLabels } from "./template-hotkey";

type Kind = "sale" | "purchase";
const base = { sale: "/sales", purchase: "/purchases" } as const;
export const WALK_IN = "WALKIN";
const PACK = ":pack";
const nextKey = (rows: readonly { key: number }[]) => Math.max(0, ...rows.map((r) => r.key)) + 1;

type InvoiceTemplate = {
  doc: Kind;
  party: string;
  notes: string;
  lines: { item_id: string; qty: string; price: string; discount: string }[];
};

/** The lines of a stored invoice back in the form, as they were typed. */
function linesOf(inv: Invoice): ShopLine[] {
  const unit = inv.owed_unit ?? baseUnit();
  return inv.lines.map((l, n) => {
    const as = l.input;
    const discount = as?.discount_minor ?? l.discount.minor;
    // A prefill with no price said leaves it empty: the form then uses the item's own.
    const price = as?.unit_price_minor ?? l.unit_price.minor;
    return shopLine(n + 1, {
      item: l.item_id ?? "",
      words: l.item_id ? "" : (l.description ?? l.item_name),
      qty: toUserDecimal(as?.qty ?? l.qty),
      price: price === "" ? null : toUserDecimal(typedAmount(price, unit)),
      discount: BigInt(discount) === 0n ? "" : toUserDecimal(typedAmount(discount, unit)),
      pack: as?.pack === true,
      warehouse: as?.warehouse_id && as.warehouse_id !== inv.warehouse_id ? as.warehouse_id : "",
      seller: l.seller_id ?? "",
      tax: as?.tax_rate ?? "",
    });
  });
}

/** New sale or purchase of the shop edition, starting from an older invoice when the address names one. */
export function ShopInvoiceNew({ kind }: { kind: Kind }) {
  const { copy, quick } = useSearch({ strict: false }) as { copy?: string; quick?: string };
  // Typed or photographed in the smart box: the form starts filled.
  const filled = quick ? prefillOf(quick) : undefined;
  if (filled)
    return (
      <PhotoBeside photo={filled.photo}>
        <ShopInvoiceForm key={quick} kind={kind} source={filled.source} copy photo={filled.photo} said={filled.said} />
      </PhotoBeside>
    );
  return copy ? <Loaded kind={kind} id={copy} copy /> : <ShopInvoiceForm kind={kind} />;
}

/** The same form on a saved invoice: saving puts a new version in its place, under the same number. */
export function ShopInvoiceEdit({ kind }: { kind: Kind }) {
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  return <Loaded kind={kind} id={id} />;
}

function Loaded({ kind, id, copy }: { kind: Kind; id: string; copy?: boolean }) {
  const t = useT();
  const errorText = useErrorText();
  const inv = useCoreQuery("core.invoice.get", { id });
  if (inv.data) return <ShopInvoiceForm kind={kind} source={inv.data} copy={copy} />;
  return (
    <Screen title={t("core.common.loading")}>
      <QueryState
        pending={inv.isPending}
        error={inv.error ? errorText(inv.error) : null}
        onRetry={() => inv.refetch()}
        rows={6}
      >
        {null}
      </QueryState>
    </Screen>
  );
}

/**
 * One screen for the whole job: pick the goods, say how it is paid, save. Nobody has to be named, no accounting word is
 * needed, and everything less common stays behind a small button.
 */
function ShopInvoiceForm({
  kind,
  source,
  copy,
  photo,
  said,
}: {
  kind: Kind;
  source?: Invoice;
  copy?: boolean;
  photo?: File;
  said?: Prefill["said"];
}) {
  const attachPhoto = useAttachPhoto();
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const sale = kind === "sale";
  const old = copy ? undefined : source;
  const home = baseUnit();

  const items = useCoreQuery("core.item.list", {});
  const shop = useShop();
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const accounts = useCoreQuery("core.money.accounts", {});
  const settings = useCoreQuery("core.settings.get", {}).data;
  const warehouses = (useCoreQuery("core.warehouse.list", {}).data ?? []).filter((w) => w.active);
  const sellers = useCoreQuery("core.party.list", { kind: "employee" }, sale).data ?? [];
  const clubRule = useCoreQuery("core.club.rules", {}, sale).data;
  const save = useCoreMutation("core.invoice.save");
  const serverErrors = useFieldErrors(save.error);
  const currencies = useDocCurrencies(accounts.data ?? []);
  const [autoPrint] = useDevicePref<boolean>(PREF.afterAutoPrint, false);
  const printAfter = autoPrint || ((settings?.print.auto_print && settings.print.auto_print_invoices) ?? false);

  const closeDraft = useDraftClose();
  const [partyId, setPartyId] = useDraftState("party", source?.party_id ?? "");
  const [date, setDate] = useDraftState<string>("date", () => said?.date ?? old?.date ?? workingDate());
  const [due, setDue] = useDraftState<string>("due", old?.due_date ?? "");
  const [notes, setNotes] = useDraftState("notes", source?.notes ?? "");
  const [docNo, setDocNo] = useDraftState("docno", "");
  const [pending, setPending] = useDraftState("delivery_pending", old?.delivery_pending ?? false);
  const [warehouse, setWarehouse] = useDraftState("warehouse", source?.warehouse_id ?? "");
  const [lines, setLines] = useDraftState<ShopLine[]>("lines", () => (source ? linesOf(source) : []));
  // "" = the company's own money, which may be known only after the first paint
  const [chosenUnit, setDocUnit] = useDraftState("unit", source?.owed_unit ?? "");
  const docUnit = chosenUnit || home;
  const [docFx, setDocFx] = useDraftState<FxState>("fx", () =>
    old?.owed_unit && old.rate ? { rate: old.rate, source: old.rate_source ?? "manual", at: old.rate_at ?? "" } : NO_FX,
  );
  const [whole, setWhole] = useDraftState("discount", () =>
    source?.spread_minor && source.spread_minor !== "0"
      ? toUserDecimal(typedAmount(source.spread_minor, source.owed_unit ?? home))
      : "",
  );
  const [tax, setTax] = useDraftState<string | null>("tax", null);
  const [mode, setMode] = useDraftState<SettleMode>("mode", () => {
    if (said?.method) return "full";
    if (old) return "none";
    const last = lastOr(`shop.settle.${kind}`, ["full", "none"], "full");
    return last === "none" ? "none" : "full";
  });
  const [tenders, setTenders] = useDraftState<ShopTender[]>("tenders", () => [
    said?.method
      ? {
          ...shopTender(1, null, said.method === "bank" ? "transfer" : said.method),
          account: said.accountId ?? "",
        }
      : shopTender(1, null),
  ]);
  const extraWas = sale ? undefined : source?.extra;
  const [extra, setExtra] = useDraftState("extra", () => {
    if (!extraWas) return "";
    const minor = extraWas.account_id ? extraWas.base_minor : (extraWas.doc_minor ?? extraWas.base_minor);
    return toUserDecimal(typedAmount(minor, extraWas.account_id ? home : (source?.owed_unit ?? home)));
  });
  const [extraFrom, setExtraFrom] = useDraftState("extra_from", extraWas?.account_id ?? "");
  const me = useCoreQuery("core.system.hello", {}).data;
  const [clubPts, setClubPts] = useState("");
  const [more, setMore] = useState(false);
  const [tried, setTried] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [overLimit, setOverLimit] = useState<{ message: string; confirm: () => void } | null>(null);
  const [newItem, setNewItem] = useState<{ name: string; barcode?: string } | null>(null);

  const formId = useId();
  const fieldId = (name: string) => `${formId}-${name}`;
  const wanted = useRef<string | null>(null);
  const query = useRef("");
  const codesRef = useRef<((code: string) => void) | null>(null);
  const [searchNo, setSearchNo] = useState(0);
  useEffect(() => {
    const node = wanted.current ? document.getElementById(`${formId}-${wanted.current}`) : null;
    if (!node) return;
    wanted.current = null;
    node.focus();
  });
  const focus = (name: string) => {
    const node = document.getElementById(fieldId(name));
    if (node) node.focus();
    else wanted.current = name;
  };

  // a customer on the wholesale or colleague list is charged from it
  const priceLists = useCoreQuery("core.price.levels", {}, sale && shop).data;
  const list = sale ? priceLists?.find((l) => l.party_id === partyId)?.level : undefined;
  const goods = useMemo(() => (items.data ?? []).map((i) => atPriceList(i, list)), [items.data, list]);
  const itemMap = useMemo(() => new Map(goods.map((i) => [i.id, i])), [goods]);
  const party = (parties.data ?? []).find((p) => p.id === partyId && p.code !== WALK_IN);
  const named = !!partyId && (parties.isPending || !!party);
  const main = warehouses.find((w) => w.is_default)?.id ?? "";
  const place = warehouse || main;
  const levels = useCoreQuery("core.stock.levels", {}, warehouses.length > 1).data;

  // every rate the form may need: item prices, accounts and the invoice itself
  const foreign = [
    docUnit,
    ...(accounts.data ?? []).map((a) => a.balance.unit),
    ...lines.map((l) => itemMap.get(l.item)?.price.unit ?? home),
    ...lines.map((l) => itemMap.get(l.item)?.cost.unit ?? home),
  ].filter((u) => u !== home);
  const quoted = useQuotedRates(foreign, isoDate(date)).rows;
  const rateOf = (unit: string) =>
    (unit === docUnit && docFx.rate) || (quoted.find((r) => r.code === unit)?.rate ?? "");
  const inDoc = (minor: bigint, unit: string) => convertMinor(minor, unit, docUnit, home, rateOf);
  const owed = docUnit !== home;
  const tenderRate = useTenderRates(tenders, foreign, rateOf);
  const doc = (minor: bigint) => ({ unit: docUnit, minor: intStr(String(minor)) });

  const companyTax = settings?.profile.tax_rate_pct ?? "0";
  // the company setting: one rate for the whole invoice, or a rate on every line
  const oneTax = settings?.sales?.tax_mode === "invoice";
  const taxOn = oneTax || Number(companyTax) > 0 || lines.some((l) => l.tax || itemMap.get(l.item)?.tax_rate);
  const sourceTax = source?.lines[0]?.input?.tax_rate;
  const taxText = tax ?? sourceTax ?? companyTax;
  const priceOf = (l: ShopLine): bigint | null => {
    if (l.price !== null) {
      const typed = toMinor(l.price, docUnit);
      return typed === null ? null : BigInt(typed);
    }
    const item = itemMap.get(l.item);
    return item ? ownPrice(item, kind, l.pack && !!item.pack, inDoc) : null;
  };
  const priceText = (l: ShopLine) => {
    if (l.price !== null) return l.price;
    const own = priceOf(l);
    return own === null || own === 0n ? "" : toUserDecimal(typedAmount(own, docUnit));
  };
  const rows = lines.map((l) => {
    const price = priceOf(l);
    const gross = lineSum(l.qty, price, 0n).gross;
    const discount = discountText(l.discount, docUnit, gross);
    return { l, price, discount, sum: lineSum(l.qty, price, discount ?? 0n) };
  });
  const net = rows.reduce((a, r) => a + r.sum.net, 0n);
  const wholeOff = discountText(whole, docUnit, net);
  const rateText = (l: ShopLine) =>
    parseUserDecimal(oneTax ? taxText : l.tax || (itemMap.get(l.item)?.tax_rate ?? companyTax)) ?? "0";
  const clubStatus = useCoreQuery("core.club.status", { id: partyId }, sale && !!clubRule?.enabled && !!party).data;
  const clubOn =
    !!clubStatus && !owed && !old && Number(clubRule?.redeem_per ?? 0) > 0 && Number(clubStatus.balance) > 0;
  // an edit keeps the discount its points bought, as the server does
  const clubKept =
    old?.status === "posted" && old.party_id === partyId && !owed ? BigInt(old.club_discount?.minor ?? "0") : 0n;
  const clubOff = clubKept || (clubOn && clubPts ? BigInt(clubPts) * BigInt(clubRule?.redeem_per ?? "0") : 0n);
  // points come off after the other discounts, from the first line on, as the server takes them
  let clubLeft = clubOff;
  const before = invoiceSum(
    rows.map((r) => r.sum),
    wholeOff ?? 0n,
    rows.map((r) => rateText(r.l)),
  );
  const sums = clubOff
    ? invoiceSum(
        rows.map((r) => {
          const take = clubLeft < r.sum.net ? clubLeft : r.sum.net;
          clubLeft -= take;
          return { gross: r.sum.gross, discount: r.sum.discount + take, net: r.sum.net - take };
        }),
        wholeOff ?? 0n,
        rows.map((r) => rateText(r.l)),
      )
    : before;
  const paidBefore = old ? BigInt((owed ? old.paid_doc?.minor : old.paid.minor) ?? "0") : 0n;
  const extraMinor = sale || !extra.trim() ? 0n : BigInt(toMinor(extra, extraFrom ? home : docUnit) ?? "-1");
  const onBill = extraFrom || extraMinor < 0n ? 0n : extraMinor;
  const total = sums.total + onBill;
  const toPay = total - paidBefore;
  const payMode: SettleMode = named ? mode : "full";
  const paying =
    payMode === "none" || toPay <= 0n ? [] : sumTenders(tenders, toPay, accounts.data ?? [], docUnit, tenderRate);
  const covered = paying.reduce((a, s) => a + s.covers, 0n);
  const open = toPay - covered;
  // every invoice has a day it is due: a month on while something stays owed, else its own day
  const dueText = due || (open > 0n ? addDaysIso(date, 30) : date);

  const errorsOf = (n: number): LineErrors => {
    const r = rows[n];
    if (!r) return {};
    const qty = parseUserDecimal(r.l.qty);
    return {
      item:
        (tried && !r.l.item && !r.l.words.trim() ? t("core.shop.say_what") : null) ??
        serverErrors[`lines.${n}.item_id`],
      qty:
        (tried && (qty === null || decCmp(qty, "0") <= 0) ? t("core.error.invoice.line.qty_positive") : null) ??
        serverErrors[`lines.${n}.qty`],
      price:
        (tried && r.price === null ? t("core.shop.price_needed") : null) ?? serverErrors[`lines.${n}.unit_price_minor`],
      discount:
        (tried && (r.discount === null || r.sum.net < 0n) ? t("core.shop.discount_bad") : null) ??
        serverErrors[`lines.${n}.discount_minor`],
      seller:
        (tried && sale && settings?.company.seller_required && !r.l.seller
          ? t("core.error.invoice.line.seller_required")
          : null) ?? serverErrors[`lines.${n}.seller_id`],
    };
  };
  const overPaid = covered > toPay && payMode !== "none";
  const wholeBad = wholeOff === null || wholeOff > net;
  const valid =
    lines.length > 0 &&
    rows.every(
      (r) =>
        (r.l.item || r.l.words.trim()) &&
        decCmp(parseUserDecimal(r.l.qty) ?? "0", "0") > 0 &&
        r.price !== null &&
        r.discount !== null &&
        r.sum.net >= 0n &&
        (!sale || !settings?.company.seller_required || r.l.seller),
    ) &&
    !wholeBad &&
    extraMinor >= 0n;

  const setLine = (key: number, patch: Partial<ShopLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** The same goods again raise the quantity; anything else is a new line. */
  const put = (id: string, qty = "1", price: string | null = null, stay = false) => {
    const pack = id.endsWith(PACK);
    const item = pack ? id.slice(0, -PACK.length) : id;
    const same = price === null ? lines.find((l) => l.item === item && l.pack === pack && l.price === null) : undefined;
    const key = same?.key ?? nextKey(lines);
    if (same) setLine(key, { qty: toUserDecimal(decAdd(parseUserDecimal(same.qty) ?? "0", qty)) });
    else
      setLines([
        ...lines,
        shopLine(key, { item, pack, qty: toUserDecimal(qty), price, seller: lines.at(-1)?.seller ?? "" }),
      ]);
    if (!stay) focus(`${key}:qty`);
  };
  const removeLine = (key: number) => {
    setLines(lines.filter((l) => l.key !== key));
    focus("goods");
  };
  const addWords = () => {
    const key = nextKey(lines);
    setLines([...lines, shopLine(key, { price: "", seller: lines.at(-1)?.seller ?? "" })]);
    requestAnimationFrame(() =>
      document.querySelector<HTMLInputElement>(`[data-testid="line-${lines.length}-words"]`)?.focus(),
    );
  };

  // goods sold by the pack are offered twice, so a carton code or a carton price needs no second step
  const active = goods.filter((i) => i.active);
  const priceCell = (i: Item, pack: boolean) => {
    const own = ownPrice(i, kind, pack, inDoc);
    return <bdi dir="ltr">{own === null ? "—" : money.amount(doc(own))}</bdi>;
  };
  const options: LookupOption[] = active.flatMap((i) => {
    const row = (id: string, name: string, code: string, pack: boolean): LookupOption => ({
      id,
      label: name,
      search: `${i.code} ${code}`,
      exact: [i.code, code].filter(Boolean),
      cells: [
        i.has_picture ? (
          <span className="flex items-center gap-2">
            <ItemThumb id={i.id} has className="size-8" />
            {name}
          </span>
        ) : (
          name
        ),
        <bdi dir="ltr">{i.tracked === false ? "—" : fmt.number(i.on_hand)}</bdi>,
        priceCell(i, pack),
      ],
    });
    const single = row(i.id, i.name, i.barcode, false);
    return i.pack
      ? [
          single,
          row(
            i.id + PACK,
            `${i.name} (${t("core.shop.by_pack", { pack: i.pack.label || t("core.shop.pack"), n: fmt.number(i.pack.size) })})`,
            i.pack.barcode,
            true,
          ),
        ]
      : [single];
  });
  const scannable = active.flatMap((i) =>
    i.pack?.barcode ? [i, { ...i, id: i.id + PACK, barcode: i.pack.barcode, code: "" }] : [i],
  );
  const isCode = (text: string) =>
    !!text && scannable.some((i) => i.barcode === text || (!i.id.endsWith(PACK) && i.code === text));

  const lastOf = useCoreQuery(
    "core.invoice.page",
    { kind, party_id: partyId, status: "posted", limit: 1 },
    !!party,
  ).data?.rows.find((r) => r.id !== old?.id);
  const lastInvoice = useCoreQuery("core.invoice.get", { id: lastOf?.id ?? "" }, !!lastOf).data;
  const lastPrice = (l: ShopLine) => {
    const was = l.pack ? undefined : lastInvoice?.lines.find((x) => x.item_id === l.item && l.item)?.unit_price;
    const minor = was ? inDoc(BigInt(was.minor), was.unit) : null;
    if (minor === null || minor === priceOf(l)) return undefined;
    return {
      text: money.amount(doc(minor)),
      use: () => setLine(l.key, { price: toUserDecimal(typedAmount(minor, docUnit)) }),
    };
  };
  const held = (item: Item, at: string) =>
    warehouses.length > 1
      ? (levels?.find((x) => x.item_id === item.id && x.warehouse_id === at)?.on_hand ?? "0")
      : item.on_hand;
  const warningsOf = (l: ShopLine, price: bigint | null): string[] => {
    const item = itemMap.get(l.item);
    if (!item) return [];
    const at = l.warehouse || place;
    const units = (x: ShopLine) => {
      const q = parseUserDecimal(x.qty) ?? "0";
      return x.pack && item.pack ? Number(q) * Number(item.pack.size) : Number(q);
    };
    const need = lines
      .filter((x) => x.item === l.item && (x.warehouse || place) === at)
      .reduce((a, x) => a + units(x), 0);
    const back = (old?.status === "posted" ? old.lines : [])
      .filter((x) => x.item_id === l.item && (x.warehouse_id || place) === at)
      .reduce((a, x) => a + Number(x.qty), 0);
    const stocked = item.tracked !== false;
    const out: string[] = [];
    if (sale && stocked) {
      const have = held(item, at);
      if (need > Number(have) + back) out.push(t("core.invoice.warn_stock", { stock: fmt.number(have) }));
    }
    if (price === null) return out;
    const cost = sale && stocked ? ownPrice(item, "purchase", l.pack, inDoc) : null;
    // a price the form filled in by itself is the usual one by definition
    const usual = l.price === null ? null : ownPrice(item, kind, l.pack && !!item.pack, inDoc);
    for (const w of priceWarnings({ price, usual, cost }))
      out.push(
        w === "below_cost"
          ? me?.sees_cost === false
            ? t("core.shop.warn_cost_hidden")
            : t("core.invoice.warn_cost", { cost: money.amount(doc(cost ?? 0n)) })
          : t(`core.shop.warn_${w}`),
      );
    return out;
  };

  const submit = (post: boolean, print = false, overLimitOk = false) => {
    setTried(true);
    if (!valid || (post && overPaid)) {
      toast.add({ title: t(lines.length ? "core.validation.fix_errors" : "core.shop.no_goods"), type: "error" });
      if (!lines.length) focus("goods");
      return;
    }
    if (save.isPending) return;
    const payments = post ? tenderInput(paying, docUnit, docFx, tenderRate) : [];
    const draft: InvoiceDraft = {
      kind,
      party_id: named ? partyId : "",
      ...(named ? {} : { walk_in: true }),
      date: isoDate(date),
      due_date: isoDate(dueText < date ? date : dueText),
      notes: notes.trim(),
      number: docNo.trim() || undefined,
      post,
      ...(pending ? { delivery_pending: true } : {}),
      ...(overLimitOk ? { over_limit_ok: true } : {}),
      ...(oneTax && Number(taxText || "0") === 0 ? { tax_exempt: true } : {}),
      ...(onBill > 0n || (extraMinor > 0n && extraFrom) ? { extra_minor: intStr(String(extraMinor)) } : {}),
      ...(extraMinor > 0n && extraFrom ? { extra_account_id: extraFrom } : {}),
      ...(clubOn && post && Number(clubPts) > 0 ? { club_redeem_points: clubPts } : {}),
      ...(warehouse ? { warehouse_id: warehouse } : {}),
      ...(wholeOff ? { discount_minor: intStr(String(wholeOff)) } : {}),
      ...(owed
        ? {
            doc_unit: docUnit,
            owed_in_doc: true,
            rate: rateOf(docUnit) || undefined,
            ...(docFx.rate ? { rate_source: docFx.source || "manual" } : {}),
            ...(docFx.rate && docFx.at ? { rate_at: docFx.at } : {}),
          }
        : {}),
      ...(old ? { replaces: old.id } : {}),
      ...(payments.length ? { payments } : {}),
      lines: rows.map(({ l, price, discount }) => {
        const own = oneTax ? taxText || "0" : l.tax;
        return {
          item_id: l.item,
          ...(l.item ? {} : { description: l.words.trim() }),
          qty: decStr(parseUserDecimal(l.qty) ?? "0"),
          unit_price_minor: intStr(String(price ?? 0n)),
          discount_minor: intStr(String(discount ?? 0n)),
          ...(l.pack ? { pack: true } : {}),
          ...(l.warehouse ? { warehouse_id: l.warehouse } : {}),
          ...(own ? { tax_rate: decStr(parseUserDecimal(own) ?? "0") } : {}),
          ...(sale && l.seller ? { seller_id: l.seller } : {}),
        };
      }),
    };
    save.mutate(draft, {
      onSuccess: (done) => {
        if (post && named && !old) writeLast(`shop.settle.${kind}`, mode);
        toast.add({
          title: t(
            post ? "core.invoice.posted_toast" : sale && !old ? "core.shop.quote_saved" : "core.invoice.saved_toast",
            { number: done.number },
          ),
          type: "success",
        });
        closeDraft();
        if (photo) void attachPhoto(photo, done.id);
        if (print || (post && printAfter)) navigate({ to: "/print/$id", params: { id: done.id } });
        else if (!old && getAfterSave() === "clear")
          void navigate({ to: base[kind] }).then(() => navigate({ to: `${base[kind]}/new` }));
        else navigate({ to: `${base[kind]}/${done.id}` });
      },
      onError: (e) => {
        if (isOverLimit(e)) setOverLimit({ message: errorText(e), confirm: () => submit(post, print, true) });
        else toast.add({ title: errorText(e), type: "error" });
      },
    });
  };

  const leave = () => {
    closeDraft();
    navigate({ to: old ? `${base[kind]}/${old.id}` : base[kind] });
  };
  const cancel = () => (lines.length > 0 || notes ? setDiscard(true) : leave());

  const onWindowKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (matchKey(event, "save") || matchKey(event, "print")) event.preventDefault();
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    const run = (action: () => void) => {
      event.preventDefault();
      action();
    };
    if (matchKey(event, "save")) submit(old?.status === "posted");
    else if (matchKey(event, "post")) run(() => submit(true));
    else if (matchKey(event, "print") || matchKey(event, "complete")) run(() => submit(true, true));
    else if (matchKey(event, "find") || matchKey(event, "newLine")) run(() => focus("goods"));
    else if (matchKey(event, "party")) run(() => focus("party"));
    else if (matchKey(event, "settle"))
      run(() => document.querySelector<HTMLInputElement>('[data-testid="tender-0-amount"]')?.focus());
    else if (matchKey(event, "removeLine"))
      run(() => {
        const end = lines.at(-1);
        if (end) removeLine(end.key);
      });
    else if (matchKey(event, "close") && event.target instanceof HTMLInputElement) run(cancel);
  };
  const keyHandler = useRef(onWindowKey);
  useEffect(() => {
    keyHandler.current = onWindowKey;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const tpl = useFormTemplates<InvoiceTemplate>("invoice");
  const tplLabels = useTemplateLabels();
  useAltT("invoice-templates");
  const hint = (keys: string) => <Kbd className="max-lg:hidden">{keys}</Kbd>;
  const decimalMark = toUserDecimal("1.5").includes(",") ? "," : ".";
  const partyError = serverErrors.party_id ?? null;
  const partyLabel = t(sale ? "core.invoice.customer" : "core.invoice.supplier");
  const headline = old
    ? t("core.shop.edit_title", { number: old.number })
    : t(sale ? "core.invoice.new_sale" : "core.invoice.new_purchase");
  const sumRow = (label: string, minor: bigint, minus = false) => (
    <div className="flex items-baseline justify-between gap-3 text-small">
      <span className="text-muted-foreground">{label}</span>
      <Amount value={`${minus ? "−" : ""}${money.amount(doc(minor))}`} />
    </div>
  );

  return (
    <Screen
      title={headline}
      description={old ? t("core.shop.edit_note") : undefined}
      leading={old ? null : <StatusChip tone="draft">{t("core.status.draft")}</StatusChip>}
      actions={
        old ? null : (
          <TemplateMenu<InvoiceTemplate>
            labels={tplLabels}
            templates={tpl.templates.filter((x) => x.payload.doc === kind)}
            today={isoDate(date)}
            canSave={lines.some((l) => l.item)}
            onApply={(x) => {
              tpl.touch(x.id, isoDate(date));
              setPartyId(x.payload.party);
              setNotes(x.payload.notes);
              setLines(
                x.payload.lines.map((l, i) =>
                  shopLine(i + 1, { item: l.item_id, qty: l.qty, price: l.price || null, discount: l.discount }),
                ),
              );
              toast.add({ title: t("core.template.applied"), type: "info" });
            }}
            onSave={(name, every) =>
              tpl.save(
                name,
                {
                  doc: kind,
                  party: party ? partyId : "",
                  notes,
                  lines: lines
                    .filter((l) => l.item && !l.pack)
                    .map((l) => ({ item_id: l.item, qty: l.qty, price: l.price ?? "", discount: l.discount })),
                },
                every,
                isoDate(date),
              )
            }
            onRemove={tpl.remove}
            testId="invoice-templates"
          />
        )
      }
      testId="shop-invoice"
    >
      <QueryState
        pending={items.isPending || accounts.isPending}
        error={items.error || accounts.error ? errorText(items.error ?? accounts.error) : null}
        onRetry={() => {
          items.refetch();
          accounts.refetch();
        }}
        rows={8}
      >
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Panel>
              <div className="flex flex-col gap-3">
                <div
                  className="flex flex-wrap items-start gap-2"
                  onKeyDownCapture={(e) => {
                    // a code no product carries as it stands: a weighed label, or goods not entered yet
                    const code = query.current;
                    if (e.key !== "Enter" || !/^[\d۰-۹٠-٩]{7,}$/.test(code) || isCode(code)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    query.current = "";
                    setSearchNo(searchNo + 1);
                    codesRef.current?.(parseUserDecimal(code) ?? code);
                  }}
                >
                  <Lookup
                    key={searchNo}
                    id={fieldId("goods")}
                    label={t("core.shop.find_goods")}
                    placeholder={t("core.shop.find_goods_hint")}
                    empty={t("core.invoice.no_match")}
                    className="h-11 min-w-0 flex-1 basis-64 text-body"
                    options={options}
                    columns={[
                      { label: t("core.invoice.name") },
                      { label: t("core.invoice.stock"), end: true },
                      { label: t("core.invoice.unit_price"), end: true },
                    ]}
                    value=""
                    autoFocus
                    onQueryChange={(q) => (query.current = q.trim())}
                    onSelect={(id) => put(id, "1", null, isCode(query.current))}
                    action={{ label: t("core.shop.new_goods"), onRun: (q) => setNewItem({ name: q }) }}
                    testId="goods-search"
                  />
                  <Button type="button" variant="outline" className="h-11" onClick={addWords} data-testid="line-words">
                    <PenLine aria-hidden />
                    {t("core.shop.words_line")}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <ScanBox
                    codesRef={codesRef}
                    items={scannable}
                    onFound={(f: ScanFound) =>
                      put(
                        f.item.id,
                        f.qty ?? "1",
                        f.priceMinor
                          ? toUserDecimal(typedAmount(inDoc(BigInt(f.priceMinor), home) ?? 0n, docUnit))
                          : null,
                        true,
                      )
                    }
                    onCreate={(barcode) => setNewItem({ name: "", barcode })}
                  />
                  <VoiceLauncher
                    kinds={["line"]}
                    items={active}
                    testId="invoice-voice"
                    onApply={(v) => {
                      if (v.kind !== "line") return;
                      const minor = v.priceMinor ? inDoc(BigInt(v.priceMinor), v.unit || home) : null;
                      put(
                        v.itemId,
                        v.qty || "1",
                        minor === null ? null : toUserDecimal(typedAmount(minor, docUnit)),
                        true,
                      );
                    }}
                  />
                </div>
              </div>
              {lines.length === 0 ? (
                <p
                  className="rounded-lg border border-dashed p-6 text-center text-small text-muted-foreground"
                  data-testid="goods-empty"
                >
                  {t(sale ? "core.shop.empty_sale" : "core.shop.empty_purchase")}
                </p>
              ) : (
                <ul className="divide-y" data-testid="goods-lines">
                  {rows.map((r, n) => (
                    <ShopLineRow
                      key={r.l.key}
                      line={r.l}
                      item={itemMap.get(r.l.item)}
                      index={n}
                      priceText={priceText(r.l)}
                      total={money.amount(doc(r.sum.net))}
                      unit={fmt.currency(docUnit)}
                      warnings={warningsOf(r.l, r.price)}
                      last={lastPrice(r.l)}
                      errors={errorsOf(n)}
                      warehouses={warehouses}
                      warehouse={place}
                      sellers={sellers}
                      sellerRequired={sale && !!settings?.company.seller_required}
                      taxOn={taxOn && !oneTax}
                      fieldId={fieldId}
                      onChange={(p) => setLine(r.l.key, p)}
                      onRemove={() => removeLine(r.l.key)}
                      onDone={() => focus("goods")}
                    />
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4">
            <Panel>
              <div className="flex flex-col gap-1">
                <span className="text-small font-medium">
                  {partyLabel} <span className="font-normal text-muted-foreground">{t("core.shop.optional")}</span>
                </span>
                <PartyField
                  id={fieldId("party")}
                  label={partyLabel}
                  placeholder={t("core.shop.unnamed")}
                  filter={{ kind: sale ? "customer" : "supplier" }}
                  value={party ? partyId : ""}
                  onSelect={setPartyId}
                  onNext={() => focus("goods")}
                  invalid={!!partyError}
                  testId="invoice-party"
                />
                {partyError ? (
                  <p role="alert" className="text-caption text-destructive">
                    {partyError}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <QuickParty onCreated={setPartyId} />
                  {party ? (
                    <span
                      className="flex items-baseline gap-1 text-caption text-muted-foreground"
                      data-testid="party-owes"
                    >
                      {t(
                        party.balance.minor.startsWith("-")
                          ? "core.shop.we_owe"
                          : party.balance.minor === "0"
                            ? "core.shop.even"
                            : "core.shop.owes_us",
                      )}
                      {party.balance.minor === "0" ? null : (
                        <bdi dir="ltr">
                          {money.full({ ...party.balance, minor: intStr(party.balance.minor.replace("-", "")) })}
                        </bdi>
                      )}
                    </span>
                  ) : null}
                  {partyId ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setPartyId("")}>
                      {t("core.shop.no_name")}
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-col gap-3">
                <TextField
                  label={t("core.invoice.date")}
                  type="date"
                  warnDate
                  value={date}
                  onChange={setDate}
                  required
                />
                <TextField
                  label={t("core.shop.pay_until")}
                  type="date"
                  value={dueText}
                  onChange={setDue}
                  error={serverErrors.due_date ?? null}
                  testId="invoice-due"
                />
                {warehouses.length > 1 ? (
                  <SelectField
                    label={t(sale ? "core.shop.from_warehouse" : "core.shop.to_warehouse")}
                    value={place}
                    onChange={setWarehouse}
                    options={warehouses.map((w) => ({ value: w.id, label: warehouseName(w, t) }))}
                    testId="invoice-warehouse"
                  />
                ) : null}
              </div>
            </Panel>

            <Panel testId="invoice-summary">
              {sumRow(t("core.shop.goods_total"), sums.subtotal)}
              {rows.some((r) => r.sum.discount > 0n)
                ? sumRow(
                    t("core.shop.lines_discount"),
                    rows.reduce((a, r) => a + r.sum.discount, 0n),
                    true,
                  )
                : null}
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  label={t("core.shop.whole_discount")}
                  value={whole}
                  onChange={setWhole}
                  history={false}
                  example={t("core.example.discount")}
                  error={wholeBad ? t("core.shop.discount_bad") : (serverErrors.discount_minor ?? null)}
                  testId="invoice-discount"
                />
                {oneTax ? (
                  <TextField
                    label={t("core.shop.tax_percent")}
                    value={taxText}
                    onChange={setTax}
                    inputMode="decimal"
                    dir="ltr"
                    history={false}
                    example={t("core.example.tax_rate")}
                    testId="invoice-tax"
                  />
                ) : null}
              </div>
              {wholeOff && whole.trim().match(/[%٪]$/) ? sumRow(t("core.shop.whole_discount"), wholeOff, true) : null}
              {sums.tax > 0n ? sumRow(t("core.invoice.tax"), sums.tax) : null}
              {sale ? null : (
                <ShopExtra
                  value={extra}
                  onValue={setExtra}
                  from={extraFrom}
                  onFrom={setExtraFrom}
                  docUnit={docUnit}
                  accounts={accounts.data ?? []}
                  error={
                    serverErrors.extra_minor ??
                    serverErrors.extra_account_id ??
                    (extraMinor < 0n ? t("core.validation.number") : null)
                  }
                />
              )}
              {onBill > 0n ? sumRow(t("core.shop.extra_amount"), onBill) : null}
              {clubKept > 0n ? sumRow(t("core.shop.club_kept"), clubKept, true) : null}
              {clubOn ? (
                <label className="flex items-center justify-between gap-2 text-small" data-testid="club-chip">
                  {t("core.shop.club_use", { n: fmt.number(clubStatus.balance) })}
                  <NumberInput
                    className="w-24"
                    inputMode="numeric"
                    dir="ltr"
                    value={clubPts}
                    decimalMark={decimalMark}
                    onValueChange={(v) => setClubPts(v.replace(/\D/g, ""))}
                    data-testid="club-redeem-input"
                  />
                </label>
              ) : null}
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-3">
                <span className="font-semibold">{t("core.shop.to_pay")}</span>
                <Amount value={money.amount(doc(total))} unit={fmt.currency(docUnit)} className="text-h2 font-bold" />
              </div>
              {owed && rateOf(docUnit) ? (
                <p className="text-end text-caption text-muted-foreground">
                  ≈ {money.full(iqdOf(String(convertMinor(total, docUnit, home, home, rateOf) ?? 0n)))}
                </p>
              ) : null}
              {paidBefore > 0n ? sumRow(t("core.invoice.paid"), paidBefore, true) : null}
              {currencies.length > 1 ? (
                <div className="flex items-center justify-between gap-3 text-small text-muted-foreground">
                  <span aria-hidden>{t("core.shop.currency")}</span>
                  <CurrencyChip
                    units={currencies}
                    value={docUnit}
                    label={t("core.shop.currency")}
                    onChange={(u) => {
                      setDocUnit(u);
                      setDocFx(NO_FX);
                      setTenders([shopTender(1, null)]);
                    }}
                  />
                </div>
              ) : null}
              {owed ? (
                <FxRateBlock unit={docUnit} date={isoDate(date)} amount="1" value={docFx} onChange={setDocFx} />
              ) : null}
            </Panel>

            {toPay > 0n ? (
              <Panel title={t(sale ? "core.shop.settle_sale" : "core.shop.settle_purchase")}>
                <ShopSettle
                  sale={sale}
                  named={named}
                  mode={payMode}
                  onMode={(m) => {
                    setMode(m);
                    if (m === "full") setTenders([{ ...(tenders[0] ?? shopTender(1, null)), amount: null }]);
                    else if (m === "part" && tenders.at(-1)?.amount === null)
                      setTenders(tenders.map((r) => (r.amount === null ? { ...r, amount: "" } : r)));
                  }}
                  rows={tenders}
                  onRows={setTenders}
                  sums={paying}
                  accounts={accounts.data ?? []}
                  open={open}
                  docUnit={docUnit}
                  date={date}
                  tried={tried}
                  errors={serverErrors}
                />
                {overPaid ? (
                  <p role="alert" className="text-caption text-destructive">
                    {t("core.shop.too_much")}
                  </p>
                ) : null}
              </Panel>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              className="self-start"
              aria-expanded={more}
              onClick={() => setMore(!more)}
              data-testid="invoice-more"
            >
              {t(more ? "core.shop.less_fields" : "core.shop.more_fields")}
            </Button>
            {more ? (
              <Panel>
                <TextField
                  label={t("core.invoice.notes")}
                  value={notes}
                  onChange={setNotes}
                  example={t("core.example.note")}
                  testId="invoice-notes"
                />
                <TextField
                  label={t("core.invoice.doc_number")}
                  value={docNo}
                  onChange={setDocNo}
                  dir="ltr"
                  history={false}
                  example={old?.number ?? t("core.invoice.doc_number_auto")}
                  error={serverErrors.number ?? null}
                  testId="invoice-number"
                />
                <label className="flex items-center gap-2 text-small">
                  <input
                    type="checkbox"
                    checked={pending}
                    onChange={(e) => setPending(e.target.checked)}
                    data-testid="invoice-delivery-pending"
                  />
                  {t(sale ? "core.invoice.not_delivered" : "core.invoice.not_received")}
                </label>
                {old?.status === "posted" ? null : (
                  <Button
                    type="button"
                    variant="outline"
                    className="md:hidden"
                    disabled={save.isPending}
                    onClick={() => submit(false)}
                  >
                    {t(sale ? "core.shop.save_quote" : "core.shop.keep_draft")}
                  </Button>
                )}
              </Panel>
            ) : null}
          </div>
        </div>

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 border-t bg-background/95 py-3">
          <Button variant="ghost" onClick={cancel} className="max-md:hidden">
            {t("core.common.cancel")}
            {hint(KEYS.close.label)}
          </Button>
          <span className="me-auto flex items-baseline gap-2 lg:hidden">
            <span className="text-caption text-muted-foreground">{t("core.shop.to_pay")}</span>
            <Amount value={money.amount(doc(total))} unit={fmt.currency(docUnit)} className="font-bold" />
          </span>
          <span className="me-auto max-lg:hidden" />
          {old?.status === "posted" ? null : (
            <Button
              variant="outline"
              onClick={() => submit(false)}
              disabled={save.isPending}
              className="max-md:hidden"
              data-testid="invoice-save-draft"
            >
              {t(sale ? "core.shop.save_quote" : "core.shop.keep_draft")}
              {hint(KEYS.save.label)}
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => submit(true, true)}
            disabled={save.isPending}
            className="max-md:hidden"
            data-testid="invoice-post-print"
          >
            {t("core.invoice.post_and_print")}
            {hint(KEYS.complete.label)}
          </Button>
          <Button
            onClick={() => submit(true)}
            disabled={save.isPending}
            className="min-w-32"
            data-testid="invoice-post"
          >
            {t(old ? "core.shop.save_edit" : sale ? "core.shop.save_sale" : "core.shop.save_purchase")}
            {hint(KEYS.post.label)}
          </Button>
        </div>
      </QueryState>

      {newItem ? (
        <ItemPanel
          initialName={newItem.name}
          initialBarcode={newItem.barcode}
          onClose={() => setNewItem(null)}
          onCreated={(item) => put(item.id)}
        />
      ) : null}
      {discard ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : setDiscard(false))}
          title={t("core.invoice.discard_title")}
          description={t("core.invoice.discard_text")}
          submitLabel={t("core.invoice.discard")}
          onSubmit={leave}
          testId="discard-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
      {overLimit ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : setOverLimit(null))}
          title={t("core.credit.over_title")}
          description={overLimit.message}
          submitLabel={t("core.credit.post_anyway")}
          pending={save.isPending}
          onSubmit={() => {
            setOverLimit(null);
            overLimit.confirm();
          }}
          testId="over-limit-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
    </Screen>
  );
}
