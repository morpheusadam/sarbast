/**
 * A spoken invoice line («ردیف کاغذ آچهار تعداد ۵ قیمت ۱۲۰ هزار تومان») to item words, quantity and unit price,
 * and the pure mapping from a reviewed voice result to the voucher and invoice-line forms. No network, no clock,
 * no floating point: quantities are exact decimal text, money is integer minor units (toman to rial is times 10).
 */
import { at, isNumberToken, type Rat, ratMul, ratToDecimal, ratToMinor, readNumber } from "./numbers";
import {
  DATE_MARK,
  foldText,
  KIND_WORDS,
  minorToText,
  RATE_FILLER,
  RATE_WORDS,
  type Scored,
  scaleOf,
  SYMBOLS,
  takeDate,
  toBase,
  tokenize,
  UNIT_WORDS,
  type VoiceContext,
} from "./parse";

export interface LineFields {
  /** The words that name the item, and the same words as a search query. */
  item?: Scored<{ name: string; query: string }>;
  /** Exact decimal text of the quantity ("2", "2.5"). */
  qty?: Scored<string>;
  /** Integer minor units per one piece, in the books' base unit. */
  unitPrice?: Scored<{ minor: string; unit: string }>;
  /** Integer minor units of the whole line when the total was spoken. */
  amount?: Scored<{ minor: string; unit: string }>;
}

const QTY_WORDS = new Set(["تعداد", "عدد", "qty", "quantity", "count", "الكمية", "كمية", "ژمارە", "x", "×"]);
const QTY_AFTER = new Set(["عدد", "تا", "piece", "pieces", "pcs", "pc", "units", "unit", "قطعة", "دانە", "x", "×"]);
const PRICE_WORDS = new Set([...RATE_WORDS, "فی", "each", "بها"]);
const TOTAL_WORDS = new Set(["جمع", "مجموع", "total", "amount", "مبلغ", "المجموع", "کۆی"]);
const LINE_WORDS = new Set(KIND_WORDS.line);
const FILLER = new Set(["و", "با", "of", "at", "is", ...RATE_FILLER]);

const isLatinLetter = (t: string) => /^[a-z]$/.test(t);

/** Reads the line fields of a sentence. Fields not found are left out (the review shows them as not found). */
export function parseVoiceLine(input: string, ctx: VoiceContext): LineFields {
  const out: LineFields = {};
  const tokens = tokenize(takeDate(foldText(input), ctx.today).text);
  const used = tokens.map((t) => t === DATE_MARK || LINE_WORDS.has(t));
  const free = (i: number) => i >= 0 && i < tokens.length && !used[i];
  // a lone letter before a number is part of a name («A4»), never a quantity
  const nameDigit = (i: number) => isLatinLetter(at(tokens, i - 1)) && free(i - 1);

  const readAt = (from: number) => {
    let j = from;
    while (
      j < tokens.length &&
      j <= from + 3 &&
      !isNumberToken(at(tokens, j)) &&
      (FILLER.has(at(tokens, j)) || UNIT_WORDS[at(tokens, j)])
    )
      j += 1;
    if (!free(j) || !isNumberToken(at(tokens, j))) return null;
    const run = readNumber(tokens, j);
    if (!run) return null;
    for (let k = run.from; k <= run.to; k += 1) if (!free(k)) return null;
    const after = free(run.to + 1) ? UNIT_WORDS[at(tokens, run.to + 1)] : undefined;
    const before =
      free(run.from - 1) && SYMBOLS.has(at(tokens, run.from - 1)) ? UNIT_WORDS[at(tokens, run.from - 1)] : undefined;
    const unit = after ?? before;
    const unitAt = after ? run.to + 1 : before ? run.from - 1 : -1;
    return { run, unit, unitAt };
  };
  const take = (r: NonNullable<ReturnType<typeof readAt>>) => {
    for (let k = r.run.from; k <= r.run.to; k += 1) used[k] = true;
    if (r.unitAt >= 0) used[r.unitAt] = true;
  };
  const money = (value: Rat, unit: Parameters<typeof toBase>[1], sure: number) => {
    const conv = toBase(value, unit, ctx.base);
    return {
      value: { minor: ratToMinor(conv.value, scaleOf(conv.code)).toString(), unit: conv.code },
      confidence: Math.min(sure, conv.confidence),
    };
  };

  // quantity: «تعداد ۵», «۵ عدد», «5 x»
  for (let i = 0; i < tokens.length && !out.qty; i += 1) {
    if (!free(i) || !QTY_WORDS.has(at(tokens, i))) continue;
    const next = free(i + 1) && isNumberToken(at(tokens, i + 1)) ? readNumber(tokens, i + 1) : null;
    const prevEnd = i - 1;
    let found: { value: Rat; from: number; to: number } | null = next
      ? { value: next.value, from: next.from, to: next.to }
      : null;
    if (!found && prevEnd >= 0 && free(prevEnd) && isNumberToken(at(tokens, prevEnd))) {
      for (let s = prevEnd; s >= 0; s -= 1) {
        const run = readNumber(tokens, s);
        if (run && run.to === prevEnd && free(s)) found = { value: run.value, from: run.from, to: run.to };
      }
    }
    if (!found || found.value.n <= 0n) continue;
    for (let k = found.from; k <= found.to; k += 1) used[k] = true;
    used[i] = true;
    out.qty = { value: ratToDecimal(found.value, 3), confidence: 0.95 };
  }
  if (!out.qty) {
    // a number followed by a count word: «پنج عدد»
    for (let i = 0; i < tokens.length && !out.qty; i += 1) {
      if (!free(i) || !isNumberToken(at(tokens, i)) || nameDigit(i)) continue;
      const run = readNumber(tokens, i);
      if (run && QTY_AFTER.has(at(tokens, run.to + 1)) && free(run.to + 1) && run.value.n > 0n) {
        for (let k = run.from; k <= run.to + 1; k += 1) used[k] = true;
        out.qty = { value: ratToDecimal(run.value, 3), confidence: 0.9 };
      }
      if (run) i = run.to;
    }
  }

  // unit price and total, each introduced by its word
  for (let i = 0; i < tokens.length; i += 1) {
    if (!free(i)) continue;
    const w = at(tokens, i);
    const isPrice = PRICE_WORDS.has(w);
    if (!isPrice && !TOTAL_WORDS.has(w)) continue;
    if ((isPrice && out.unitPrice) || (!isPrice && out.amount)) continue;
    const r = readAt(i + 1);
    if (!r || r.unit?.kind === "foreign" || r.run.value.n <= 0n) continue;
    used[i] = true;
    take(r);
    const m = money(r.run.value, r.unit, r.unit ? 0.95 : 0.7);
    if (isPrice) out.unitPrice = m;
    else out.amount = m;
  }

  // leftovers: a number with a money word is the price; a bare number is the quantity
  for (let i = 0; i < tokens.length; i += 1) {
    if (!free(i) || !isNumberToken(at(tokens, i)) || nameDigit(i)) continue;
    const r = readAt(i);
    if (!r || r.run.from !== i) continue;
    if (r.unit && r.unit.kind !== "foreign" && !out.unitPrice && !out.amount) {
      take(r);
      out.unitPrice = money(r.run.value, r.unit, 0.85);
    } else if (!r.unit && !out.qty && r.run.value.n > 0n) {
      take(r);
      out.qty = { value: ratToDecimal(r.run.value, 3), confidence: 0.6 };
    }
    i = r.run.to;
  }

  // a spoken total without a price: price = total / quantity (exact only when it divides, else rounded half up)
  if (!out.unitPrice && out.amount) {
    const qty = out.qty ? ratQty(out.qty.value) : { n: 1n, d: 1n };
    const total = BigInt(out.amount.value.minor);
    out.unitPrice = {
      value: { minor: ((total * 2n * qty.d + qty.n) / (qty.n * 2n)).toString(), unit: out.amount.value.unit },
      confidence: Math.min(out.amount.confidence, 0.6),
    };
  }

  const words = tokens.filter((_, i) => !used[i]);
  while (words.length && FILLER.has(at(words, 0))) words.shift();
  while (words.length && FILLER.has(at(words, words.length - 1))) words.pop();
  if (words.length) out.item = { value: { name: words.join(" "), query: words.join(" ") }, confidence: 0.7 };
  return out;
}

function ratQty(text: string): Rat {
  const [whole = "0", frac = ""] = text.split(".");
  return { n: BigInt(whole + frac), d: 10n ** BigInt(frac.length) };
}

/** Whole-line amount in minor units: quantity (exact decimal text) times unit price, rounded half up. Null when either is unusable. */
export function lineAmountMinor(qty: string, unitPriceMinor: string): string | null {
  if (!/^\d+(\.\d+)?$/.test(qty) || !/^\d+$/.test(unitPriceMinor)) return null;
  const q = ratQty(qty);
  const total = ratMul(q, { n: BigInt(unitPriceMinor), d: 1n });
  return ratToMinor(total, 0).toString();
}

// ---- item matching (the invoice screen's own item list; no network) ----

export interface ItemRef {
  id: string;
  name: string;
  code?: string;
  barcode?: string;
}

const words = (text: string): string[] =>
  foldText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Items whose name, code or barcode contains the spoken words, best first (at most `limit`). */
export function matchItems<T extends ItemRef>(query: string, items: readonly T[], limit = 5): T[] {
  const q = words(query);
  if (!q.length) return [];
  const scored = items.map((item) => {
    const hay = [...words(item.name), ...words(item.code ?? ""), ...words(item.barcode ?? "")];
    const hit = q.filter((w) => hay.some((h) => h === w || (w.length >= 2 && h.startsWith(w)))).length;
    const exact = words(item.name).join(" ") === q.join(" ") ? 1 : 0;
    return { item, score: hit / q.length + exact };
  });
  return scored
    .filter((s) => s.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map((s) => s.item);
}

// ---- reviewed voice result to form values ----

export interface VoucherLineFill {
  party?: string;
  debit: string;
  credit: string;
}

/**
 * The journal lines of a voice voucher: the amount once on each side, so the total balances, and the person on the
 * debit line. Accounts stay empty on purpose; posting is blocked until the person has chosen them.
 */
export function voucherLines(v: { amountMinor: string; unit: string; partyId: string }): VoucherLineFill[] {
  const text = minorToText(v.amountMinor, v.unit);
  return [
    { ...(v.partyId ? { party: v.partyId } : {}), debit: text, credit: "" },
    { debit: "", credit: text },
  ];
}

/** Quantity and unit price (minor units, as the invoice lines store them) of a voice line; the price falls back to the item's own. */
export function invoiceLineFill(
  v: { qty: string; priceMinor: string },
  itemPriceMinor: string,
): { qty: string; price: string } {
  return {
    qty: /^\d+(\.\d+)?$/.test(v.qty) && Number(v.qty) > 0 ? v.qty : "1",
    price: /^\d+$/.test(v.priceMinor) ? v.priceMinor : itemPriceMinor,
  };
}
