import { BANKS } from "./banks";
import { normalizeSlipText } from "./normalize";

export type SlipUnit = "rial" | "toman";
export interface SlipField<T> {
  value: T;
  /** 0..1; green >= 0.9, amber 0.7..0.9, red below. */
  confidence: number;
}
export interface SlipFields {
  amount?: SlipField<{ digits: string; unit: SlipUnit }>;
  /** Jalali, `YYYY/MM/DD`. */
  date?: SlipField<string>;
  /** `HH:MM`. */
  time?: SlipField<string>;
  ref?: SlipField<string>;
  /** Last four digits only; the rest is never kept. */
  card?: SlipField<string[]>;
  /** Bank code from `BANKS`. */
  bank?: SlipField<string>;
  payer?: SlipField<string>;
  payee?: SlipField<string>;
  /** A bank message says which way the money went; a payment slip usually does not. */
  direction?: SlipField<"in" | "out">;
}

export const confidenceLevel = (c: number): "high" | "mid" | "low" => (c >= 0.9 ? "high" : c >= 0.7 ? "mid" : "low");

const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
const p2 = (n: number | string) => String(n).padStart(2, "0");

function validJalali(y: number, m: number, d: number): boolean {
  if (y < 1300 || y > 1500 || m < 1 || m > 12 || d < 1) return false;
  return d <= (m <= 6 ? 31 : 30);
}

function parseDate(text: string): SlipField<string> | undefined {
  const std = /(1[345]\d{2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?!\d)/.exec(text);
  if (std && validJalali(+std[1]!, +std[2]!, +std[3]!))
    return { value: `${std[1]}/${p2(std[2]!)}/${p2(std[3]!)}`, confidence: 0.93 };
  const rev = /(?<!\d)(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(1[345]\d{2})(?!\d)/.exec(text);
  if (rev && validJalali(+rev[3]!, +rev[2]!, +rev[1]!))
    return { value: `${rev[3]}/${p2(rev[2]!)}/${p2(rev[1]!)}`, confidence: 0.8 };
  const named = new RegExp(`(?<!\\d)(\\d{1,2})\\s*(${MONTHS.join("|")})\\s*(?:ماه)?\\s*(1[345]\\d{2})`).exec(text);
  if (named) {
    const m = MONTHS.indexOf(named[2]!) + 1;
    if (validJalali(+named[3]!, m, +named[1]!))
      return { value: `${named[3]}/${p2(m)}/${p2(named[1]!)}`, confidence: 0.88 };
  }
  return undefined;
}

/** The short date of an Iranian bank message, `05/10/07-12:30`. */
function parseShortDate(text: string): SlipField<string> | undefined {
  const m = /(?<![\d/])(0\d)\/(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(text);
  if (!m || !validJalali(1400 + +m[1]!, +m[2]!, +m[3]!)) return undefined;
  return { value: `14${m[1]}/${p2(m[2]!)}/${p2(m[3]!)}`, confidence: 0.85 };
}

function parseDirection(text: string): SlipField<"in" | "out"> | undefined {
  const into = /واریز|افزایش|deposit|credit/i.test(text) || /\d\s*\+|\+\s*\d/.test(text);
  const out = /برداشت|کاهش|خرید|withdraw|debit/i.test(text) || /\d\s*-(?!\d)|(?<![\d/])-\s*\d/.test(text);
  return into === out ? undefined : { value: into ? "in" : "out", confidence: 0.9 };
}

function parseTime(text: string): SlipField<string> | undefined {
  const m = /(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?![\d:])/.exec(text);
  return m ? { value: `${p2(m[1]!)}:${m[2]}`, confidence: 0.9 } : undefined;
}

const AMOUNT_KW = /مبلغ|amount|مقدار|total|جمع|وجه|واریز|برداشت|انتقال|خرید/i;
const NOT_AMOUNT = /کارمزد|fee|موجودی|balance|مانده/i;
const REF_LINE = /پیگیری|رهگیری|tracking|trace|مرجع|ارجاع|reference|\bref\b|rrn|شناسه|شماره\s*تراکنش|transaction/i;

function parseAmount(lines: string[], whole: string): SlipField<{ digits: string; unit: SlipUnit }> | undefined {
  let best: { digits: string; score: number; line: number } | undefined;
  lines.forEach((line, i) => {
    if (REF_LINE.test(line) && !AMOUNT_KW.test(line)) return;
    const prev = lines[i - 1] ?? "";
    const re = /(?<![\d/.-]|\d:)(\d{1,3}(?:[,.]\d{3})+|\d{3,13})(?![\d/:]|\.\d)/g;
    for (const m of line.matchAll(re)) {
      const digits = m[1]!.replace(/[,.]/g, "");
      if (digits.length > 13 || /^0/.test(digits)) continue;
      let score = 0;
      if (AMOUNT_KW.test(line)) score += 3;
      else if (AMOUNT_KW.test(prev) && !NOT_AMOUNT.test(prev)) score += 2;
      if (/ریال|تومان|تومن|rial|toman|irr/i.test(line)) score += 1;
      if (/[,.]/.test(m[1]!)) score += 1;
      if (NOT_AMOUNT.test(line) || (NOT_AMOUNT.test(prev) && !AMOUNT_KW.test(line))) score -= 5;
      if (!best || score > best.score) best = { digits, score, line: i };
    }
  });
  if (!best || best.score < 1) return undefined;
  const around = `${lines[best.line] ?? ""} ${lines[best.line + 1] ?? ""}`;
  const toman = /تومان|تومن|toman/i.test(around) || (/تومان|تومن|toman/i.test(whole) && !/ریال|rial|irr/i.test(whole));
  const unitSeen = /ریال|rial|irr|تومان|تومن|toman/i.test(whole);
  let confidence = best.score >= 4 ? 0.93 : best.score === 3 ? 0.9 : best.score === 2 ? 0.76 : 0.55;
  if (!unitSeen) confidence = Math.min(confidence, 0.72);
  return { value: { digits: best.digits, unit: toman ? "toman" : "rial" }, confidence };
}

function parseRef(lines: string[]): SlipField<string> | undefined {
  const tiers: [RegExp, number][] = [
    [/پیگیری|رهگیری|tracking|trace/i, 0.93],
    [/مرجع|ارجاع|reference|\bref\b|rrn|شناسه|شماره\s*تراکنش|transaction/i, 0.85],
  ];
  const token = /(?<![A-Za-z0-9])(?=[A-Za-z0-9]*\d{5})[A-Za-z0-9]{6,26}(?![A-Za-z0-9])/;
  for (const [label, base] of tiers) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (!label.test(line)) continue;
      const same = token.exec(line.replace(/\d{4}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{1,2}/g, " "));
      if (same) return { value: same[0], confidence: base };
      const next = token.exec(lines[i + 1] ?? "");
      if (next && !REF_LINE.test(lines[i + 1] ?? "")) return { value: next[0], confidence: base - 0.08 };
    }
  }
  return undefined;
}

interface Card {
  last4: string;
  first6?: string;
}
function parseCards(text: string): Card[] {
  const out: Card[] = [];
  const re = /(?<![\d*])((?:[\d*xX•●·]{4}[\s\-–]*){3}[\d*xX•●·]{4})(?![\d*])/g;
  for (const m of text.matchAll(re)) {
    const raw = m[1]!.replace(/[\s\-–]/g, "");
    const digitsOnly = (s: string) => /^\d{4}$/.test(s);
    const head = raw.slice(0, 4);
    const tail = raw.slice(-4);
    if (!digitsOnly(tail) && !digitsOnly(head)) continue;
    // A masked card keeps its last 4 visible; a reversed OCR order keeps them first.
    const last4 = digitsOnly(tail) ? tail : head;
    const first6 = digitsOnly(tail) && /^\d{6}/.test(raw) ? raw.slice(0, 6) : undefined;
    if (!out.some((c) => c.last4 === last4)) out.push({ last4, first6 });
  }
  return out.slice(0, 2);
}

function parseBank(text: string, cards: Card[]): SlipField<string> | undefined {
  for (const b of BANKS) {
    if (b.keys.some((k) => new RegExp(k, "i").test(text))) return { value: b.code, confidence: 0.9 };
  }
  for (const c of cards) {
    const hit = c.first6 ? BANKS.find((b) => b.bins.includes(c.first6!)) : undefined;
    if (hit) return { value: hit.code, confidence: 0.8 };
  }
  return undefined;
}

const NAME = /[؀-ۿA-Za-z][؀-ۿA-Za-z .'-]{1,60}/;
const PAYEE_LABEL =
  /(?:دریافت\s*کننده|گیرنده|صاحب\s*(?:حساب|کارت)\s*مقصد|نام\s*مقصد|به\s*نام|beneficiary|receiver|recipient)\s*[:：]?/i;
const PAYER_LABEL = /(?:پرداخت\s*کننده|واریز\s*کننده|فرستنده|نام\s*مبدا|از\s*طرف|payer|sender)\s*[:：]?/i;
const ANY_LABEL = /[:：]\s*$|^(?:مبلغ|تاریخ|ساعت|پیگیری|شماره)/;

function parseName(lines: string[], label: RegExp): SlipField<string> | undefined {
  for (let i = 0; i < lines.length; i++) {
    const m = label.exec(lines[i]!);
    if (!m) continue;
    const rest = lines[i]!.slice(m.index + m[0].length).trim();
    const same = NAME.exec(rest);
    if (same && !/\d/.test(rest)) return { value: same[0].trim(), confidence: 0.8 };
    const next = (lines[i + 1] ?? "").trim();
    if (next && !/\d/.test(next) && !ANY_LABEL.test(next) && !PAYEE_LABEL.test(next) && !PAYER_LABEL.test(next)) {
      const n = NAME.exec(next);
      if (n) return { value: n[0].trim(), confidence: 0.65 };
    }
  }
  return undefined;
}

/** Turns the text a slip OCR produced into suggested fields. Pure; nothing is stored. */
export function parseSlip(raw: string): SlipFields {
  const text = normalizeSlipText(raw);
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const cards = parseCards(text);
  const out: SlipFields = {};
  const amount = parseAmount(lines, text);
  if (amount) out.amount = amount;
  const date = parseDate(text) ?? parseShortDate(text);
  if (date) out.date = date;
  const direction = parseDirection(text);
  if (direction) out.direction = direction;
  const time = parseTime(text);
  if (time) out.time = time;
  const ref = parseRef(lines);
  if (ref) out.ref = ref;
  if (cards.length > 0) out.card = { value: cards.map((c) => c.last4), confidence: 0.9 };
  const bank = parseBank(text, cards);
  if (bank) out.bank = bank;
  const payer = parseName(lines, PAYER_LABEL);
  if (payer) out.payer = payer;
  const payee = parseName(lines, PAYEE_LABEL);
  if (payee) out.payee = payee;
  return out;
}

/** The earlier document that already carries this tracking number, if any. */
export function findDuplicateRef<T extends { reference: string }>(ref: string, docs: readonly T[]): T | undefined {
  const norm = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
  const key = norm(ref);
  return key.length < 4 ? undefined : docs.find((d) => norm(d.reference) === key);
}
