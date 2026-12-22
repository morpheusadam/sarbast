/**
 * Advanced typing shortcuts of the "Spreadsheet-style input" group: k/m/b suffixes,
 * 1e3, and `=` formulas. Everything is exact (bigint rationals); there are no floats
 * and no code execution: the formula text is read by a tiny parser of its own.
 * Callers hand in text that was already digit-folded and stripped of spaces.
 */
export interface FastOptions {
  /** k m b suffixes and 1e3 (money fields only). */
  zeros: boolean;
  /** `=120+30`. */
  formula: boolean;
}

const SUFFIX: Record<string, number> = { k: 3, m: 6, b: 9 };
const MAX_LEN = 200;
const MAX_DIGITS = 30;
const MAX_SIZE = 80;
const MAX_DEPTH = 40;
const MAX_EXP = 15;
const RESULT_DECIMALS = 6;

/**
 * Moves the decimal point of an exact decimal string, no floats: ("12.5", 3) -> "12500",
 * ("12500", -3) -> "12.5". Text that is not a plain decimal is returned unchanged.
 * The one copy used by the typed-number parsers (input-parse imports it from here).
 */
export function shiftDecimal(plain: string, places: number): string {
  const m = /^(-?)(\d*)\.?(\d*)$/.exec(plain);
  if (!m) return plain;
  let int = m[2] ?? "";
  let frac = m[3] ?? "";
  if (places >= 0) {
    frac = frac.padEnd(places, "0");
    int += frac.slice(0, places);
    frac = frac.slice(places);
  } else {
    const n = -places;
    int = int.padStart(n + 1, "0");
    frac = int.slice(int.length - n) + frac;
    int = int.slice(0, int.length - n);
  }
  int = int.replace(/^0+(?=\d)/, "") || "0";
  frac = frac.replace(/0+$/, "");
  const out = frac ? `${int}.${frac}` : int;
  return m[1] === "-" && /[1-9]/.test(out) ? `-${out}` : out;
}

/** Thousands marks out, the decimal mark to ".". */
function unmark(text: string, mark: "." | ","): string {
  return mark === "." ? text.replace(/,/g, "") : text.replace(/\./g, "").replace(/,/g, ".");
}

/** "5k", "2.5m", "3b", "1e3": the plain decimal, or null when the text is not of that shape. */
function shorthand(text: string, mark: "." | ","): string | null {
  const m = /^([+-]?)(\d+(?:\.\d+)?|\.\d+)(?:([kmb])|e(\d{1,2}))$/i.exec(unmark(text, mark));
  if (!m) return null;
  const places = m[3] ? (SUFFIX[m[3].toLowerCase()] ?? 0) : Number(m[4]);
  if (places > MAX_EXP) return null;
  const value = shiftDecimal((m[2] ?? "").startsWith(".") ? `0${m[2]}` : (m[2] ?? ""), places);
  return m[1] === "-" ? shiftDecimal(`-${value}`, 0) : value;
}

interface Rat {
  n: bigint;
  d: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function rat(n: bigint, d: bigint): Rat {
  if (d === 0n) throw new Error("div0");
  const g = gcd(n, d) || 1n;
  let nn = n / g;
  let dd = d / g;
  if (dd < 0n) {
    nn = -nn;
    dd = -dd;
  }
  if (nn.toString().length > MAX_SIZE || dd.toString().length > MAX_SIZE) throw new Error("big");
  return { n: nn, d: dd };
}

/** Reads `+ - * / ( )`, decimals and (when allowed) k m b suffixes into an exact fraction. */
class FormulaReader {
  private pos = 0;
  constructor(
    private readonly src: string,
    private readonly zeros: boolean,
  ) {}

  run(): Rat {
    const v = this.expr(0);
    if (this.pos !== this.src.length) throw new Error("syntax");
    return v;
  }

  private peek(): string {
    return this.src[this.pos] ?? "";
  }

  private expr(depth: number): Rat {
    let v = this.term(depth);
    for (;;) {
      const c = this.peek();
      if (c !== "+" && c !== "-") return v;
      this.pos++;
      const w = this.term(depth);
      v = c === "+" ? rat(v.n * w.d + w.n * v.d, v.d * w.d) : rat(v.n * w.d - w.n * v.d, v.d * w.d);
    }
  }

  private term(depth: number): Rat {
    let v = this.factor(depth);
    for (;;) {
      const c = this.peek();
      if (c !== "*" && c !== "/") return v;
      this.pos++;
      const w = this.factor(depth);
      v = c === "*" ? rat(v.n * w.n, v.d * w.d) : rat(v.n * w.d, v.d * w.n);
    }
  }

  private factor(depth: number): Rat {
    if (depth > MAX_DEPTH) throw new Error("deep");
    const c = this.peek();
    if (c === "-" || c === "+") {
      this.pos++;
      const v = this.factor(depth + 1);
      return c === "-" ? rat(-v.n, v.d) : v;
    }
    if (c === "(") {
      this.pos++;
      const v = this.expr(depth + 1);
      if (this.peek() !== ")") throw new Error("syntax");
      this.pos++;
      return v;
    }
    const m = /^(\d+)(?:\.(\d+))?|^\.(\d+)/.exec(this.src.slice(this.pos));
    if (!m) throw new Error("syntax");
    this.pos += m[0].length;
    const whole = m[1] ?? "";
    const frac = m[2] ?? m[3] ?? "";
    if (whole.length + frac.length > MAX_DIGITS) throw new Error("big");
    let n = BigInt(`${whole}${frac}` || "0");
    const d = 10n ** BigInt(frac.length);
    const s = this.peek().toLowerCase();
    if (this.zeros && (s === "k" || s === "m" || s === "b")) {
      this.pos++;
      n *= 10n ** BigInt(SUFFIX[s] ?? 0);
    }
    return rat(n, d);
  }
}

/** An exact fraction as a plain decimal, cut (not rounded) after 6 decimals. */
function toDecimal(r: Rat): string {
  const neg = r.n < 0n;
  const n = neg ? -r.n : r.n;
  let out = (n / r.d).toString();
  let rem = n % r.d;
  let frac = "";
  for (let i = 0; i < RESULT_DECIMALS && rem !== 0n; i++) {
    rem *= 10n;
    frac += (rem / r.d).toString();
    rem %= r.d;
  }
  frac = frac.replace(/0+$/, "");
  if (frac) out += `.${frac}`;
  return neg && /[1-9]/.test(out) ? `-${out}` : out;
}

/** `=120+30` -> "150"; null for anything that is not a clean formula (also divide by zero). */
export function evalFormula(text: string, zeros: boolean, mark: "." | "," = "."): string | null {
  if (!text.startsWith("=") || text.length > MAX_LEN) return null;
  const body = unmark(text.slice(1).replace(/\s+/g, "").replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-"), mark);
  if (body === "" || !/^[\d.+\-*/()kmbKMB]+$/.test(body)) return null;
  try {
    return toDecimal(new FormulaReader(body, zeros).run());
  } catch {
    return null;
  }
}

export type FastResult = { value: string } | "bad" | null;

/**
 * Tries the advanced shapes. null = not an advanced shape (read it the normal way);
 * "bad" = it is a formula but cannot be evaluated; {value} = plain signed decimal.
 */
export function parseFastNumber(text: string, fast: FastOptions, mark: "." | "," = "."): FastResult {
  if (fast.formula && text.startsWith("=")) {
    const v = evalFormula(text, fast.zeros, mark);
    return v === null ? "bad" : { value: v };
  }
  if (fast.zeros) {
    const v = shorthand(text, mark);
    if (v !== null) return { value: v };
  }
  return null;
}
