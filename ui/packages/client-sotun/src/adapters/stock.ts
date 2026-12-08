/**
 * Adapters of the `stock` area package. Owner: the `stock` package (not glue).
 *
 * It must implement these UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.item.list
 *   - core.item.create
 *   - core.stock.moves
 *   - core.stockcount.get
 *   - core.stockcount.save
 *   - core.import.preview
 *   - core.import.commit
 *
 * Each adapter is `(input, api) => Promise<output>`; throw `SotunError` (see ../errors.ts) or let
 * `api.cap` / `api.crud` throw. Until an id is implemented the transport answers `not_implemented`.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {};
