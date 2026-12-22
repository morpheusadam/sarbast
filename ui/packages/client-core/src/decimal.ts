/**
 * Exact decimal arithmetic on strings (IntStr / DecStr), built on BigInt.
 * Screens and the mock backend use this for every money, weight and quantity
 * calculation; JavaScript numbers are never used for amounts.
 */

interface Scaled {
  value: bigint;
  scale: number;
}

function parse(text: string): Scaled {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m) throw new TypeError(`Not a decimal string: ${text}`);
  const [, sign = "", int = "0", frac = ""] = m;
  const value = BigInt(`${int}${frac}` || "0");
  return { value: sign ? -value : value, scale: frac.length };
}

function rescale(n: Scaled, scale: number): bigint {
  return n.value * 10n ** BigInt(scale - n.scale);
}

function format(value: bigint, scale: number): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(scale + 1, "0");
  const body = scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return negative && value !== 0n ? `-${body}` : body;
}

/** Divide by 10^drop, rounding half away from zero. */
function roundDrop(value: bigint, drop: number): bigint {
  if (drop <= 0) return value * 10n ** BigInt(-drop);
  const div = 10n ** BigInt(drop);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  let q = abs / div;
  if ((abs % div) * 2n >= div) q += 1n;
  return negative ? -q : q;
}

/** True when `text` is a valid decimal string (optional minus, optional fraction). */
export function isDecimal(text: string): boolean {
  return /^-?\d+(\.\d+)?$/.test(text.trim());
}

/**
 * A plain decimal as an integer count of 10^-`scale` units, exactly: `null` when the
 * text is not a decimal or has a non-zero digit beyond `scale` places (never rounded;
 * trailing zeros past the unit are fine: "10.500" is 1050 cents).
 */
export function decToMinorExact(dec: string, scale: number): string | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(dec.trim());
  if (!m) return null;
  const [, sign = "", int = "0", frac = ""] = m;
  if (/[1-9]/.test(frac.slice(scale))) return null;
  const value = BigInt(`${int}${frac.slice(0, scale).padEnd(scale, "0")}`);
  return value === 0n ? "0" : `${sign}${value}`;
}

export function decAdd(a: string, b: string): string {
  const x = parse(a);
  const y = parse(b);
  const scale = Math.max(x.scale, y.scale);
  return format(rescale(x, scale) + rescale(y, scale), scale);
}

export function decSub(a: string, b: string): string {
  const x = parse(a);
  const y = parse(b);
  const scale = Math.max(x.scale, y.scale);
  return format(rescale(x, scale) - rescale(y, scale), scale);
}

/** Product rounded half away from zero to `scale` decimals. */
export function decMul(a: string, b: string, scale: number): string {
  const x = parse(a);
  const y = parse(b);
  return format(roundDrop(x.value * y.value, x.scale + y.scale - scale), scale);
}

/** Quotient rounded half away from zero to `scale` decimals; division by zero throws. */
export function decDiv(a: string, b: string, scale: number): string {
  const x = parse(a);
  const y = parse(b);
  if (y.value === 0n) throw new RangeError("Division by zero");
  // a/b = (x / 10^xs) / (y / 10^ys); keep one guard digit for rounding.
  const shift = scale + 1 + y.scale - x.scale;
  const num = shift >= 0 ? x.value * 10n ** BigInt(shift) : x.value / 10n ** BigInt(-shift);
  return format(roundDrop(num / y.value, 1), scale);
}

export function decRound(a: string, scale: number): string {
  const x = parse(a);
  return format(roundDrop(x.value, x.scale - scale), scale);
}

export function decCmp(a: string, b: string): -1 | 0 | 1 {
  const diff = parse(decSub(a, b)).value;
  return diff < 0n ? -1 : diff > 0n ? 1 : 0;
}

export function decIsZero(a: string): boolean {
  return parse(a).value === 0n;
}

export function decNeg(a: string): string {
  const x = parse(a);
  return format(-x.value, x.scale);
}

export function decAbs(a: string): string {
  const x = parse(a);
  return format(x.value < 0n ? -x.value : x.value, x.scale);
}

export function decSum(values: readonly string[]): string {
  return values.reduce((acc, v) => decAdd(acc, v), "0");
}

let decimalMark: "." | "," = ".";

/** Set the decimal mark of the UI language (`,` for Turkish); input parsing and prefills follow it. */
export function setDecimalMark(mark: "." | ","): void {
  decimalMark = mark;
}

/** A plain decimal string ("1.25") as the user would type it ("1,25" in Turkish). */
export function toUserDecimal(plain: string): string {
  return decimalMark === "," ? plain.replace(".", ",") : plain;
}

/**
 * With `,` as the decimal mark, `.` groups thousands: "1.250,5" and "1.250" are
 * 1250.5 and 1250, while a lone "2.5" or "0.125" still reads as a decimal.
 */
function fromCommaDecimal(text: string): string {
  if (text.includes(",")) return text.replace(/\./g, "").replace(/,/g, ".");
  return /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(text) ? text.replace(/\./g, "") : text;
}

/** Normalise user input (Persian or Arabic-Indic digits, separators) to a plain decimal string, or null. */
export function parseUserDecimal(input: string): string | null {
  const typed = input
    .trim()
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/\s|\u200c|\u200d|\u200e|\u200f/g, "")
    .replace(/[٬،]/g, decimalMark === "," ? "" : ",")
    .replace(/−/g, "-");
  // A grouping mark after the decimal mark ("1.234,56" in a "." language) is not a number:
  // removing the group marks would silently read it as 1.23456, so it is refused.
  const [decimal, group] = decimalMark === "," ? [",", "."] : [".", ","];
  const marked = decimalMark === "," ? typed : typed.replace(/٫/g, ".");
  if (marked.indexOf(decimal) >= 0 && marked.lastIndexOf(group) > marked.indexOf(decimal)) return null;
  const ascii = (decimalMark === "," ? fromCommaDecimal(typed) : marked.replace(/,/g, "")).replace(/٫/g, ".");
  if (ascii === "") return null;
  return isDecimal(ascii) ? ascii : null;
}

/** VAT on a net amount in minor units, rounded half up per line (matches the server). */
export function vatOf(netMinor: string, ratePct: string): string {
  const [whole = "0", frac = ""] = ratePct.split(".");
  const rate = BigInt(`${whole || "0"}${frac}`);
  const scale = 100n * 10n ** BigInt(frac.length);
  const net = BigInt(netMinor);
  const abs = ((net < 0n ? -net : net) * rate * 2n + scale) / (2n * scale);
  return String(net < 0n ? -abs : abs);
}
