/**
 * Adapters of the `money` area package. Owner: the `money` package (not glue).
 *
 * It must implement these UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.money.accounts
 *   - core.money.list
 *   - core.money.save
 *   - core.cheque.list
 *   - core.cheque.status
 *   - core.bankrec.get
 *   - core.bankrec.match
 *   - core.cashcount.setup
 *   - core.cashcount.save
 *
 * Each adapter is `(input, api) => Promise<output>`; throw `SotunError` (see ../errors.ts) or let
 * `api.cap` / `api.crud` throw. Until an id is implemented the transport answers `not_implemented`.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {};
