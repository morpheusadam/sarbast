/**
 * Spoken numbers to exact amounts. Persian first, with basic English, Arabic and Sorani words.
 * Everything is BigInt fractions: there is no floating point anywhere, so «۲.۵ میلیون» is exactly 2 500 000.
 */

export interface Rat {
  n: bigint;
  d: bigint;
}

const ZERO: Rat = { n: 0n, d: 1n };
const rat = (n: bigint | number, d: bigint | number = 1n): Rat => ({ n: BigInt(n), d: BigInt(d) });
const add = (a: Rat, b: Rat): Rat => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const mul = (a: Rat, b: Rat): Rat => ({ n: a.n * b.n, d: a.d * b.d });
const isZero = (a: Rat) => a.n === 0n;

export const ratMul = mul;

/** `"2.5"` to 5/2. Anything that is not digits with one optional dot gives null. */
/** Safe token access (the project forbids unchecked indexing). */
export function at(items: readonly string[], index: number): string {
  return items[index] ?? "";
}

export function ratFromDecimal(text: string): Rat | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return null;
  const frac = m[2] ?? "";
  return { n: BigInt(m[1] + frac), d: 10n ** BigInt(frac.length) };
}

/** Rounds half up to a whole number of 10^-scale units (the integer minor units of a currency). */
export function ratToMinor(r: Rat, scale: number): bigint {
  const num = r.n * 10n ** BigInt(scale);
  return (num * 2n + r.d) / (r.d * 2n);
}

/** Decimal text with at most `places` digits, trailing zeros dropped. */
export function ratToDecimal(r: Rat, places: number): string {
  const minor = ratToMinor(r, places)
    .toString()
    .padStart(places + 1, "0");
  if (places === 0) return minor;
  const text = `${minor.slice(0, -places)}.${minor.slice(-places)}`;
  return text.replace(/\.?0+$/, "");
}

const UNITS: Record<string, number> = {
  // fa
  صفر: 0,
  یک: 1,
  یه: 1,
  دو: 2,
  سه: 3,
  چهار: 4,
  پنج: 5,
  شش: 6,
  شیش: 6,
  هفت: 7,
  هشت: 8,
  نه: 9,
  ده: 10,
  یازده: 11,
  دوازده: 12,
  سیزده: 13,
  چهارده: 14,
  چارده: 14,
  پانزده: 15,
  پونزده: 15,
  شانزده: 16,
  شونزده: 16,
  هفده: 17,
  هجده: 18,
  نوزده: 19,
  بیست: 20,
  سی: 30,
  چهل: 40,
  پنجاه: 50,
  شصت: 60,
  هفتاد: 70,
  هشتاد: 80,
  نود: 90,
  دویست: 200,
  سیصد: 300,
  چهارصد: 400,
  پانصد: 500,
  پانسد: 500,
  ششصد: 600,
  شیشصد: 600,
  هفتصد: 700,
  هشتصد: 800,
  نهصد: 900,
  // en
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  // ar
  واحد: 1,
  اثنان: 2,
  اثنين: 2,
  ثلاثة: 3,
  اربعة: 4,
  أربعة: 4,
  خمسة: 5,
  ستة: 6,
  سبعة: 7,
  ثمانية: 8,
  تسعة: 9,
  عشرة: 10,
  عشرين: 20,
  ثلاثين: 30,
  اربعين: 40,
  أربعين: 40,
  خمسين: 50,
  ستين: 60,
  سبعين: 70,
  ثمانين: 80,
  تسعين: 90,
  مائتان: 200,
  ثلاثمائة: 300, // ckb (Sorani)
  یەک: 1,
  دوو: 2,
  سێ: 3,
  چوار: 4,
  پێنج: 5,
  شەش: 6,
  حەوت: 7,
  هەشت: 8,
  نۆ: 9,
  دە: 10,
  چل: 40,
  پەنجا: 50,
  شەست: 60,
  حەفتا: 70,
  هەشتا: 80,
  نەوەد: 90,
};

/** «صد» is added in Persian («صد و بیست» = 120); «hundred» multiplies in English («two hundred»). */
const HUNDRED_ADD = new Set(["صد", "سد", "سەد", "مائة", "مئة", "مائه"]);
const HUNDRED_MUL = new Set(["hundred"]);

const SCALES: Record<string, bigint> = {
  هزار: 1000n,
  هەزار: 1000n,
  ألف: 1000n,
  الف: 1000n,
  thousand: 1000n,
  میلیون: 1000000n,
  ملیون: 1000000n,
  ملیۆن: 1000000n,
  million: 1000000n,
  میلیارد: 1000000000n,
  ملیارد: 1000000000n,
  مليار: 1000000000n,
  ملیار: 1000000000n,
  billion: 1000000000n,
};

const HALF = new Set(["نیم", "نصف", "نیو", "half"]);
const JOINERS = new Set(["و", "and", "وە"]);

export interface Run {
  /** First and last token index of the number (the joiner before a following number is inside). */
  from: number;
  to: number;
  value: Rat;
}

const isDigits = (t: string) => /^\d+(\.\d+)?$/.test(t);

/** Does this token start or continue a number (a digit string or a number word)? */
export function isNumberToken(t: string): boolean {
  return isDigits(t) || t in UNITS || t in SCALES || HUNDRED_ADD.has(t) || HUNDRED_MUL.has(t) || HALF.has(t);
}

/**
 * Reads one number starting at `start`. Returns null when the token there is not a number.
 * «دو میلیون و پانصد هزار» = 2 500 000, «دو و نیم میلیون» = 2.5 million, «۲.۵ میلیون» = 2 500 000.
 */
export function readNumber(tokens: readonly string[], start: number): Run | null {
  let total = ZERO;
  let current = ZERO;
  let sawCurrent = false;
  let lastScale = 0n;
  let any = false;
  let i = start;
  let end = start;
  while (i < tokens.length) {
    const t = at(tokens, i);
    if (JOINERS.has(t) && any) {
      // a joiner only belongs to the number when another number part follows
      if (i + 1 < tokens.length && isNumberToken(at(tokens, i + 1))) {
        i += 1;
        continue;
      }
      break;
    }
    if (isDigits(t)) {
      // two digit strings in a row are two numbers (e.g. «12 500» is not 12 500 here)
      if (sawCurrent && /^\d/.test(t) && isDigits(at(tokens, i - 1))) break;
      current = add(current, ratFromDecimal(t) ?? ZERO);
      sawCurrent = true;
    } else if (t in UNITS) {
      const prevWasWord = sawCurrent && !isDigits(at(tokens, i - 1));
      // «بیست سه» style without a joiner still adds; two words that would overlap (دو سه) start a new number
      if (prevWasWord && current.d === 1n && current.n % 10n !== 0n && (UNITS[t] ?? 0) < 10) break;
      current = add(current, rat(UNITS[t] ?? 0));
      sawCurrent = true;
    } else if (HUNDRED_ADD.has(t)) {
      current = add(current, rat(100));
      sawCurrent = true;
    } else if (HUNDRED_MUL.has(t)) {
      const base = sawCurrent && !isZero(current) ? current : rat(1);
      current = mul(base, rat(100));
      sawCurrent = true;
    } else if (HALF.has(t)) {
      // «یک میلیون و نیم» is half of the last scale, «دو و نیم میلیون» is 2.5 before the scale
      current = !sawCurrent && lastScale > 0n ? rat(lastScale, 2) : add(current, rat(1, 2));
      sawCurrent = true;
    } else if (t in SCALES) {
      const s = SCALES[t] ?? 1n;
      if (!sawCurrent && isZero(total)) {
        total = rat(s);
        lastScale = s;
      } else if (!sawCurrent && s > lastScale) {
        // «دو هزار میلیون»: a bigger scale after a finished group multiplies the whole group
        total = mul(total, rat(s));
        lastScale = s;
      } else {
        total = add(total, mul(sawCurrent ? current : rat(1), rat(s)));
        lastScale = s;
      }
      current = ZERO;
      sawCurrent = false;
    } else {
      break;
    }
    any = true;
    end = i;
    i += 1;
  }
  if (!any) return null;
  return { from: start, to: end, value: add(total, current) };
}
