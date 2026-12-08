/**
 * Adapters of the `setup` area package. Owner: the `setup` package (not glue).
 *
 * It must implement these UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.system.hello
 *   - core.system.update
 *   - core.session.unlock
 *   - core.setup.complete
 *   - core.home.desk
 *   - core.dashboard.get
 *   - core.settings.get
 *   - core.settings.save
 *   - core.inbox.list
 *   - core.inbox.resolve
 *   - core.assistant.ask
 * `core.system.hello`, `core.session.unlock` and `core.report.run` have built-in fallbacks in ../registry.ts;
 * an adapter here overrides them.
 *
 * Each adapter is `(input, api) => Promise<output>`; throw `SotunError` (see ../errors.ts) or let
 * `api.cap` / `api.crud` throw. Until an id is implemented the transport answers `not_implemented`.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {};
