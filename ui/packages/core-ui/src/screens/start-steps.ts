/** First-day checklist: which setup steps are finished, derived from real data (never from stored flags). */

import type { MessageKey } from "@sarbast/i18n";

/** Device-pref name that remembers the shopkeeper hid the checklist (shared with the gold module's card). */
export const START_DISMISSED_PREF = "start.dismissed";

export type StartStepId = "rates" | "boxes" | "contact" | "opening" | "voucher";

export interface StartStep {
  id: StartStepId;
  done: boolean;
  /** Where the step leads: a route plus the query that opens its "new" form. */
  href: { to: string; search: Record<string, string> };
  labelKey: MessageKey;
}

/** Plain facts the steps are worked out from. A missing value counts as "not done yet". */
export interface StartState {
  /** Currencies that have a rate set today or before. */
  rates?: number;
  /** Cash boxes and bank accounts; the one box made at setup does not count. */
  boxes?: number;
  parties?: number;
  /** Opening balances posted by hand, or a spreadsheet import applied. */
  opening?: number;
  /** Real vouchers: sales, purchases, receipts, payments. */
  vouchers?: number;
}

const has = (n: number | undefined): boolean => (n ?? 0) > 0;

/** The five steps in the order a new company does them (rates, boxes, parties, opening balances, first voucher). */
export function startSteps(state: StartState): StartStep[] {
  return [
    {
      id: "rates",
      done: has(state.rates),
      href: { to: "/currency-rates", search: {} },
      labelKey: "core.home.start.rates",
    },
    {
      id: "boxes",
      done: has(state.boxes),
      href: { to: "/money", search: {} },
      labelKey: "core.home.start.boxes",
    },
    {
      id: "contact",
      done: has(state.parties),
      href: { to: "/contacts", search: { new: "1" } },
      labelKey: "core.home.start.contact",
    },
    {
      id: "opening",
      done: has(state.opening),
      href: { to: "/opening", search: {} },
      labelKey: "core.home.start.opening",
    },
    {
      id: "voucher",
      done: has(state.vouchers),
      href: { to: "/sales/new", search: {} },
      labelKey: "core.home.start.voucher",
    },
  ];
}

/** The first step still to do, or undefined when everything is done. */
export function nextStep<T extends { done: boolean }>(steps: readonly T[]): T | undefined {
  return steps.find((s) => !s.done);
}

export function doneCount(steps: readonly { done: boolean }[]): number {
  return steps.filter((s) => s.done).length;
}
