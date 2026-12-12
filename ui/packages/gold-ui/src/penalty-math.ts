/** Late fee or early bonus on a weight debt, in integer milligrams (no floats). */
export interface WeightPenaltyInput {
  /** Owed weight in milligrams. */
  owedMg: bigint;
  /** Days after the due date; negative when paid early. */
  days: number;
  graceDays: number;
  /** Late fee, basis points of the owed weight per day. */
  lateBp: number;
  /** Late fee, fixed milligrams per day. */
  perDayMg: bigint;
  /** Early bonus, basis points of the owed weight per day. */
  earlyBp: number;
}

/** Milligrams: positive = late fee, negative = early bonus (never more than half of the debt). */
export function weightPenaltyMg(i: WeightPenaltyInput): bigint {
  const days = BigInt(i.days);
  if (i.owedMg <= 0n) return 0n;
  if (i.days > i.graceDays) {
    return (i.owedMg * BigInt(i.lateBp) * days) / 10000n + i.perDayMg * days;
  }
  if (i.days < 0) {
    const bonus = (i.owedMg * BigInt(i.earlyBp) * -days) / 10000n;
    const cap = i.owedMg / 2n;
    return -(bonus < cap ? bonus : cap);
  }
  return 0n;
}

/** Decimal grams text ("12.5") to milligrams, or null when it is not a non-negative number. */
export function gramsToMg(text: string): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,3}))?\d*$/.exec(text.trim());
  if (!m) return null;
  return BigInt(m[1] ?? "0") * 1000n + BigInt((m[2] ?? "").padEnd(3, "0"));
}

/** Milligrams to a decimal gram text with 3 places. */
export function mgToGrams(mg: bigint): string {
  const abs = mg < 0n ? -mg : mg;
  return `${mg < 0n ? "-" : ""}${abs / 1000n}.${String(abs % 1000n).padStart(3, "0")}`;
}

/** Percent text ("0.5") to basis points, or null. */
export function percentToBp(text: string): number | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}
