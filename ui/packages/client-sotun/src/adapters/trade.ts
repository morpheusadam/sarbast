/**
 * Adapters of the `trade` area package. Owner: the `trade` package (not glue).
 *
 * UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.invoice.list
 *   - core.invoice.page
 *   - core.invoice.line_photo
 *   - core.invoice.set_line_photo
 *   - core.invoice.get
 *   - core.invoice.save
 *   - core.invoice.void
 *   - core.invoice.convert
 *
 * The `sb_trade.invoice.*` capabilities answer in the UI contract's shapes (`InvoiceSummary`,
 * `Invoice`, `Done`), so each adapter passes its input through. Returns (`sale_return`,
 * `purchase_return`) are backend kinds the UI contract does not name yet; they are reached through
 * `sb_trade.invoice.save` directly.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {
  "core.einvoice.settings": (input, api) => api.cap("sb_trade.einvoice.settings", input ?? {}),
  "core.einvoice.set_settings": (input, api) => api.cap("sb_trade.einvoice.set_settings", input),
  "core.einvoice.list": (input, api) => api.cap("sb_trade.einvoice.list", input ?? {}),
  "core.einvoice.queue": (input, api) => api.cap("sb_trade.einvoice.queue", input),
  "core.einvoice.set_status": (input, api) => api.cap("sb_trade.einvoice.set_status", input),
  "core.einvoice.send": (input, api) => api.cap("sb_trade.einvoice.send", input),
  "core.einvoice.inquire": (input, api) => api.cap("sb_trade.einvoice.inquire", input),
  "core.einvoice.retry": (input, api) => api.cap("sb_trade.einvoice.retry", input),
  "core.einvoice.correct": (input, api) => api.cap("sb_trade.einvoice.correct", input),
  "core.einvoice.events": (input, api) => api.cap("sb_trade.einvoice.events", input),
  "core.einvoice.payload": (input, api) => api.cap("sb_trade.einvoice.payload", input),
  "core.invoice.list": (input, api) => api.cap("sb_trade.invoice.list", input ?? {}),
  "core.invoice.page": (input, api) => api.cap("sb_trade.invoice.page", input ?? {}),
  "core.invoice.line_photo": (input, api) => api.cap("sb_trade.invoice.line_photo", input),
  "core.invoice.set_line_photo": (input, api) => api.cap("sb_trade.invoice.set_line_photo", input),
  "core.invoice.get": (input, api) => api.cap("sb_trade.invoice.get", input),
  "core.invoice.save": (input, api) => api.cap("sb_trade.invoice.save", input),
  "core.invoice.void": (input, api) => api.cap("sb_trade.invoice.void", input),
  "core.invoice.describe": (input, api) => api.cap("sb_trade.invoice.describe", input),
  "core.invoice.deliver": (input, api) => api.cap("sb_trade.invoice.deliver", input),
  "core.invoice.set_receiver": (input, api) => api.cap("sb_trade.invoice.set_receiver", input),
  "core.invoice.convert": (input, api) => api.cap("sb_trade.invoice.convert", input),
};
