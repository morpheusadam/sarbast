/**
 * A spoken sentence («دریافت از علی رضایی دو میلیون و پانصد هزار تومان بابت فاکتور ۱۲ امروز») to the fields of a
 * receipt or payment, each with a confidence, the same shape idea as the slip reader. Pure text work: no
 * network, no clock (the caller passes today), no floating point. Persian first; English, Arabic and Sorani basics.
 */
import { gregorianToJalali, jalaliMonthLength, jalaliToGregorian } from "@sarbast/ui-kit";
import { at, isNumberToken, type Rat, ratFromDecimal, ratMul, ratToDecimal, ratToMinor, readNumber } from "./numbers";

export type VoiceKind = "receipt" | "payment" | "voucher" | "line";

export interface Scored<T> {
  value: T;
  /** 0..1, same scale as the slip reader. */
  confidence: number;
}

export interface VoiceFields {
  kind?: Scored<VoiceKind>;
  /** Integer minor units of `unit` (the books' base unit, or the spoken foreign currency). */
  amount?: Scored<{ minor: string; unit: string }>;
  /** ISO Gregorian date. */
  date?: Scored<string>;
  party?: Scored<{ name: string; query: string }>;
  description?: Scored<string>;
  /** Base units per 1 foreign unit, as decimal text. */
  rate?: Scored<string>;
}

export interface VoiceContext {
  /** The tenant's base currency code, e.g. IQD, IRR, IRT. */
  base: string;
  /** Today as an ISO Gregorian date. */
  today: string;
}

export const DATE_MARK = "\u0001";
const p2 = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${p2(m)}-${p2(d)}`;

export function foldText(text: string): string {
  let s = text
    .replace(/[۰-۹]/g, (c) => String(c.codePointAt(0)! - 0x06f0))
    .replace(/[٠-٩]/g, (c) => String(c.codePointAt(0)! - 0x0660))
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/ى/g, "ی")
    // eslint-disable-next-line no-misleading-character-class -- Arabic diacritics are removed on purpose
    .replace(/[\u064B-\u065F\u0640\u0670]/g, "")
    .replace(/\u200c/g, " ")
    .replace(/\u066B/g, ".")
    .replace(/[\u066C\u060C\u061B\u061F]/g, (c) => (c === "\u066C" ? "," : " "))
    .toLowerCase();
  // thousands commas inside a number: 1,250,000
  let prev = "";
  while (prev !== s) {
    prev = s;
    s = s.replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  }
  // glue between digits and letters: «300دلار» and «$300»
  return s.replace(/(\d)(?=[^\d\s.,/:-])/g, "$1 ").replace(/([^\d\s.,/:-])(?=\d)/g, "$1 ");
}

const MONTHS: Record<string, number> = {
  فروردین: 1,
  اردیبهشت: 2,
  خرداد: 3,
  تیر: 4,
  مرداد: 5,
  شهریور: 6,
  مهر: 7,
  آبان: 8,
  ابان: 8,
  آذر: 9,
  اذر: 9,
  دی: 10,
  بهمن: 11,
  اسفند: 12,
};
const RELATIVE: Record<string, number> = {
  امروز: 0,
  دیروز: -1,
  پریروز: -2,
  فردا: 1,
  "پس فردا": 2,
  today: 0,
  yesterday: -1,
  tomorrow: 1,
  اليوم: 0,
  امس: -1,
  أمس: -1,
  غدا: 1,
  ئەمڕۆ: 0,
  دوێنێ: -1,
  سبەی: 1,
};

function addDays(day: string, delta: number): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

function validGregorian(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function validJalali(y: number, m: number, d: number): boolean {
  return y >= 1300 && y <= 1500 && m >= 1 && m <= 12 && d >= 1 && d <= jalaliMonthLength(y, m);
}

function jalaliIso(y: number, m: number, d: number): string {
  const g = jalaliToGregorian(y, m, d);
  return iso(g.y, g.m, g.d);
}

/** Finds the first date in the text and replaces it by a marker so the numbers in it are not read as money. */
export function takeDate(text: string, today: string): { text: string; date?: Scored<string> } {
  const sentinel = ` ${DATE_MARK} `;
  const numeric = /(?<!\d)(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?!\d)/.exec(text);
  if (numeric) {
    const [y, m, d] = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])];
    const value = validJalali(y, m, d) ? jalaliIso(y, m, d) : validGregorian(y, m, d) && y >= 1900 ? iso(y, m, d) : "";
    if (value) {
      return { text: text.replace(numeric[0], sentinel), date: { value, confidence: 0.95 } };
    }
  }
  const names = Object.keys(MONTHS).join("|");
  const named = new RegExp(`(?<!\\d)(\\d{1,2})\\s+(${names})(?:\\s+ماه)?(?:\\s+(\\d{4}))?(?![\\p{L}\\d])`, "u").exec(
    text,
  );
  if (named) {
    const jy = named[3]
      ? Number(named[3])
      : gregorianToJalali(...(today.split("-").map(Number) as [number, number, number])).y;
    const [m, d] = [MONTHS[named[2] ?? ""] ?? 0, Number(named[1])];
    if (validJalali(jy, m, d)) {
      return {
        text: text.replace(named[0], sentinel),
        date: { value: jalaliIso(jy, m, d), confidence: named[3] ? 0.95 : 0.85 },
      };
    }
  }
  const words = Object.keys(RELATIVE).join("|");
  const rel = new RegExp(`(?<![\\p{L}])(${words})(?![\\p{L}])`, "u").exec(text);
  if (rel) {
    return {
      text: text.replace(rel[0], sentinel),
      date: { value: addDays(today, RELATIVE[rel[1] ?? ""] ?? 0), confidence: 0.95 },
    };
  }
  return { text };
}

export const KIND_WORDS: Record<VoiceKind, string[]> = {
  receipt: [
    "دریافت",
    "دریافتی",
    "دریافتم",
    "وصول",
    "گرفتم",
    "receive",
    "received",
    "receipt",
    "استلام",
    "استلمت",
    "وەرگرتن",
    "وەرمگرت",
  ],
  payment: ["پرداخت", "پرداختی", "پرداختم", "بپرداز", "دادم", "pay", "paid", "payment", "دفع", "دفعت", "پێدان"],
  voucher: ["سند", "voucher", "journal", "قید"],
  line: ["ردیف", "خط", "line"],
};
const KIND_BY_WORD = new Map<string, VoiceKind>(
  (Object.keys(KIND_WORDS) as VoiceKind[]).flatMap((k) => KIND_WORDS[k].map((w) => [w, k] as const)),
);

export type Unit = { kind: "toman" | "rial" | "dinar" } | { kind: "foreign"; code: string };
export const UNIT_WORDS: Record<string, Unit> = {};
const addUnits = (u: Unit, words: string[]) => words.forEach((w) => (UNIT_WORDS[w] = u));
addUnits({ kind: "toman" }, ["تومان", "تومن", "تومانی", "تومنی", "toman", "tomans", "tuman"]);
addUnits({ kind: "rial" }, ["ریال", "ریالی", "rial", "rials"]);
addUnits({ kind: "dinar" }, ["دینار", "dinar", "dinars"]);
addUnits({ kind: "foreign", code: "USD" }, ["دلار", "دلاری", "دولار", "dollar", "dollars", "usd", "$"]);
addUnits({ kind: "foreign", code: "EUR" }, ["یورو", "euro", "euros", "eur", "€"]);
addUnits({ kind: "foreign", code: "AED" }, ["درهم", "dirham", "dirhams", "aed"]);
addUnits({ kind: "foreign", code: "TRY" }, ["لیر", "لیره", "lira", "try"]);
addUnits({ kind: "foreign", code: "GBP" }, ["پوند", "pound", "pounds", "gbp", "£"]);

export const SYMBOLS = new Set(["$", "€", "£"]);
export const RATE_WORDS = new Set(["نرخ", "قیمت", "rate", "price", "سعر", "ڕێژە", "رێژە"]);
export const RATE_FILLER = new Set(["هر", "به", "is", "of", "per", "="]);
const REF_WORDS = new Set([
  "فاکتور",
  "شماره",
  "invoice",
  "number",
  "پیگیری",
  "ref",
  "reference",
  "چک",
  "cheque",
  "check",
]);
const REF_SKIP = new Set(["شماره", "number", "#"]);
const FROM_WORDS = new Set(["از", "from", "من", "لە"]);
const TO_WORDS = new Set(["به", "to", "برای", "الی", "الى", "بۆ"]);
const STOP_WORDS = new Set(["بابت", "بابة", "for", "due", "regarding", "about", "مبلغ", "amount", "تاریخ"]);
const HONORIFICS = new Set([
  "آقای",
  "آقا",
  "خانم",
  "دکتر",
  "مهندس",
  "حاج",
  "حاجی",
  "استاد",
  "جناب",
  "سرکار",
  "mr",
  "mrs",
  "ms",
  "dr",
]);

export const scaleOf = (code: string) => (code === "IQD" || code === "IRR" || code === "IRT" ? 0 : 2);

export function tokenize(text: string): string[] {
  return (
    text
      .split(/\s+/)
      // eslint-disable-next-line no-control-regex -- \u0001 is the private sentinel used for removed words
      .map((t) => t.replace(/^[^\p{L}\p{N}$€£\u0001]+|[^\p{L}\p{N}$€£\u0001]+$/gu, ""))
      .map((t) => (/^\d+\/\d+$/.test(t) ? t.replace("/", ".") : t))
      .filter((t) => t !== "")
  );
}

export interface Converted {
  value: Rat;
  code: string;
  /** How much to trust the unit reading. */
  confidence: number;
}

/** Brings a spoken amount to the books' base unit; toman and rial differ by a factor of ten. */
export function toBase(value: Rat, unit: Unit | undefined, base: string): Converted {
  if (unit?.kind === "foreign") return { value, code: unit.code, confidence: 0.95 };
  if (!unit) return { value, code: base, confidence: 0.6 };
  if (unit.kind === "toman") {
    if (base === "IRT") return { value, code: base, confidence: 0.95 };
    if (base === "IRR") return { value: ratMul(value, { n: 10n, d: 1n }), code: base, confidence: 0.95 };
  }
  if (unit.kind === "rial") {
    if (base === "IRR") return { value, code: base, confidence: 0.95 };
    if (base === "IRT") return { value: ratMul(value, { n: 1n, d: 10n }), code: base, confidence: 0.9 };
  }
  if (unit.kind === "dinar" && base === "IQD") return { value, code: base, confidence: 0.95 };
  // the unit does not belong to this tenant's currency: keep the number, flag it
  return { value, code: base, confidence: 0.5 };
}

export function parseVoice(input: string, ctx: VoiceContext): VoiceFields {
  const out: VoiceFields = {};
  const folded = takeDate(foldText(input), ctx.today);
  if (folded.date) out.date = folded.date;
  const tokens = tokenize(folded.text);
  const used = new Array<boolean>(tokens.length).fill(false);
  // numbers inside a reference («فاکتور ۱۲») stay in the description and are never read as money
  const protectedTokens = new Array<boolean>(tokens.length).fill(false);
  tokens.forEach((t, i) => (used[i] = t === DATE_MARK));
  const free = (i: number) => i >= 0 && i < tokens.length && !used[i] && !protectedTokens[i];

  // kind: the first keyword wins
  const kindAt = tokens.findIndex((t) => KIND_BY_WORD.has(t));
  let kind: VoiceKind | undefined;
  if (kindAt >= 0) {
    kind = KIND_BY_WORD.get(at(tokens, kindAt));
    used[kindAt] = true;
    if (kind) out.kind = { value: kind, confidence: 0.95 };
  }

  // references: «فاکتور ۱۲», «شماره 4471»
  for (let i = 0; i < tokens.length; i += 1) {
    if (!REF_WORDS.has(at(tokens, i)) || used[i]) continue;
    let j = i + 1;
    while (j < tokens.length && REF_SKIP.has(at(tokens, j))) j += 1;
    const run = j < tokens.length ? readNumber(tokens, j) : null;
    if (!run) continue;
    for (let k = i; k <= run.to; k += 1) protectedTokens[k] = true;
    i = run.to;
  }

  // rate: «نرخ ۶۰۰۰۰ تومان»
  const rateAt = tokens.findIndex((t, i) => RATE_WORDS.has(t) && free(i));
  let rateRaw: { value: Rat; unit?: Unit } | undefined;
  if (rateAt >= 0) {
    let j = rateAt + 1;
    while (
      j < tokens.length &&
      j <= rateAt + 4 &&
      !isNumberToken(at(tokens, j)) &&
      (RATE_FILLER.has(at(tokens, j)) || UNIT_WORDS[at(tokens, j)])
    )
      j += 1;
    const run = j < tokens.length && free(j) ? readNumber(tokens, j) : null;
    if (run) {
      const unitTok = at(tokens, run.to + 1);
      const unit = unitTok ? UNIT_WORDS[unitTok] : undefined;
      rateRaw = { value: run.value, unit: unit && unit.kind !== "foreign" ? unit : undefined };
      for (let k = rateAt; k <= run.to + (rateRaw.unit ? 1 : 0); k += 1) used[k] = true;
    }
  }

  // amount: the number run next to a money word wins; otherwise the first run
  const runs: { run: NonNullable<ReturnType<typeof readNumber>>; unit?: Unit; unitAt: number }[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (!free(i) || !isNumberToken(at(tokens, i))) continue;
    const run = readNumber(tokens, i);
    if (!run) continue;
    let ok = true;
    for (let k = run.from; k <= run.to; k += 1) if (!free(k)) ok = false;
    if (ok && run.value.n > 0n) {
      const after = free(run.to + 1) ? UNIT_WORDS[at(tokens, run.to + 1)] : undefined;
      const beforeTok =
        run.from > 0 && free(run.from - 1) && SYMBOLS.has(at(tokens, run.from - 1)) ? at(tokens, run.from - 1) : "";
      const unit = after ?? (beforeTok ? UNIT_WORDS[beforeTok] : undefined);
      runs.push({ run, unit, unitAt: after ? run.to + 1 : beforeTok ? run.from - 1 : -1 });
    }
    i = run.to;
  }
  const chosen = runs.find((r) => r.unit) ?? runs[0];
  if (chosen) {
    const conv = toBase(chosen.run.value, chosen.unit, ctx.base);
    const lone = runs.length === 1;
    out.amount = {
      value: { minor: ratToMinor(conv.value, scaleOf(conv.code)).toString(), unit: conv.code },
      confidence: Math.max(0.3, conv.confidence - (lone ? 0 : 0.1)),
    };
    for (let k = chosen.run.from; k <= chosen.run.to; k += 1) used[k] = true;
    if (chosen.unitAt >= 0) used[chosen.unitAt] = true;
    tokens.forEach((t, k) => {
      if (t === "مبلغ" || t === "amount") used[k] = true;
    });
  }
  if (rateRaw) {
    const conv = toBase(rateRaw.value, rateRaw.unit, ctx.base);
    out.rate = { value: ratToDecimal(conv.value, 4), confidence: rateRaw.unit ? 0.9 : 0.7 };
  }

  // party: after «از» (receipt) or «به» (payment); either one when the kind is unknown
  const wantFrom = kind !== "payment";
  const wantTo = kind !== "receipt";
  const partyAt = tokens.findIndex(
    (t, i) => free(i) && ((wantFrom && FROM_WORDS.has(t)) || (wantTo && TO_WORDS.has(t))),
  );
  if (partyAt >= 0) {
    const names: string[] = [];
    let j = partyAt + 1;
    while (
      j < tokens.length &&
      names.length < 4 &&
      free(j) &&
      !isNumberToken(at(tokens, j)) &&
      !UNIT_WORDS[at(tokens, j)] &&
      !STOP_WORDS.has(at(tokens, j)) &&
      !KIND_BY_WORD.has(at(tokens, j)) &&
      !REF_WORDS.has(at(tokens, j)) &&
      !RATE_WORDS.has(at(tokens, j)) &&
      !FROM_WORDS.has(at(tokens, j)) &&
      !TO_WORDS.has(at(tokens, j)) &&
      at(tokens, j) !== "و"
    ) {
      names.push(at(tokens, j));
      j += 1;
    }
    if (names.length) {
      const core = names.filter((n) => !HONORIFICS.has(n));
      out.party = {
        value: { name: names.join(" "), query: (core.length ? core : names).join(" ") },
        confidence: core.length >= 2 ? 0.8 : 0.6,
      };
      for (let k = partyAt; k < j; k += 1) used[k] = true;
    }
  }

  // description: whatever is left
  const rest = tokens.filter((_, i) => !used[i]);
  while (rest.length && rest[0] === "و") rest.shift();
  while (rest.length && rest[rest.length - 1] === "و") rest.pop();
  if (rest.length) out.description = { value: rest.join(" "), confidence: 0.8 };
  return out;
}

/** Decimal text of a minor-unit amount in its unit's own scale (for the review form). */
export function minorToText(minor: string, unit: string): string {
  const scale = scaleOf(unit);
  const digits = minor.padStart(scale + 1, "0");
  return scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
}

/** The text a person typed in the review form back to integer minor units; null when it is not a plain amount. */
export function textToMinor(text: string, unit: string): string | null {
  const r = ratFromDecimal(text.trim().replace(/,/g, ""));
  return r ? ratToMinor(r, scaleOf(unit)).toString() : null;
}
