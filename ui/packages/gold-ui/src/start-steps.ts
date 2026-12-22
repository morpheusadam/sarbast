/** Gold first-day steps, derived from real gold data. Kept in the gold module: core never knows about them. */

import type { MessageKey } from "@sarbast/i18n";

export type GoldStartStepId = "rates" | "tag" | "counter";

export interface GoldStartStep {
  id: GoldStartStepId;
  done: boolean;
  to: string;
  labelKey: MessageKey;
}

export interface GoldStartState {
  /** Date the rates were last set (YYYY-MM-DD), empty when never. */
  rateDate?: string;
  /** Today's date in the shop's calendar. */
  today: string;
  /** True when at least one karat has a positive sell rate. */
  hasSellRate?: boolean;
  tagCount?: number;
  /** Tags already sold over the counter. */
  soldCount?: number;
}

export function goldStartSteps(s: GoldStartState): GoldStartStep[] {
  return [
    {
      id: "rates",
      done: s.rateDate === s.today && Boolean(s.hasSellRate),
      to: "/gold/rates",
      labelKey: "gold.start.rates",
    },
    { id: "tag", done: (s.tagCount ?? 0) > 0, to: "/gold/tags", labelKey: "gold.start.tag" },
    { id: "counter", done: (s.soldCount ?? 0) > 0, to: "/gold/counter", labelKey: "gold.start.counter" },
  ];
}
