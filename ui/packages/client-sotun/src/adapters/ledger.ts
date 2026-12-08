/**
 * Adapters of the `ledger` area package. Owner: the `ledger` package (not glue).
 *
 * It must implement these UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.document.list
 *   - core.account.list
 *   - core.ledger.get
 *   - core.journal.post
 *   - core.report.run
 *   - core.close.get
 *   - core.close.day
 *   - core.close.period
 *   - core.audit.list
 * `core.system.hello`, `core.session.unlock` and `core.report.run` have built-in fallbacks in ../registry.ts;
 * an adapter here overrides them.
 *
 * Each adapter is `(input, api) => Promise<output>`; throw `SotunError` (see ../errors.ts) or let
 * `api.cap` / `api.crud` throw. Until an id is implemented the transport answers `not_implemented`.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {};
