/** First-day checklist: which setup steps are finished, derived from real data (never from stored flags). */

import type { MessageKey } from "@sarbast/i18n";

/** Device-pref name that remembers the shopkeeper hid the checklist (shared with the gold module's card). */
export const START_DISMISSED_PREF = "start.dismissed";

export type StartStepId = "contact" | "item" | "sale" | "receive" | "backup";

export interface StartStep {
  id: StartStepId;
  done: boolean;
  /** Where the step leads: a route plus the query that opens its "new" form. */
  href: { to: string; search: Record<string, string> };
  labelKey: MessageKey;
}

/** Plain facts the steps are worked out from. A missing value counts as "not done yet". */
export interface StartState {
  parties?: number;
  items?: number;
  sales?: number;
  /** Payments of kind "receipt" (money received). */
  receipts?: number;
  /** Time of the last backup, empty when none was ever made. */
  lastBackup?: string;
}

const has = (n: number | undefined): boolean => (n ?? 0) > 0;

/** The five steps in the order a new shop does them. */
export function startSteps(state: StartState): StartStep[] {
  return [
    {
      id: "contact",
      done: has(state.parties),
      href: { to: "/contacts", search: { new: "1" } },
      labelKey: "core.home.start.contact",
    },
    {
      id: "item",
      done: has(state.items),
      href: { to: "/items", search: { new: "1" } },
      labelKey: "core.home.start.item",
    },
    {
      id: "sale",
      done: has(state.sales),
      href: { to: "/sales/new", search: {} },
      labelKey: "core.home.start.sale",
    },
    {
      id: "receive",
      done: has(state.receipts),
      href: { to: "/money", search: { new: "receipt" } },
      labelKey: "core.home.start.receive",
    },
    {
      id: "backup",
      done: Boolean(state.lastBackup),
      href: { to: "/settings/backup", search: {} },
      labelKey: "core.home.start.backup",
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
