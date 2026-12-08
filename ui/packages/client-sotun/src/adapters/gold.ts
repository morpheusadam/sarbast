/**
 * Adapters of the `gold` area package. Owner: the `gold` package (not glue).
 *
 * It must implement these UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - gold.counter.complete
 *   - gold.dashboard
 *   - gold.fixing.book
 *   - gold.fixing.create
 *   - gold.party.balance
 *   - gold.rate.set
 *   - gold.rate.today
 *   - gold.settings.get
 *   - gold.settings.save
 *   - gold.tag.list
 *   - gold.wholesale.list
 *   - gold.wholesale.tx (every id in ui/packages/client-gold/src/draft/index.ts)
 *
 * Each adapter is `(input, api) => Promise<output>`; throw `SotunError` (see ../errors.ts) or let
 * `api.cap` / `api.crud` throw. Until an id is implemented the transport answers `not_implemented`.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {};
