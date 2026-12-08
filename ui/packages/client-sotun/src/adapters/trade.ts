/**
 * Adapters of the `trade` area package. Owner: the `trade` package (not glue).
 *
 * UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.invoice.list
 *   - core.invoice.get
 *   - core.invoice.save
 *   - core.invoice.void
 *
 * The `sb_trade.invoice.*` capabilities answer in the UI contract's shapes (`InvoiceSummary`,
 * `Invoice`, `Done`), so each adapter passes its input through. Returns (`sale_return`,
 * `purchase_return`) are backend kinds the UI contract does not name yet; they are reached through
 * `sb_trade.invoice.save` directly.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {
  "core.invoice.list": (input, api) => api.cap("sb_trade.invoice.list", input ?? {}),
  "core.invoice.get": (input, api) => api.cap("sb_trade.invoice.get", input),
  "core.invoice.save": (input, api) => api.cap("sb_trade.invoice.save", input),
  "core.invoice.void": (input, api) => api.cap("sb_trade.invoice.void", input),
};
