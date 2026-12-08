/**
 * Adapters of the `party` area package. Owner: the `party` package (not glue).
 *
 * UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.party.list
 *   - core.party.statement
 *   - core.party.create
 *
 * The `sb_party.*` capabilities already answer in the UI contract's shapes (`Party`,
 * `PartyStatement`), so each adapter only forwards to its backend capability.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {
  "core.party.list": (input, api) => api.cap("sb_party.party.list", input ?? {}),
  "core.party.statement": (input, api) => api.cap("sb_party.party.statement", input),
  "core.party.create": (input, api) => api.cap("sb_party.party.create", input),
};
