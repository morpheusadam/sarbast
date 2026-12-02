/** DRAFT-CONTRACT (gold module). Minimal M0 surface; grows from M2. */
import type { CapabilityMap, CapabilitySpec, IntStr, Money } from "@sarbast/client-core/contract";

export interface GoldRateToday {
  /** Price of one gram of 18-karat gold (750 per mille). */
  per_gram_750: Money;
  /** Unix time in milliseconds, as IntStr. */
  as_of_ms: IntStr;
}

export interface GoldCapabilities extends CapabilityMap {
  "gold.rate.today": CapabilitySpec<Record<string, never>, GoldRateToday>;
}
