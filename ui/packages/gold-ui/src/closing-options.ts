import type { ClosingCarry, ClosingOptions } from "@sarbast/client-gold";

export const asDate = (v: string) => v as ClosingOptions["cutoff"];

export const CARRY_KEYS = [
  "party_balances",
  "bank_balances",
  "tags",
  "cheques",
  "made_goods",
  "melted_misc",
  "coin_stock",
  "coin_account",
  "stones",
  "silver",
  "platinum",
] as const satisfies readonly (keyof ClosingCarry)[];

export type CarryKey = (typeof CARRY_KEYS)[number];

export function defaultClosing(cutoff = ""): ClosingOptions {
  return {
    scope: "all",
    cutoff: asDate(cutoff),
    carry_date: "cutoff_next",
    carry: Object.fromEntries(CARRY_KEYS.map((k) => [k, true])) as unknown as ClosingCarry,
    coin_codes: [],
    archive_documents: true,
    archive_work_names: false,
    archive_activity_log: false,
    archive_parties_no_carry: false,
  };
}

/**
 * Keep the options consistent. Archiving parties without carrying balances turns the balance carry off;
 * the tag-section scope archives tag documents only, so it carries nothing and leaves the other archives off.
 */
export function normalizeClosing(o: ClosingOptions): ClosingOptions {
  if (o.scope === "tags_only") {
    return {
      ...o,
      carry: Object.fromEntries(CARRY_KEYS.map((k) => [k, k === "tags"])) as unknown as ClosingCarry,
      archive_work_names: false,
      archive_activity_log: false,
      archive_parties_no_carry: false,
    };
  }
  if (o.archive_parties_no_carry) return { ...o, carry: { ...o.carry, party_balances: false } };
  return o;
}

/** First problem that stops the run, as an i18n error key (or null when it can run). */
export function closingProblem(o: ClosingOptions): string | null {
  if (!o.cutoff) return "gold.closing.cutoff_required";
  if (!o.archive_documents && o.scope === "all" && !o.archive_parties_no_carry) return "gold.closing.nothing_selected";
  return null;
}

/** Number of carried sections that are switched on. */
export function carriedCount(o: ClosingOptions): number {
  return CARRY_KEYS.filter((k) => o.carry[k]).length;
}

/** Keyboard shortcuts of the screen: F6 applies, Escape exits. */
export function closingKeyAction(key: string): "apply" | "exit" | null {
  if (key === "F6") return "apply";
  if (key === "Escape") return "exit";
  return null;
}
