import { ItemPanel } from "./item-panel";
import { PartyField } from "../party-field";
import { ScanBox, type ScanFound } from "./scan-box";
import {
  decCmp,
  decMul,
  decStr,
  decSub,
  decSum,
  vatOf,
  intStr,
  type Invoice,
  isoDate,
  type Item,
  parseUserDecimal,
  toUserDecimal,
  isOverLimit,
} from "@sarbast/client-core";
import { baseUnit, dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Input,
  Kbd,
  KEYS,
  Lookup,
  type LookupOption,
  matchKey,
  QueryState,
  SearchSelect,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  TemplateMenu,
  useFormTemplates,
  useToast,
  getAfterSave,
  useDevicePref,
  NumberInput,
  useSheetPrefs,
  gramsToQty,
  ReadWeightButton,
} from "@sarbast/ui-kit";
import { useDraftClose, useDraftState } from "@sarbast/sdk";
import { useNavigate } from "@tanstack/react-router";
import { Columns3, Plus, Trash2 } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { discountsToTarget, taxBasisPoints } from "../discount-target";
import {
  addDaysIso,
  docStatusTone,
  iqdOf,
  todayIso,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useFieldErrors,
  useMoney,
  workingDate,
} from "../lib";
import { CurrencyChip, FxRateBlock, NO_FX, type FxState, useDocCurrencies } from "../fx";
import { FormDialog, Facts, Panel, Screen, TextField, toMinor, DateBox } from "../ui";
import { PrintSheet } from "./print";
import { PREF } from "./settings-prefs";
import { QuickParty } from "./quick-party";
import { useAltT, useTemplateLabels } from "./template-hotkey";
import { invoiceLineFill } from "../voice/line";
import { VoiceLauncher } from "../voice/voice-entry";

type Kind = "sale" | "purchase";
const base = { sale: "/sales", purchase: "/purchases" } as const;

interface DraftLine {
  key: number;
  item_id: string;
  qty: string;
  price: string;
  discount: string;
  /** Settlement date of this line; empty follows the due date. */
  settle?: string;
  /** Seller of this line (sales). */
  seller?: string;
}

type Column = "unit" | "stock" | "discount";
const OPTIONAL_COLUMNS: readonly Column[] = ["unit", "stock", "discount"];
const COLUMN_LABELS = {
  unit: "core.invoice.unit",
  stock: "core.invoice.stock",
  discount: "core.invoice.discount",
} as const;
const COLUMNS_KEY = "sarbast.invoice.columns";
// Off unless asked for: most shops settle a whole invoice on one date.
const SETTLE_KEY = "sarbast.invoice.settle_dates";
const SELLER_KEY = "sarbast.invoice.sellers";

type After = "settle" | "print" | undefined;

const emptyLine = (key: number): DraftLine => ({ key, item_id: "", qty: "1", price: "", discount: "" });
const nextKey = (lines: readonly DraftLine[]) => Math.max(0, ...lines.map((l) => l.key)) + 1;
const qtyOf = (l: DraftLine) => parseUserDecimal(l.qty);
/** The invoice total (base minor, decimal text) expressed in a document currency, from the base value of 1 unit; integer maths, two decimals. */
function inUnit(totalMinor: string, oneUnitBaseMinor: bigint): string {
  const cents = (BigInt(totalMinor.split(".")[0] || "0") * 100n + oneUnitBaseMinor / 2n) / oneUnitBaseMinor;
  const s = cents.toString().padStart(3, "0");
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}
const priceOf = (l: DraftLine) => toMinor(l.price, baseUnit());
const discountOf = (l: DraftLine) => toMinor(l.discount || "0", baseUnit());

function grossOf(l: DraftLine): string {
  const qty = qtyOf(l);
  const price = priceOf(l);
  return qty === null || price === null ? "0" : decMul(qty, price, 0);
}
const lineTotal = (l: DraftLine) => decSub(grossOf(l), discountOf(l) ?? "0");

function loadFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function loadHidden(): readonly Column[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? "[]");
    return Array.isArray(saved) ? OPTIONAL_COLUMNS.filter((c) => saved.includes(c)) : [];
  } catch {
    return [];
  }
}

/** New sale or purchase: a keyboard grid with live totals; save, post, settle or print. */
export function InvoiceForm({ kind }: { kind: Kind }) {
  const decimalMark = toUserDecimal("1.5").includes(",") ? "," : ".";
  const t = useT();
  const sheet = useSheetPrefs();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const locale = useLocale();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const items = useCoreQuery("core.item.list", {});
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const sellers = useCoreQuery("core.party.list", { kind: "employee" }, kind === "sale").data ?? [];
  const invoices = useCoreQuery("core.invoice.list", { kind });
  const save = useCoreMutation("core.invoice.save");
  const settings = useCoreQuery("core.settings.get", {}).data;
  const moneyAccounts = useCoreQuery("core.money.accounts", {});
  const docCurrencies = useDocCurrencies(moneyAccounts.data ?? []);
  const [docUnit, setDocUnit] = useState(baseUnit());
  const [docFx, setDocFx] = useState<FxState>(NO_FX);
  const [oneBase, setOneBase] = useState<bigint | null>(null);
  const foreignDoc = docUnit !== baseUnit();
  const clubRule = useCoreQuery("core.club.rules", {}, kind === "sale").data;
  const clubOn = kind === "sale" && !!clubRule?.enabled;
  const [afterAutoPrint] = useDevicePref<boolean>(PREF.afterAutoPrint, false);
  const autoPrint = afterAutoPrint || ((settings?.print.auto_print && settings.print.auto_print_invoices) ?? false);
  const [confirmSave] = useDevicePref<boolean>(PREF.confirmSave, false);
  const [savedNote] = useDevicePref<boolean>(PREF.savedNote, true);
  const [warnDup] = useDevicePref<boolean>(PREF.warnDupInvoice, true);
  const taxRate = settings?.profile.tax_rate_pct ?? "0";
  const serverErrors = useFieldErrors(save.error);
  const notesId = useId();

  const closeDraft = useDraftClose();
  const [partyId, setPartyId] = useDraftState("party", "");
  const [date, setDate] = useDraftState<string>("date", () => workingDate());
  const [due, setDue] = useDraftState<string>("due", () => addDaysIso(workingDate(), 30));
  const [notes, setNotes] = useDraftState("notes", "");
  const [docNo, setDocNo] = useDraftState("docno", "");
  const docNoId = useId();
  const [taxExempt, setTaxExempt] = useDraftState("tax_exempt", false);
  const [pending, setPending] = useDraftState("delivery_pending", false);
  const [lines, setLines] = useDraftState<DraftLine[]>("lines", [emptyLine(1)]);
  type InvoiceTemplate = {
    doc: Kind;
    party: string;
    notes: string;
    lines: Pick<DraftLine, "item_id" | "qty" | "price" | "discount">[];
  };
  const tpl = useFormTemplates<InvoiceTemplate>("invoice");
  const tplLabels = useTemplateLabels();
  useAltT("invoice-templates");
  const [target, setTarget] = useState("");
  const [targetBad, setTargetBad] = useState(false);

  const [tried, setTried] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const [hidden, setHidden] = useState<readonly Column[]>(loadHidden);
  const [settleOn, setSettleOn] = useState(() => loadFlag(SETTLE_KEY));
  const [sellerOn, setSellerOn] = useState(() => loadFlag(SELLER_KEY));
  const [review, setReview] = useState(false);
  const [overLimit, setOverLimit] = useState<{ message: string; confirm: () => void } | null>(null);
  const [saveAsk, setSaveAsk] = useState<(() => void) | null>(null);
  const [discard, setDiscard] = useState(false);
  const [preview, setPreview] = useState(false);
  const [newItem, setNewItem] = useState<{ key: number; name: string; barcode?: string } | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const wanted = useRef<string | null>(null);
  const removed = useRef<{ before: DraftLine[]; after: DraftLine[] } | null>(null);

  // Fields are found by id, so rows need no ref bookkeeping.
  const formId = useId();
  const fieldId = (id: string) => `${formId}-${id}`;
  // A new row has no inputs yet, so its focus waits for the next render.
  useEffect(() => {
    const node = wanted.current ? document.getElementById(`${formId}-${wanted.current}`) : null;
    if (node) {
      wanted.current = null;
      node.focus();
    }
  });
  const focus = (id: string) => {
    const node = document.getElementById(fieldId(id));
    if (node) node.focus();
    else wanted.current = id;
  };

  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  const partyList = useMemo(
    () =>
      (parties.data ?? []).filter((p) => p.kind === (kind === "sale" ? "customer" : "supplier") || p.kind === "both"),
    [parties.data, kind],
  );
  const party = partyList.find((p) => p.id === partyId);
  const clubStatus = useCoreQuery("core.club.status", { id: partyId }, clubOn && !!partyId).data;
  const [clubPts, setClubPts] = useState("");
  const lastSummary = (invoices.data ?? [])
    .filter((i) => i.party_id === partyId && i.status === "posted")
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))[0];
  const last = useCoreQuery("core.invoice.get", { id: lastSummary?.id ?? "" }, !!lastSummary);

  const gross = decSum(lines.map(grossOf));
  const discountSum = decSum(lines.map((l) => discountOf(l) ?? "0"));
  const hasVat = Number(taxRate) > 0;
  const tax = hasVat && !taxExempt ? decSum(lines.map((l) => vatOf(lineTotal(l), taxRate))) : "0";
  const total = decSum([decSub(gross, discountSum), tax]);

  /** Replaces the line discounts so the invoice comes to the typed total. */
  const applyTarget = () => {
    const wantedTotal = toMinor(target, baseUnit());
    const priced = lines.filter((l) => grossOf(l) !== "0");
    const bp = hasVat && !taxExempt ? taxBasisPoints(taxRate) : 0n;
    const off =
      wantedTotal === null
        ? null
        : discountsToTarget(
            priced.map((l) => BigInt(grossOf(l))),
            BigInt(wantedTotal),
            bp,
          );
    setTargetBad(off === null);
    if (!off) return;
    const of = new Map(priced.map((l, i) => [l.key, off[i] ?? 0n]));
    setLines(lines.map((l) => (of.has(l.key) ? { ...l, discount: String(of.get(l.key) || "") } : l)));
    setTarget("");
  };

  // Untouched rows are not part of the invoice; an invoice with none validates the first row.
  const touched = lines.filter((l) => l.item_id || l.price || l.discount);
  const used = touched.length > 0 ? touched : lines.slice(0, 1);

  const lineErrors = (l: DraftLine) => {
    const n = used.indexOf(l);
    if (n < 0) return { item: null, qty: null, price: null, discount: null };
    const qty = qtyOf(l);
    return {
      item:
        (tried && !l.item_id ? t("core.error.invoice.line.item_required") : null) ??
        serverErrors[`lines.${n}.item_id`] ??
        null,
      qty:
        (tried && (qty === null || decCmp(qty, "0") <= 0) ? t("core.error.invoice.line.qty_positive") : null) ??
        serverErrors[`lines.${n}.qty`] ??
        null,
      price: tried && priceOf(l) === null ? t("core.validation.number") : null,
      discount: tried && discountOf(l) === null ? t("core.validation.number") : null,
    };
  };
  const sellerRequired = kind === "sale" && !!settings?.company.seller_required;
  const sellerError = (l: DraftLine): string | null => {
    const n = used.indexOf(l);
    if (n < 0) return null;
    return (
      (tried && sellerRequired && !l.seller ? t("core.error.invoice.line.seller_required") : null) ??
      serverErrors[`lines.${n}.seller_id`] ??
      null
    );
  };
  const partyError = (tried && !partyId ? t("core.error.party.required") : null) ?? serverErrors.party_id ?? null;
  const valid =
    !!partyId &&
    used.length > 0 &&
    used.every((l) => {
      const qty = qtyOf(l);
      return (
        !!l.item_id &&
        qty !== null &&
        decCmp(qty, "0") > 0 &&
        priceOf(l) !== null &&
        discountOf(l) !== null &&
        (!sellerRequired || !!l.seller)
      );
    });

  const warningsOf = (l: DraftLine): string[] => {
    const item = itemMap.get(l.item_id);
    if (!item) return [];
    const out: string[] = [];
    if (kind === "sale") {
      const sum = decSum(lines.filter((x) => x.item_id === l.item_id).map((x) => qtyOf(x) ?? "0"));
      if (decCmp(sum, item.on_hand) > 0) out.push(t("core.invoice.warn_stock", { stock: fmt.number(item.on_hand) }));
      const price = priceOf(l);
      if (price !== null && decCmp(price, item.cost.minor) < 0)
        out.push(t("core.invoice.warn_cost", { cost: money.amount(item.cost) }));
    }
    return out;
  };
  const warnings = used.flatMap((l) => warningsOf(l));

  const setLine = (key: number, patch: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickItem = (key: number, id: string) => {
    const item = itemMap.get(id);
    const price = item ? (kind === "sale" ? item.price : item.cost) : null;
    setLine(key, { item_id: id, price: price ? price.minor : "" });
  };

  const addLine = () => {
    const key = nextKey(lines);
    // the seller usually stays the same from line to line
    setLines([...lines, { ...emptyLine(key), seller: lines.at(-1)?.seller ?? "" }]);
    focus(`${key}:item`);
  };
  /** A scanned code found its item: fills the empty line, or adds to the line that already holds the item. */
  const applyScan = (found: ScanFound) => {
    const { item } = found;
    const add = found.qty ?? "1";
    const same = found.priceMinor ? undefined : lines.find((l) => l.item_id === item.id);
    if (same) {
      const sum = decSum([parseUserDecimal(same.qty) ?? "0", add]);
      setLine(same.key, { qty: toUserDecimal(sum) });
      return;
    }
    const price = found.priceMinor ?? (kind === "sale" ? item.price : item.cost).minor;
    const filled = { item_id: item.id, qty: toUserDecimal(add), price };
    const blank = lines.find((l) => !l.item_id);
    if (blank) setLine(blank.key, filled);
    else setLines([...lines, { ...emptyLine(nextKey(lines)), ...filled, seller: lines.at(-1)?.seller ?? "" }]);
  };
  /** A reviewed voice line: fills the empty line, or adds one; the price falls back to the item's own. */
  const applyVoiceLine = (v: { itemId: string; qty: string; priceMinor: string }) => {
    const item = itemMap.get(v.itemId);
    if (!item) return;
    const fill = invoiceLineFill(v, (kind === "sale" ? item.price : item.cost).minor);
    const filled = { item_id: item.id, qty: toUserDecimal(fill.qty), price: fill.price };
    const blank = lines.find((l) => !l.item_id);
    if (blank) setLine(blank.key, filled);
    else setLines([...lines, { ...emptyLine(nextKey(lines)), ...filled, seller: lines.at(-1)?.seller ?? "" }]);
  };
  const createScanned = (barcode: string) => {
    let blank = lines.find((l) => !l.item_id);
    if (!blank) {
      blank = { ...emptyLine(nextKey(lines)), seller: lines.at(-1)?.seller ?? "" };
      setLines([...lines, blank]);
    }
    setNewItem({ key: blank.key, name: "", barcode });
  };
  const nextLine = (index: number) => {
    const below = lines[index + 1];
    if (below) focus(`${below.key}:item`);
    else if (lines[index]?.item_id) addLine();
  };
  const currentIndex = () => {
    const index = lines.findIndex((l) => l.key === focusKey);
    return index < 0 ? lines.length - 1 : index;
  };
  const copyLine = () => {
    const index = currentIndex();
    const current = lines[index];
    if (!current) return;
    const above = lines[index - 1];
    if (above) {
      setLines(lines.map((l) => (l.key === current.key ? { ...above, key: current.key } : l)));
      return;
    }
    const key = nextKey(lines);
    setLines([current, { ...current, key }, ...lines.slice(1)]);
    focus(`${key}:qty`);
  };
  const removeLine = (key: number) => {
    const index = lines.findIndex((l) => l.key === key);
    const rest = lines.filter((l) => l.key !== key);
    const after = rest.length > 0 ? rest : [emptyLine(nextKey(lines))];
    removed.current = { before: lines, after };
    setLines(after);
    const neighbour = after[Math.min(index, after.length - 1)];
    if (neighbour) focus(`${neighbour.key}:item`);
  };

  const submit = (post: boolean, after?: After, overLimitOk = false, confirmed = false) => {
    setTried(true);
    if (!valid) {
      toast.add({ title: t("core.validation.fix_errors"), type: "error" });
      return;
    }
    if (save.isPending) return;
    if (confirmSave && !confirmed && !overLimitOk) {
      setSaveAsk(() => () => submit(post, after, false, true));
      return;
    }
    const typed = docNo.trim();
    if (warnDup && !confirmed && typed && (invoices.data ?? []).some((i) => i.number === typed)) {
      setSaveAsk(() => () => submit(post, after, overLimitOk, true));
      return;
    }
    save.mutate(
      {
        kind,
        party_id: partyId,
        date: isoDate(date),
        due_date: isoDate(due || date),
        notes,
        number: docNo.trim() || undefined,
        post,
        club_redeem_points: clubOn && post && clubPts.trim() && clubPts.trim() !== "0" ? clubPts.trim() : undefined,
        delivery_pending: pending || undefined,
        over_limit_ok: overLimitOk || undefined,
        ...(foreignDoc
          ? {
              doc_unit: docUnit,
              ...(docFx.rate
                ? {
                    rate: docFx.rate,
                    rate_source: docFx.source || "manual",
                    ...(docFx.at ? { rate_at: docFx.at } : {}),
                  }
                : {}),
            }
          : {}),
        lines: used.map((l) => ({
          item_id: l.item_id,
          qty: decStr(qtyOf(l) ?? "0"),
          unit_price_minor: priceOf(l) ?? intStr("0"),
          discount_minor: discountOf(l) ?? intStr("0"),
          ...(l.settle ? { settle_date: isoDate(l.settle) } : {}),
          ...(kind === "sale" && l.seller ? { seller_id: l.seller } : {}),
        })),
      },
      {
        onSuccess: (done) => {
          if (savedNote)
            toast.add({
              title: t(post ? "core.invoice.posted_toast" : "core.invoice.saved_toast", { number: done.number }),
              type: "success",
            });
          if (post && after !== "settle" && Number(total) > 0)
            toast.add({ title: t("core.alert.unsettled", { number: done.number }), type: "warning" });
          if (post && party?.phone && after !== "settle")
            toast.add({
              title: t("core.sms.after_save"),
              type: "info",
              timeout: 10000,
              actionProps: {
                children: t("core.sms.button"),
                onClick: () => void navigate({ to: `/contacts/${partyId}`, search: { sms: "1" } }),
              },
            });
          closeDraft();
          if (after === "settle")
            navigate({
              to: "/money",
              search: { new: kind === "sale" ? "receipt" : "payment", party: partyId, invoice: done.id, amount: total },
            });
          else if (after === "print" || (post && autoPrint)) navigate({ to: "/print/$id", params: { id: done.id } });
          else if (getAfterSave() === "clear") {
            const list = base[kind];
            void navigate({ to: list }).then(() => navigate({ to: `${list}/new` }));
          } else navigate({ to: `${base[kind]}/${done.id}` });
        },
        onError: (e) => {
          if (isOverLimit(e)) setOverLimit({ message: errorText(e), confirm: () => submit(post, after, true) });
          else toast.add({ title: errorText(e), type: "error" });
        },
      },
    );
  };

  const askPost = () => {
    setTried(true);
    if (valid) setReview(true);
    else toast.add({ title: t("core.validation.fix_errors"), type: "error" });
  };
  const leave = () => {
    closeDraft();
    navigate({ to: base[kind] });
  };
  const cancel = () => {
    if (partyId || notes || lines.some((l) => l.item_id)) setDiscard(true);
    else leave();
  };

  const onWindowKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const inDialog = !!document.querySelector('[role="dialog"], [role="alertdialog"]');
    // never let the browser save the page; Ctrl+P prints natively from an open preview
    if (matchKey(event, "save")) event.preventDefault();
    if (inDialog) return;
    const run = (action: () => void) => {
      event.preventDefault();
      action();
    };
    if (matchKey(event, "save")) submit(false);
    else if (matchKey(event, "post")) run(askPost);
    else if (matchKey(event, "print")) run(() => setPreview(true));
    else if (matchKey(event, "settle")) run(() => submit(true, "settle"));
    else if (matchKey(event, "find")) run(() => focus(`${lines[currentIndex()]?.key}:item`));
    else if (matchKey(event, "party")) run(() => focus("party"));
    else if (matchKey(event, "newLine")) run(addLine);
    else if (matchKey(event, "copyLine")) run(copyLine);
    else if (matchKey(event, "removeLine"))
      run(() => {
        const current = lines[currentIndex()];
        if (current) removeLine(current.key);
      });
    else if (event.code === "KeyZ" && (event.ctrlKey || event.metaKey) && removed.current?.after === lines)
      run(() => {
        if (removed.current) setLines(removed.current.before);
        removed.current = null;
      });
    // outside a field the shell already takes Esc as "back"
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

  // Called from inside each handler: the actions read refs, which render must not.
  const onEnter = (event: ReactKeyboardEvent, action: () => void) => {
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    action();
  };
  // Spreadsheet-style input (Settings): Enter can go down a column, Ctrl+D copies the cell above.
  const onCell = (
    event: ReactKeyboardEvent,
    index: number,
    col: "qty" | "price" | "discount" | "settle",
    fallback: () => void,
  ) => {
    if (sheet.fillDown && event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "d") {
      event.preventDefault();
      const above = lines[index - 1];
      const here = lines[index];
      if (above && here) setLine(here.key, { [col]: above[col] ?? "" });
      return;
    }
    onEnter(event, () => {
      const below = lines[index + 1];
      if (sheet.enterDown && below) focus(`${below.key}:${col}`);
      else fallback();
    });
  };

  const itemOption = (i: Item): LookupOption => ({
    id: i.id,
    label: i.name,
    search: `${i.code} ${i.barcode}`,
    exact: [i.code, i.barcode],
    cells: [
      i.name,
      <bdi dir="ltr">{i.code}</bdi>,
      <bdi dir="ltr">{fmt.number(i.on_hand)}</bdi>,
      <bdi dir="ltr">{money.amount(kind === "sale" ? i.price : i.cost)}</bdi>,
    ],
  });
  const itemOptions = (items.data ?? []).filter((i) => i.active).map(itemOption);

  const shows = (c: Column) => !hidden.includes(c);
  const showUnit = shows("unit");
  const showStock = shows("stock");
  const showDiscount = shows("discount");
  const showSettle = settleOn || lines.some((l) => l.settle);
  const showSeller = kind === "sale" && (sellerRequired || sellerOn || lines.some((l) => !!l.seller));
  const toggleSeller = (on: boolean) => {
    setSellerOn(on);
    if (!on) setLines(lines.map((l) => ({ ...l, seller: "" })));
    try {
      localStorage.setItem(SELLER_KEY, on ? "1" : "0");
    } catch {
      // private window: the choice lasts until the screen closes
    }
  };
  const toggleSettle = (on: boolean) => {
    setSettleOn(on);
    if (!on) setLines(lines.map((l) => ({ ...l, settle: "" })));
    try {
      localStorage.setItem(SETTLE_KEY, on ? "1" : "0");
    } catch {
      // private window: the choice lasts until the screen closes
    }
  };
  const toggleColumn = (c: Column, on: boolean) => {
    const next = on ? hidden.filter((x) => x !== c) : [...hidden, c];
    setHidden(next);
    try {
      localStorage.setItem(COLUMNS_KEY, JSON.stringify(next));
    } catch {
      // private window: the choice lasts until the screen closes
    }
  };

  const focused = lines[currentIndex()];
  const focusedItem = focused ? itemMap.get(focused.item_id) : undefined;
  const lastPrice = last.data?.lines.find((l) => l.item_id === focusedItem?.id)?.unit_price;
  const num = (value: string) => <bdi dir="ltr">{value}</bdi>;

  // what the preview prints before anything is saved
  const draft: Invoice = {
    id: "draft",
    number: "—",
    kind,
    date: isoDate(date || todayIso()),
    due_date: isoDate(due || date || todayIso()),
    party_id: partyId,
    party_name: party?.name ?? "—",
    total: iqdOf(total),
    paid: iqdOf("0"),
    status: "draft",
    pay_status: "unpaid",
    payments: [],
    subtotal: iqdOf(gross),
    discount: iqdOf(discountSum),
    tax: iqdOf(tax),
    notes,
    lines: lines
      .filter((l) => l.item_id)
      .map((l) => {
        const item = itemMap.get(l.item_id);
        return {
          item_id: l.item_id,
          item_name: item?.name ?? "",
          unit: item?.unit ?? "piece",
          qty: decStr(qtyOf(l) ?? "0"),
          unit_price: iqdOf(priceOf(l) ?? "0"),
          discount: iqdOf(discountOf(l) ?? "0"),
          total: iqdOf(lineTotal(l)),
          ...(l.settle ? { settle_date: isoDate(l.settle) } : {}),
          seller_name: sellers.find((p) => p.id === l.seller)?.name ?? null,
        };
      }),
  };

  const hint = (keys: string) => <Kbd className="max-md:hidden">{keys}</Kbd>;

  return (
    <Screen
      title={t(kind === "sale" ? "core.invoice.new_sale" : "core.invoice.new_purchase")}
      leading={<StatusChip tone={docStatusTone.draft}>{t("core.status.draft")}</StatusChip>}
      actions={
        <TemplateMenu<InvoiceTemplate>
          labels={tplLabels}
          templates={tpl.templates.filter((x) => x.payload.doc === kind)}
          today={isoDate(date)}
          canSave={lines.some((l) => l.item_id)}
          onApply={(x) => {
            tpl.touch(x.id, isoDate(date));
            setPartyId(x.payload.party);
            setNotes(x.payload.notes);
            setLines(x.payload.lines.map((l, i) => ({ ...emptyLine(i + 1), ...l })));
            toast.add({ title: t("core.template.applied"), type: "info" });
          }}
          onSave={(name, every) =>
            tpl.save(
              name,
              {
                doc: kind,
                party: partyId,
                notes,
                lines: lines
                  .filter((l) => l.item_id)
                  .map((l) => ({ item_id: l.item_id, qty: l.qty, price: l.price, discount: l.discount })),
              },
              every,
              isoDate(date),
            )
          }
          onRemove={tpl.remove}
          testId="invoice-templates"
        />
      }
    >
      <QueryState
        pending={items.isPending || parties.isPending}
        error={items.error || parties.error ? errorText(items.error ?? parties.error) : null}
        onRetry={() => {
          items.refetch();
          parties.refetch();
        }}
        rows={8}
      >
        <Panel>
          <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_repeat(2,minmax(0,1fr))]">
            <div className="flex flex-col gap-1">
              <span className="text-small font-medium">
                {t(kind === "sale" ? "core.invoice.customer" : "core.invoice.supplier")}
              </span>
              <PartyField
                id={fieldId("party")}
                label={t(kind === "sale" ? "core.invoice.customer" : "core.invoice.supplier")}
                placeholder={t("core.invoice.party_hint")}
                filter={{ kind: kind === "sale" ? "customer" : "supplier" }}
                value={partyId}
                onSelect={setPartyId}
                onNext={() => focus(`${lines[0]?.key}:item`)}
                invalid={!!partyError}
                autoFocus
                testId="invoice-party"
              />
              <QuickParty onCreated={setPartyId} />
              {partyError ? (
                <p role="alert" className="text-caption text-destructive">
                  {partyError}
                </p>
              ) : null}
            </div>
            <TextField label={t("core.invoice.date")} type="date" warnDate value={date} onChange={setDate} required />
            <TextField label={t("core.invoice.due_date")} type="date" value={due} onChange={setDue} />
          </div>
          <label className="flex items-center gap-2 text-small">
            <input
              type="checkbox"
              data-testid="invoice-delivery-pending"
              checked={pending}
              onChange={(e) => setPending(e.target.checked)}
            />
            {t(kind === "sale" ? "core.invoice.not_delivered" : "core.invoice.not_received")}
          </label>
          {party ? (
            <Facts
              items={[
                {
                  label: t("core.invoice.last_invoice"),
                  value: lastSummary ? (
                    <span>
                      {num(lastSummary.number)} · {num(money.amount(lastSummary.total))}
                    </span>
                  ) : (
                    "—"
                  ),
                },
                { label: t("core.invoice.phone"), value: party.phone ? num(party.phone) : "—" },
                { label: t("core.invoice.party_balance"), value: num(money.full(party.balance)) },
              ]}
            />
          ) : null}
          {clubOn && party && clubStatus ? (
            <div className="flex flex-wrap items-center gap-3 text-small" data-testid="club-chip">
              <span className="rounded-full border px-2 py-0.5" data-testid="club-chip-balance">
                {t("core.club.chip", { n: clubStatus.balance })}
                {clubStatus.level ? ` · ${clubStatus.level}` : ""}
              </span>
              {Number(clubRule?.redeem_per ?? 0) > 0 && Number(clubStatus.balance) > 0 ? (
                <label className="flex items-center gap-2">
                  {t("core.club.redeem_points")}
                  <NumberInput
                    className="w-24"
                    inputMode="numeric"
                    dir="ltr"
                    value={clubPts}
                    spreadsheet="number"
                    decimalMark={decimalMark}
                    onValueChange={(v) => setClubPts(v.replace(/\D/g, ""))}
                    data-testid="club-redeem-input"
                  />
                  {Number(clubPts) > 0 ? (
                    <span data-testid="club-redeem-value">
                      {num(
                        money.full({
                          ...party.balance,
                          minor: intStr(String(Number(clubPts) * Number(clubRule?.redeem_per ?? 0))),
                        }),
                      )}
                    </span>
                  ) : null}
                </label>
              ) : null}
            </div>
          ) : null}
        </Panel>

        <Panel
          title={t("core.invoice.lines")}
          actions={
            <>
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>
                  <Columns3 aria-hidden />
                  {t("core.invoice.columns")}
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {OPTIONAL_COLUMNS.map((c) => (
                    <DropdownMenuCheckboxItem key={c} checked={shows(c)} onCheckedChange={(on) => toggleColumn(c, on)}>
                      {t(COLUMN_LABELS[c])}
                    </DropdownMenuCheckboxItem>
                  ))}
                  <DropdownMenuCheckboxItem checked={showSettle} onCheckedChange={toggleSettle}>
                    {t("core.invoice.settle_date")}
                  </DropdownMenuCheckboxItem>
                  {kind === "sale" ? (
                    <DropdownMenuCheckboxItem
                      checked={showSeller}
                      disabled={sellerRequired}
                      onCheckedChange={toggleSeller}
                    >
                      {t("core.invoice.seller")}
                    </DropdownMenuCheckboxItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
              <ScanBox items={items.data ?? []} onFound={applyScan} onCreate={createScanned} />
              <VoiceLauncher
                kinds={["line"]}
                items={items.data ?? []}
                testId="invoice-voice"
                onApply={(v) => {
                  if (v.kind === "line") applyVoiceLine(v);
                }}
              />
              <Button variant="outline" size="sm" onClick={addLine} data-testid="invoice-add-line">
                <Plus aria-hidden />
                {t("core.invoice.add_line")}
                {hint(KEYS.newLine.label)}
              </Button>
            </>
          }
        >
          <div className="overflow-x-auto">
            <Table className="min-w-[44rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">#</TableHead>
                  <TableHead className="min-w-56">{t("core.invoice.item")}</TableHead>
                  <TableHead>{t("core.invoice.qty")}</TableHead>
                  {showUnit ? <TableHead>{t("core.invoice.unit")}</TableHead> : null}
                  {showStock ? <TableHead className="text-end">{t("core.invoice.stock")}</TableHead> : null}
                  <TableHead>{t("core.invoice.unit_price")}</TableHead>
                  {showDiscount ? <TableHead>{t("core.invoice.discount")}</TableHead> : null}
                  {showSettle ? <TableHead>{t("core.invoice.settle_date")}</TableHead> : null}
                  {showSeller ? <TableHead>{t("core.invoice.seller")}</TableHead> : null}
                  <TableHead className="text-end">{t("core.invoice.line_total")}</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">{t("core.common.actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((l, index) => {
                  const item = itemMap.get(l.item_id);
                  const errors = lineErrors(l);
                  const messages = [errors.item, errors.qty, errors.price, errors.discount, sellerError(l)].filter(
                    Boolean,
                  );
                  const rowWarnings = warningsOf(l);
                  return (
                    <TableRow key={l.key} onFocus={() => setFocusKey(l.key)}>
                      <TableCell className="text-muted-foreground">{fmt.number(String(index + 1))}</TableCell>
                      <TableCell className="min-w-56 align-top">
                        <Lookup
                          id={fieldId(`${l.key}:item`)}
                          label={t("core.invoice.item")}
                          placeholder={t("core.invoice.item_hint")}
                          empty={t("core.invoice.no_match")}
                          options={itemOptions}
                          columns={[
                            { label: t("core.invoice.name") },
                            { label: t("core.invoice.code") },
                            { label: t("core.invoice.stock"), end: true },
                            { label: t("core.invoice.unit_price"), end: true },
                          ]}
                          value={l.item_id}
                          onSelect={(id) => pickItem(l.key, id)}
                          onNext={() => focus(`${l.key}:qty`)}
                          invalid={!!errors.item}
                          testId={`line-item-${index}`}
                          action={{ label: t("core.item.new"), onRun: (name) => setNewItem({ key: l.key, name }) }}
                        />
                        {messages.length > 0 ? (
                          <p className="mt-1 text-caption text-destructive">{messages.join(" · ")}</p>
                        ) : null}
                        {rowWarnings.length > 0 ? (
                          <p className="mt-1 text-caption text-warning">{rowWarnings.join(" · ")}</p>
                        ) : null}
                      </TableCell>
                      <TableCell className="align-top">
                        <NumberInput
                          id={fieldId(`${l.key}:qty`)}
                          aria-label={t("core.invoice.qty")}
                          aria-invalid={errors.qty ? true : undefined}
                          className="w-20 text-end"
                          dir="ltr"
                          inputMode="decimal"
                          value={l.qty}
                          spreadsheet="number"
                          decimalMark={decimalMark}
                          onValueChange={(v) => setLine(l.key, { qty: v })}
                          onKeyDown={(e) => onCell(e, index, "qty", () => focus(`${l.key}:price`))}
                          data-testid={`line-qty-${index}`}
                        />
                        {item && (item.unit === "gram" || item.unit === "kg") ? (
                          <ReadWeightButton
                            testId={`line-weight-${index}`}
                            onRead={(grams) => {
                              const qty = gramsToQty(grams, item.unit);
                              if (qty) setLine(l.key, { qty: toUserDecimal(qty) });
                            }}
                            labels={{
                              read: t("core.scan.read_weight"),
                              unsteady: t("core.scan.weight_unsteady"),
                              unavailable: t("core.scan.weight_unavailable"),
                              empty: t("core.scan.weight_empty"),
                            }}
                          />
                        ) : null}
                      </TableCell>
                      {showUnit ? <TableCell>{item ? t(`core.unit.${item.unit}`) : null}</TableCell> : null}
                      {showStock ? (
                        <TableCell className="text-end">{item ? num(fmt.number(item.on_hand)) : null}</TableCell>
                      ) : null}
                      <TableCell className="align-top">
                        <NumberInput
                          id={fieldId(`${l.key}:price`)}
                          aria-label={t("core.invoice.unit_price")}
                          aria-invalid={errors.price ? true : undefined}
                          className="w-32 text-end"
                          dir="ltr"
                          inputMode="numeric"
                          value={l.price}
                          spreadsheet="money"
                          decimalMark={decimalMark}
                          onValueChange={(v) => setLine(l.key, { price: v })}
                          onKeyDown={(e) => onCell(e, index, "price", () => nextLine(index))}
                        />
                      </TableCell>
                      {showDiscount ? (
                        <TableCell className="align-top">
                          <NumberInput
                            id={fieldId(`${l.key}:discount`)}
                            aria-label={t("core.invoice.discount")}
                            aria-invalid={errors.discount ? true : undefined}
                            className="w-24 text-end"
                            dir="ltr"
                            inputMode="numeric"
                            value={l.discount}
                            spreadsheet="money"
                            decimalMark={decimalMark}
                            onValueChange={(v) => setLine(l.key, { discount: v })}
                            onKeyDown={(e) => onCell(e, index, "discount", () => nextLine(index))}
                          />
                        </TableCell>
                      ) : null}
                      {showSettle ? (
                        <TableCell className="align-top">
                          <DateBox
                            id={fieldId(`${l.key}:settle`)}
                            aria-label={t("core.invoice.settle_date")}
                            className="w-60"
                            value={l.settle ?? ""}
                            onChange={(v) => setLine(l.key, { settle: v })}
                            onKeyDown={(e) => onCell(e, index, "settle", () => nextLine(index))}
                            data-testid={`line-settle-${index}`}
                          />
                        </TableCell>
                      ) : null}
                      {showSeller ? (
                        <TableCell className="align-top">
                          <SearchSelect
                            label={t("core.invoice.seller")}
                            invalid={sellerError(l) ? true : undefined}
                            className="w-40"
                            value={l.seller ?? ""}
                            onChange={(v) => setLine(l.key, { seller: v })}
                            options={[
                              { value: "", label: "—" },
                              ...sellers.map((p) => ({ value: p.id, label: p.name })),
                            ]}
                            empty={t("kit.no_results")}
                            testId={`line-seller-${index}`}
                          />
                        </TableCell>
                      ) : null}
                      <TableCell className="text-end font-medium">{num(money.amount(iqdOf(lineTotal(l))))}</TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          tabIndex={-1}
                          aria-label={t("core.invoice.remove_line")}
                          title={`${t("core.invoice.remove_line")} (${KEYS.removeLine.label})`}
                          onClick={() => removeLine(l.key)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {serverErrors.lines ? <p className="text-caption text-destructive">{serverErrors.lines}</p> : null}
          {focusedItem ? (
            <div data-testid="invoice-line-info">
              <Facts
                items={[
                  { label: t("core.invoice.stock"), value: num(fmt.number(focusedItem.on_hand)) },
                  { label: t("core.invoice.last_price"), value: lastPrice ? num(money.amount(lastPrice)) : "—" },
                  kind === "sale"
                    ? { label: t("core.invoice.cost"), value: num(money.amount(focusedItem.cost)) }
                    : { label: t("core.invoice.sale_price"), value: num(money.amount(focusedItem.price)) },
                ]}
              />
            </div>
          ) : null}
        </Panel>

        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_20rem]">
          <Panel>
            <label className="text-small font-medium" htmlFor={docNoId}>
              {t("core.invoice.doc_number")}
            </label>
            <Input
              id={docNoId}
              value={docNo}
              maxLength={60}
              onChange={(e) => setDocNo(e.target.value)}
              placeholder={t("core.invoice.doc_number_auto")}
              example={t("core.cua.ex.inv")}
            />
            <label className="mt-3 block text-small font-medium" htmlFor={notesId}>
              {t("core.invoice.notes")}
            </label>
            <Textarea
              id={notesId}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              example={t("core.cua.ex.notes")}
            />
          </Panel>
          <Panel>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-small" data-testid="invoice-totals">
              <dt className="text-muted-foreground">{t("core.invoice.subtotal")}</dt>
              <dd className="text-end">{num(money.amount(iqdOf(gross)))}</dd>
              <dt className="text-muted-foreground">{t("core.invoice.discount")}</dt>
              <dd className="text-end">{num(money.amount(iqdOf(discountSum)))}</dd>
              {hasVat ? (
                <>
                  <dt className="text-muted-foreground">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        data-testid="invoice-vat"
                        checked={!taxExempt}
                        onChange={(e) => setTaxExempt(!e.target.checked)}
                      />
                      {t("core.invoice.tax_percent", { rate: fmt.number(taxRate) })}
                    </label>
                  </dt>
                  <dd className="text-end" data-testid="invoice-tax">
                    {num(money.amount(iqdOf(tax)))}
                  </dd>
                </>
              ) : null}
              {foreignDoc && oneBase !== null && oneBase > 0n ? (
                <>
                  <dt className="text-muted-foreground">{t("core.cua.doc_total", { unit: docUnit })}</dt>
                  <dd className="text-end" data-testid="invoice-doc-total">
                    <bdi dir="ltr">{inUnit(total, oneBase)}</bdi>
                  </dd>
                </>
              ) : null}
              <dt className="border-t pt-2 font-semibold">{t("core.invoice.total")}</dt>
              <dd className="border-t pt-2 text-end text-h3 font-bold" data-testid="invoice-total">
                <Amount value={money.amount(iqdOf(total))} unit={fmt.currency(baseUnit())} />
              </dd>
            </dl>
            <div className="mt-3 flex flex-col gap-2">
              <CurrencyChip
                units={docCurrencies}
                value={docUnit}
                label={t("core.fx.currency")}
                onChange={(u) => {
                  setDocUnit(u);
                  setDocFx(NO_FX);
                  setOneBase(null);
                }}
              />
              {foreignDoc ? (
                <FxRateBlock
                  unit={docUnit}
                  date={isoDate(date || todayIso())}
                  amount="1"
                  value={docFx}
                  onChange={setDocFx}
                  onBase={setOneBase}
                />
              ) : null}
            </div>
            <div className="mt-3 flex items-end gap-2">
              <label className="grid flex-1 gap-1 text-small">
                {t("core.invoice.target")}
                <NumberInput
                  className="h-9"
                  dir="ltr"
                  inputMode="numeric"
                  data-testid="invoice-target"
                  value={target}
                  spreadsheet="number"
                  decimalMark={decimalMark}
                  onValueChange={(v) => {
                    setTarget(v);
                    setTargetBad(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    applyTarget();
                  }}
                />
              </label>
              <Button type="button" variant="outline" onClick={applyTarget} data-testid="invoice-target-apply">
                {t("core.invoice.target_apply")}
              </Button>
            </div>
            {targetBad ? <p className="text-caption text-destructive">{t("core.invoice.target_invalid")}</p> : null}
          </Panel>
        </div>

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 border-t bg-background/95 py-3">
          <Button variant="ghost" className="me-auto" onClick={cancel}>
            {t("core.common.cancel")}
            {hint(KEYS.close.label)}
          </Button>
          <Button variant="outline" onClick={() => setPreview(true)}>
            {t("core.invoice.print")}
            {hint(KEYS.print.label)}
          </Button>
          <Button variant="outline" onClick={() => submit(true, "settle")} disabled={save.isPending}>
            {t("core.invoice.settle")}
            {hint(KEYS.settle.label)}
          </Button>
          <Button onClick={askPost} disabled={save.isPending} data-testid="invoice-post">
            {t("core.invoice.post")}
            {hint(KEYS.post.label)}
          </Button>
          <Button
            variant="secondary"
            onClick={() => submit(false)}
            disabled={save.isPending}
            data-testid="invoice-save-draft"
          >
            {t("core.invoice.save_draft")}
            {hint(KEYS.save.label)}
          </Button>
        </div>
      </QueryState>

      <Dialog open={review} onOpenChange={setReview}>
        <DialogContent
          dir={dirOf(locale)}
          closeLabel={t("kit.close")}
          initialFocus={confirmRef}
          onKeyDown={(e) => {
            if (!matchKey(e.nativeEvent, "complete")) return;
            e.preventDefault();
            setReview(false);
            submit(true, "print");
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("core.invoice.review_title")}</DialogTitle>
            <DialogDescription>{party?.name}</DialogDescription>
          </DialogHeader>
          <Facts
            items={[
              { label: t("core.invoice.lines"), value: num(fmt.number(String(used.length))) },
              { label: t("core.invoice.total"), value: num(money.full(iqdOf(total))) },
            ]}
          />
          {warnings.length > 0 ? (
            <ul className="list-disc ps-5 text-small text-warning">
              {[...new Set(warnings)].map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" />}>{t("core.common.cancel")}</DialogClose>
            <Button
              variant="outline"
              onClick={() => {
                setReview(false);
                submit(true, "print");
              }}
            >
              {t("core.invoice.post_and_print")}
              {hint(KEYS.complete.label)}
            </Button>
            <Button
              ref={confirmRef}
              onClick={() => {
                setReview(false);
                submit(true);
              }}
              data-testid="invoice-post-confirm"
            >
              {t("core.invoice.post")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={discard} onOpenChange={setDiscard}>
        <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>{t("core.invoice.discard_title")}</DialogTitle>
            <DialogDescription>{t("core.invoice.discard_text")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" />}>{t("core.common.cancel")}</DialogClose>
            <Button variant="destructive" onClick={leave}>
              {t("core.invoice.discard")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {newItem ? (
        <ItemPanel
          initialName={newItem.name}
          initialBarcode={newItem.barcode}
          onClose={() => {
            setNewItem(null);
            focus(`${newItem.key}:qty`);
          }}
          onCreated={(item) =>
            setLine(newItem.key, { item_id: item.id, price: (kind === "sale" ? item.price : item.cost).minor })
          }
        />
      ) : null}
      <PrintSheet open={preview} onOpenChange={setPreview} invoice={draft} partyBalance={party?.balance} />
      {saveAsk ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : setSaveAsk(null))}
          title={t(confirmSave ? "core.prefs.msg.confirm_save_title" : "core.prefs.warn.dup_invoice_title")}
          description={t(confirmSave ? "core.prefs.msg.confirm_save_body" : "core.prefs.warn.dup_invoice_body", {
            number: docNo.trim(),
          })}
          submitLabel={t("core.prefs.msg.confirm_save_yes")}
          onSubmit={() => {
            const go = saveAsk;
            setSaveAsk(null);
            go();
          }}
          testId="save-confirm-dialog"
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
