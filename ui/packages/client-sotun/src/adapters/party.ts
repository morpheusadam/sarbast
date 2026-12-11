/**
 * Adapters of the `party` area package. Owner: the `party` package (not glue).
 *
 * UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.party.list
 *   - core.party.statement
 *   - core.party.create
 *   - core.party.update
 *   - core.party.delete
 *   - core.party.photo
 *   - core.party.set_photo
 *
 * The `sb_party.*` capabilities already answer in the UI contract's shapes (`Party`,
 * `PartyStatement`), so each adapter only forwards to its backend capability.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {
  "core.party.list": (input, api) => api.cap("sb_party.party.list", input ?? {}),
  "core.party.statement": (input, api) => api.cap("sb_party.party.statement", input),
  "core.party.create": (input, api) => api.cap("sb_party.party.create", input),
  "core.party.photo": (input, api) => api.cap("sb_party.party.photo", input),
  "core.party.set_photo": (input, api) => api.cap("sb_party.party.set_photo", input),
  "core.party.update": (input, api) => api.cap("sb_party.party.update", input),
  "core.party.delete": (input, api) => api.cap("sb_party.party.delete", input),
};
