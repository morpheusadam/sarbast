import { type FastOptions, parseFastNumber, shiftDecimal } from "./input-expr";
import { type DateCalendar, displayToIso, foldDigits, gregorianToJalali, type YMD } from "./calendar";

/**
 * Forgiving parsers for typed input. Plain typing is never reinterpreted: every
 * rule below only maps text that could not otherwise be a valid value.
 * Output numbers are plain ASCII strings ("-1234.5") so the exact-decimal layer
 * can take them unchanged.
 */

// Real unit words only. "k" is a multiplier (10k = 10 000), never a unit: it is read by the
// spreadsheet-style option, and without it "10k" is refused instead of silently turning into 10.
const UNIT_WORDS = /(ریال|تومان|گرم|عیار|gr|g|rial|toman|gram|grams)$/i;
const TOMAN_WORDS = /^(تومان|toman)$/i;
const RIAL_WORDS = /^(ریال|rial)$/i;

const ZERO_WIDTH = /\u200c|\u200d|\u200e|\u200f|\u00a0|\u202f|\u2009|\s/g;

/** Persian/Arabic digits to ASCII; Arabic-Indic punctuation to ASCII. */
export function foldNumberText(text: string): string {
  return foldDigits(text).replace(/٫/g, ".").replace(/٬|،/g, ",");
}

/** Arabic yeh/kaf to the Persian letters, so "علي" and "علی" are one name. */
export function normalizePersianText(text: string): string {
  return text.replace(/ي/g, "ی").replace(/ك/g, "ک");
}

export interface NumberParseOptions {
  /** Brackets mean a negative number. Only where the field accepts negatives. */
  signed?: boolean;
  /** "." (default) or "," (Turkish). The other one is the thousands mark. */
  decimalMark?: "." | ",";
  /** Rate fields: a trailing % is dropped. */
  percent?: boolean;
  /** Spreadsheet-style input (Settings): k/m/b, 1e3, `*` = 000, `=formula`. Unset = off. */
  fast?: FastOptions;
  /** The unit this field stores. A typed "5000 تومان" in a rial field becomes 50000 (and back). */
  fieldUnit?: "rial" | "toman";
}

export interface NumberParse {
  /** ASCII decimal string, or "" when empty/unparseable. */
  value: string;
  ok: boolean;
  /** Unit word that was stripped ("گرم", "تومان"), if any. */
  unit?: string;
  /** True when brackets were turned into a minus sign. */
  bracketed?: boolean;
  /** True when a typed rial/toman unit word changed the value to the field's unit. */
  converted?: boolean;
}

/** "1,234.50" "۱٬۲۳۴٫۵" "(500)" "12/5" "1 234 گرم" -> exact ASCII decimal. */
export function parseNumber(text: string, opts: NumberParseOptions = {}): NumberParse {
  const mark = opts.decimalMark ?? ".";
  let s = foldNumberText(text).replace(ZERO_WIDTH, "");
  if (s === "") return { value: "", ok: true };
  if (opts.fast) {
    if (opts.fast.zeros && !s.startsWith("=")) s = s.replace(/\*/g, "000");
    const fr = parseFastNumber(s, opts.fast, mark);
    if (fr === "bad") return { value: "", ok: false };
    if (fr) {
      if (fr.value.startsWith("-") && !opts.signed) return { value: "", ok: false };
      return { value: fr.value, ok: true };
    }
  }
  let unit: string | undefined;
  const um = s.match(UNIT_WORDS);
  if (um && /\d/.test(s)) {
    unit = um[0];
    s = s.slice(0, s.length - unit.length);
  }
  if (opts.percent) s = s.replace(/%$/, "");
  let negative = false;
  let bracketed = false;
  if (opts.signed && /^\(.*\)$/.test(s)) {
    negative = true;
    bracketed = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-") || s.startsWith("−")) {
    if (opts.signed || bracketed) negative = !bracketed;
    else return { value: "", ok: false };
    s = s.slice(1);
  } else if (s.startsWith("+")) s = s.slice(1);
  // "/" is a decimal separator (10/2 style) only in numbers.
  s = s.replace(/\//g, mark);
  const thousands = mark === "." ? "," : ".";
  // A thousands mark after the decimal mark ("1.234,56" in a "." field) is not a number: it used
  // to be read as 1.23456. Refused, so the text stays and the field shows the error.
  if (s.includes(mark) && s.lastIndexOf(thousands) > s.indexOf(mark)) return { value: "", ok: false };
  s = s.split(thousands).join("");
  if (mark === ",") s = s.replace(",", ".");
  if (!/^\d*\.?\d*$/.test(s) || !/\d/.test(s)) return { value: "", ok: false };
  if (s.startsWith(".")) s = `0${s}`;
  if (s.endsWith(".")) s = s.slice(0, -1);
  const intPart = s.split(".")[0] ?? "";
  const rest = s.slice(intPart.length);
  const trimmed = intPart.replace(/^0+(?=\d)/, "");
  const out = `${trimmed}${rest}`;
  const isZero = /^0*\.?0*$/.test(out);
  let value = negative && !isZero ? `-${out}` : out;
  let converted: boolean | undefined;
  if (unit && opts.fieldUnit) {
    const places =
      TOMAN_WORDS.test(unit) && opts.fieldUnit === "rial" ? 1 : RIAL_WORDS.test(unit) && opts.fieldUnit === "toman" ? -1 : 0;
    if (places !== 0) {
      value = shiftDecimal(value, places);
      converted = true;
    }
  }
  return { value, ok: true, unit, bracketed: bracketed || undefined, converted };
}

/** Insert grouping commas in the integer part only; the fraction stays as typed. */
export function groupInteger(plain: string, sep = ","): string {
  const m = plain.match(/^(-?)(\d+)(.*)$/);
  if (!m) return plain;
  const grouped = (m[2] ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  return `${m[1]}${grouped}${m[3]}`;
}

/**
 * Live text while typing: keeps a trailing "." and trailing zeros, groups the
 * integer part. Returns the shown text and the plain ASCII value.
 */
export function liveNumber(text: string, opts: NumberParseOptions = {}): { shown: string; plain: string } {
  const mark = opts.decimalMark ?? ".";
  const raw = foldNumberText(text).replace(ZERO_WIDTH, "");
  if (mark === ",") {
    // Comma-decimal languages: "." may group thousands or be a decimal point, so the
    // text is only digit-folded here and the app's own decimal parser reads it.
    const kept = raw.replace(/\//g, ",").replace(/[^\d.,-]/g, "");
    const neg = opts.signed && kept.startsWith("-");
    const body = kept.replace(/-/g, "");
    const comma = body.indexOf(",");
    const fixed = comma >= 0 ? body.slice(0, comma + 1) + body.slice(comma + 1).replace(/,/g, "") : body;
    const out = `${neg ? "-" : ""}${fixed}`;
    return { shown: out, plain: out };
  }
  let s = raw.replace(/\//g, ".").split(",").join("");
  const neg = opts.signed && s.startsWith("-");
  s = s.replace(/[^\d.]/g, "");
  const dot = s.indexOf(".");
  if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, "");
  const plain = `${neg ? "-" : ""}${s}`;
  return { shown: groupInteger(plain), plain };
}

const AYAR_KNOWN = [18, 21, 22, 24];

/** Ayar: "18", "750", "۷۵۰", "18k", "18 عیار" -> normalised "18"/"750"; null if not understood. */
export function parseAyar(text: string, allowed: readonly string[] = []): string | null {
  const s = foldNumberText(text).replace(ZERO_WIDTH, "").replace(/(عیار|k|kt|karat|ayar)$/i, "");
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  const cand = n >= 100 ? String(n) : AYAR_KNOWN.includes(n) || n <= 24 ? String(n) : null;
  if (cand === null) return null;
  if (allowed.length && !allowed.includes(cand)) return null;
  return cand;
}

export interface DateParseContext {
  calendar: DateCalendar;
  /** Today as ISO yyyy-mm-dd. */
  todayIso: string;
  /** The working date as ISO; "2" means day 2 of its month. */
  workingIso?: string;
}

export type DateParse = { ok: true; iso: string; short: boolean } | { ok: false; reason: "empty" | "invalid" };

function partsOf(iso: string, calendar: DateCalendar): YMD | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number];
  if (calendar === "gregorian") return { y, m: mo, d };
  const j = gregorianToJalali(y, mo, d);
  return { y: j.y, m: j.m, d: j.d };
}

/** Short forms: "2", "10/2", "05/10/2", "1405/10/2", "14051002", "051002", "t", "+1", "-1". */
export function parseDateTyped(text: string, ctx: DateParseContext): DateParse {
  const s = foldDigits(text).trim();
  if (s === "") return { ok: false, reason: "empty" };
  if (/^(t|today|امروز)$/i.test(s)) return { ok: true, iso: ctx.todayIso, short: true };
  const rel = /^([+-])(\d{1,4})$/.exec(s);
  if (rel) {
    // "+1" / "-3": days from the working date, counted on the UTC calendar so no time zone can shift it
    const [yy, mm, dd] = (ctx.workingIso ?? ctx.todayIso).split("-").map(Number) as [number, number, number];
    const shifted = new Date(Date.UTC(yy, mm - 1, dd + (rel[1] === "-" ? -1 : 1) * Number(rel[2])));
    return { ok: true, iso: shifted.toISOString().slice(0, 10) as typeof ctx.todayIso, short: true };
  }
  const base = partsOf(ctx.workingIso ?? ctx.todayIso, ctx.calendar) ?? partsOf(ctx.todayIso, ctx.calendar);
  if (!base) return { ok: false, reason: "invalid" };
  const jalali = ctx.calendar === "jalali";
  const lo = jalali ? 1300 : 1900;
  const hi = jalali ? 1500 : 2100;
  const fullYear = (y: string): number => (y.length >= 4 ? Number(y) : (jalali ? 1400 : 2000) + Number(y));
  let y: number;
  let m: number;
  let d: number;
  let short = true;
  if (/^\d{1,2}$/.test(s)) {
    ({ y, m } = base);
    d = Number(s);
  } else if (/^\d{6}$/.test(s)) {
    y = fullYear(s.slice(0, 2));
    m = Number(s.slice(2, 4));
    d = Number(s.slice(4, 6));
  } else if (/^\d{8}$/.test(s)) {
    y = Number(s.slice(0, 4));
    m = Number(s.slice(4, 6));
    d = Number(s.slice(6, 8));
    short = false;
  } else {
    const p = s.split(/[/\-. ]+/).filter(Boolean);
    if (p.length === 2 && p.every((x) => /^\d{1,2}$/.test(x))) {
      y = base.y; // the same year the bare day "2" uses: the working date's
      m = Number(p[0]);
      d = Number(p[1]);
    } else if (p.length === 3 && p.every((x) => /^\d+$/.test(x))) {
      // A one-digit gregorian year ("5/12/26" is day/month/year to most people) is not guessed as 2005.
      if (!jalali && (p[0] ?? "").length === 1) return { ok: false, reason: "invalid" };
      y = fullYear(p[0] ?? "");
      m = Number(p[1]);
      d = Number(p[2]);
      short = (p[0] ?? "").length < 4 || (p[1] ?? "").length < 2 || (p[2] ?? "").length < 2;
    } else return { ok: false, reason: "invalid" };
  }
  if (y < lo || y > hi) return { ok: false, reason: "invalid" };
  const iso = displayToIso(`${y}/${m}/${d}`, ctx.calendar);
  return iso ? { ok: true, iso, short } : { ok: false, reason: "invalid" };
}
