/**
 * Adapters of the `trade` area package. Owner: the `trade` package (not glue).
 *
 * It must implement these UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.invoice.list
 *   - core.invoice.get
 *   - core.invoice.save
 *   - core.invoice.void
 *
 * Each adapter is `(input, api) => Promise<output>`; throw `SotunError` (see ../errors.ts) or let
 * `api.cap` / `api.crud` throw. Until an id is implemented the transport answers `not_implemented`.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {};
