# Sarbast backend on Sotun: decisions

Status: plan of 2026-12-08 (branch `sarbast/plan`). Written by the planning agent with no owner questions (the owner asked for full autonomy). Each choice below is the recommended option. Package agents log their own choices in `docs/decisions/<key>.md`, never in this file.

Sources: the Sarbast vault rules (CLAUDE.md, `Plan/Architecture.md` ten rules, `Plan/Audit/Rulings.md` R03 R04 R06 to R11), the Sotun engine at `github.com/morpheusadam/sotun` main `d21ef24b9a3791c9c71c242e9cdff7f19722d1aa` (moved to `21a8614daf501924d4a1facdee7c929ade41f053` in round 1, SB-25), and this repo at `14f656e` (UI v0.1 on mock data).

## Decisions

| ID | Decision | Why |
|---|---|---|
| SB-01 | The backend lives in this repo under `server/`, a Cargo workspace (edition 2024, resolver 3) that uses Sotun as a library through a git dependency pinned to rev `21a8614daf501924d4a1facdee7c929ade41f053` (was `d21ef24` in the plan; SB-25). | The Sotun plan says apps depend on Sotun as a library in their own repo. A pinned rev makes builds repeatable. Sotun is licensed MIT OR Apache-2.0. Correction (glue, 2026-12-08): the repo was private during glue (docs/decisions/glue.md G-02); it is public since 2026-12-08, so CI needs no token (SB-30). |
| SB-02 | `~/server/projects/Sarbast-backend` on Fedora is only a second clone of this repo (same commits, origin is the local checkout). It is not used. Nothing is deleted. | It holds no backend code. Using it would split history. |
| SB-03 | Sarbast is built as seven Sotun apps (YAML folders in `server/apps/`): `party`, `ledger`, `setup`, `stock`, `trade`, `money`, `gold`. Dependency order: party, then ledger, then setup, then stock, then trade, then money, then gold. Tables are `<app>_<model>` in the tenant schema, with RLS. | One folder per area gives each package its own files (models, workflows, reports, `policies.yaml`). Parties come first so journal lines can reference a party (sub-ledger and statements). |
| SB-04 | The glue package creates every app folder and the ANCHOR models: the fields that other areas reference. Anchor fields are marked `# ANCHOR` in YAML. Their names, types and meaning are frozen for this round. Packages may only add to their own app. | Packages build in parallel without editing the same files. |
| SB-05 | Each area also gets one Rust plugin crate `server/crates/sarbast-<area>` with plugin id `sb_<area>`. Its capabilities are `sb_<area>.<aggregate>.<verb>`. The ids differ from the YAML app ids so that a Rust plugin never clashes with the engine's app plugin. | The Sotun kernel needs the owner prefix on every capability. Rust code holds the posting rules, pricing and multi-record commands. |
| SB-06 | `sarbast-server` is our own binary. It mirrors `sotun_server::build_kernel` and `serve` using only Sotun's public API (`Kernel::builder`, `SystemPlugin`, `PgStore`, `StoreHandle`, `AppPlugin`, `router_with`, `AppState`, `Limits`, `spawn_background`, `McpServer`, `AppCatalog`), then adds the seven Sarbast plugins. Subcommands are `serve`, `validate`, `migrate` and `provisioner` (SB-27). | `build_kernel` takes no extra plugins. A Sotun change (`build_kernel_with`) would collide with the Sotun M8 work running in parallel. It is logged as follow-up F-01. |
| SB-07 | Money is a Sotun `decimal` with scale 0 that holds integer minor units (field names end in `_minor`; JSON strings on the wire, which match the UI's IntStr). Quantities are `decimal` scale 3. Weights are `int` milligrams (`_mg`). Purity and percentages are `int` basis points (`_bp`). Floats are never used. Arithmetic is done in Rust with `rust_decimal`/i128. | Architecture rule 5 and Rulings R06. One rounding per stored value (R08). |
| SB-08 | `sarbast_posting::num` holds the one rounding kernel: `div_round(n, d, Mode)` with HALF_UP, HALF_EVEN and FLOOR, plus `allocate(total, weights)` (largest remainder). Documents use HALF_UP. Splits use largest remainder. Moving-average cost uses HALF_EVEN. | Rulings R08. |
| SB-09 | The ledger: `ledger.journal_entry` (header with state draft, posted or reversed, source link and idempotency key) and `ledger.journal_line` (account, unit, `debit_minor`, `credit_minor`, `base_debit_minor`, `base_credit_minor`, optional party). Balance is checked per unit, and again in the base currency. | Architecture rules 1, 3 and 4. |
| SB-10 | Posting is one library call: `sarbast_posting::post(EntryDraft)`. It writes through Sotun's `RecordStore` (`StoreHandle`) with engine fields: draft header, lines, balance check, then one state change to `posted`. It is idempotent on (source_kind, source_id, purpose). A retry finds the existing entry and finishes the job. Only posted and reversed entries count in every report (correction, glue, 2026-12-08: a reversed original stays in the books next to its mirror entry, so the pair nets to zero; see docs/decisions/glue.md G-03). Reversal = a mirror entry plus `reversed` on the original. Nothing is ever edited after posting. Packages never write journal tables directly. | Sotun has no multi-record transaction in the store yet. Because only the last single-row state change makes an entry count, a crash leaves a harmless draft. Writes keep Sotun's validation, RLS and audit. |
| SB-11 | Journal entries and lines are writable only through Rust capabilities. `policies.yaml` grants roles list/get/export on them and no create/update/delete. Rust code writes with an internal `Access` plus `engine_fields`. | Append-only ledger without waiting for Sotun's parent/rollup feature. |
| SB-12 | Sotun's parent/rollup/ref_where feature (`ParentDef`, `RollupDef`) is NOT used in this round. It is not on Sotun main yet. Header totals are computed in Rust and stored as readonly engine fields. Adopting it later is follow-up F-02. | It avoids blocking every package on an unmerged engine feature. |
| SB-13 | Reports and read models that need joins (trial balance, ledger, statements, stock levels, gold balances, desk) run read-only SQL through `sotun_db::begin` (RLS applies). The table and column helpers are in `sarbast_posting::sql`. Writes always go through the store. | Sotun YAML reports cannot filter lines by the state of their header. |
| SB-14 | Error codes are one fixed set in `server/crates/sarbast-posting/src/errors.rs`: `entry_unbalanced`, `period_closed`, `module_disabled`, `not_implemented`, `stale_version`, `insufficient_stock`, `document_posted`, `duplicate_number`, `auth_required`, `forbidden`, `validation`, `not_found`, `over_allocation`, `bad_transition`, `rate_missing`, `account_not_postable`. The UI has the matching i18n keys `error.<code>` in en, fa and ckb, added by glue. | Packages do not edit the shared i18n files. |
| SB-15 | Module switch: `setup.module_flag` (key, enabled) is generic. The gold module uses key `gold`. When it is off, every `sb_gold` document command returns `module_disabled`. Gold master-data CRUD stays allowed, and the UI hides it. Switching never migrates or deletes data. | Rulings R04. The core holds no gold words. |
| SB-16 | Gold data lives only in the `gold` app (`gold_` tables). It includes the metal basis (`gold.settings.basis_bp`) and the karat presets. The unit `XAU-MG` and the gold accounts are seeded by the gold app. Metal is posted in `XAU-MG` at the company basis: `metal_mg = div_round(net_mg * purity_bp, basis_bp, HALF_UP)`. It always uses net weight. | Rulings R03, R07 and R09. |
| SB-17 | Country differences (currency exponents, cash rounding step and mode, calendar, karat map, number format) are rows in `setup.country_profile`, with presets `generic`, `krg` and `iran`. Code holds no market constants. | Sarbast rule 5. |
| SB-18 | Document numbers come from `setup.number_series` through `sarbast_posting::numbering::next(series_key)`. How it counts: SB-31. | One numbering path for every document kind. |
| SB-19 | Frontend: a new package `ui/packages/client-sotun` provides `SotunTransport`, which implements the existing client-core transport. It calls `POST /api/v1/t/{slug}/cap/{id}` and Sotun's CRUD routes with the session cookie. A registry maps each draft capability id (`core.*`, `gold.*`) to an adapter in `src/adapters/<area>.ts`, one file per package. The draft contract files stay frozen. Adapters translate. | The UI screens do not change. Mock mode keeps working. |
| SB-20 | `ui/apps/web/src/composition.ts` gains a `sotun` Vite mode next to `mock`, `web` and `tauri`. In this mode Vite proxies `/api` to `sarbast-server` (default `http://127.0.0.1:8700`), so the cookie stays same-origin. A small login and workspace gate shows when there is no session. | Mock stays the default for `pnpm dev`, `pnpm test` and `pnpm e2e`. |
| SB-21 | The test database is `server/tools/test_db.sh <suffix>`. It creates `sarbast_test_<suffix>` on the dev Postgres (127.0.0.1:55432), reads the Sotun checkout's `.env`/`.pgsuper` read-only, never prints a secret, and exports `SARBAST_TEST_DATABASE_URL` and `SARBAST_TEST_OWNER_DATABASE_URL`. `sarbast-testkit` is an in-process harness adapted from Sotun's test harness. Every test gets a fresh tenant. | Packages test in parallel without clashing. Sotun's harness is not a public crate (follow-up F-03). |
| SB-22 | Builds and tests run on Fedora under `flock /tmp/sotun-build.lock` with 4 jobs and the shared target dir `~/server/projects/sarbast-wt/target`. Git writes run under `flock /tmp/sotun-git.lock`. | The machine has 4 cores, and several agents run at once. |
| SB-23 | The Sotun-side package (`sotun-embed`: `build_kernel_with` plus a public testkit) is dropped from this round. | The Sotun M8 workflow edits `sotun-server` at the same time. SB-06 and SB-21 cover the need inside this repo. |
| SB-24 | Area adapter tests run against a live `sarbast-server` (`pnpm -C ui test:live`, a node vitest suite). Browser e2e specs per area live in `ui/apps/web/e2e/sotun/<area>.spec.ts`. A step that fails only because another area's adapter is not merged yet is listed in that package's decisions file, and it must pass at integration. | Packages are built in isolation, but screens call capabilities from many areas. |
| SB-25 | The Sotun pin moves to `21a8614daf501924d4a1facdee7c929ade41f053` (engine main after M8, the D-SEC fixes and D-REV-1..10). No Sotun change was needed. | Sarbast builds on the reviewed engine with its security fixes before the six packages start. |
| SB-26 | The `sb_<area>.*` policy rules live in `server/crates/sarbast-<area>/policies.yaml` (exported as `sarbast_<area>::POLICIES`), not in the app folders. `sarbast_server::load_definitions` merges them into the app policies and refuses a rule whose capability does not start with `sb_<area>` (`policy.foreign_capability`). App `policies.yaml` files name only their own `<app>.*` capabilities. | Sotun D-SEC-5a lets an app's `policies.yaml` name only `<app>.*`. Keeping each area's Rust rules next to its crate gives the same one-owner rule. |
| SB-27 | `sarbast-server` re-mirrors Sotun `21a8614`: the files plugin and its service, `owner_url()`, notifier channels from the env, and `serve` drops the owner credential unless `SOTUN_SERVE_WITH_OWNER=1` (refused with `SOTUN_ENV=prod`). `migrate [--allow-destructive] [--platform-only]` runs the platform migrations, then the app tables of every workspace, then one provisioning pass. New `provisioner [--once]` creates the workspace schemas `serve` asks for. Apps with WASM plugins are refused. | Same layout and safety as `sotun serve`/`migrate`/`provisioner`. Sotun's WASM backend is private, and Sarbast extends apps with its Rust crates only. |
| SB-28 | `sarbast-testkit` panics on a skipped database test when `SARBAST_REQUIRE_DB` or `CI` is set (non-empty and not `0`). | Mirrors Sotun TES-1 / D-REV-8: CI can never go green with the database tests skipped. |
| SB-29 | `pnpm test:live` and `pnpm e2e:sotun` start `sarbast-server serve --migrate` and, once it is healthy, a separate `sarbast-server provisioner` with the same env (`ui/packages/client-sotun/live/server.ts`). | `serve` holds no owner credential now (SB-27), so new workspaces need the provisioner, as in production. |
| SB-30 | `morpheusadam/sotun` is public. The `SOTUN_READ_TOKEN` step in `.github/workflows/server.yml` is removed. | Cargo fetches a public git dependency without a token. |
| SB-31 | Document numbers come from the Sotun counter (Sotun D-COUNTER); a journal entry takes its number in its last write (`post_numbered`), so posts queue on the series only for that write and the commit. | Closes the TR-11 race; journal posting at c=8 went from about 77 to about 125 per second. |

## Packages (round 1)

`glue` runs FIRST and alone. The other six then run in parallel, each on branch `sarbast/<key>` in worktree `~/server/projects/sarbast-wt/<key>`.

| Key | Owns |
|---|---|
| glue | `server/` skeleton (workspace, Cargo.lock, `sarbast-server`, `sarbast-posting`, `sarbast-testkit`, stub area crates, all app folders with anchors, tools, CI), `ui/packages/client-sotun` base, `sotun` mode, i18n error keys, `docs/DECISIONS.md` |
| ledger | `server/apps/ledger` (non-anchor parts), `server/crates/sarbast-ledger`, adapter `ledger.ts`, e2e `ledger.spec.ts` |
| parties-stock | `server/apps/party`, `server/apps/stock`, `server/crates/sarbast-party`, `server/crates/sarbast-stock`, adapters `party.ts` and `stock.ts`, e2e for both |
| trade | `server/apps/trade`, `server/crates/sarbast-trade`, adapter `trade.ts`, e2e `trade.spec.ts` |
| money | `server/apps/money`, `server/crates/sarbast-money`, adapter `money.ts`, e2e `money.spec.ts` |
| setup-desk | `server/apps/setup`, `server/crates/sarbast-setup`, adapter `setup.ts`, e2e `setup.spec.ts` |
| gold | `server/apps/gold`, `server/crates/sarbast-gold`, adapter `gold.ts`, e2e `gold.spec.ts` |

Each area package also owns the policy file of its crates, `server/crates/sarbast-<area>/policies.yaml` (SB-26).

Capability ownership of the UI draft contract (adapters):
- setup: core.system.hello, core.system.update, core.session.unlock, core.setup.complete, core.home.desk, core.dashboard.get, core.settings.get, core.settings.save, core.inbox.list, core.inbox.resolve, core.assistant.ask
- ledger: core.document.list, core.account.list, core.ledger.get, core.journal.post, core.report.run, core.close.get, core.close.day, core.close.period, core.audit.list
- party: core.party.list, core.party.statement, core.party.create
- stock: core.item.list, core.item.create, core.stock.moves, core.stockcount.get, core.stockcount.save, core.import.preview, core.import.commit
- trade: core.invoice.list, core.invoice.get, core.invoice.save, core.invoice.void
- money: core.money.accounts, core.money.list, core.money.save, core.cheque.list, core.cheque.status, core.bankrec.get, core.bankrec.match, core.cashcount.setup, core.cashcount.save
- gold: every id in `ui/packages/client-gold/src/draft/index.ts`

## Follow-ups (not in round 1)

- F-01 Sotun: `build_kernel_with(cfg, pool, extra_plugins)` and `serve_with`, so `sarbast-server` stops mirroring `serve`.
- F-02 Adopt Sotun parent/rollup/ref_where for invoice lines, journal lines and stock count lines once it is on Sotun main.
- F-03 Sotun: a public `sotun-testkit` crate, replacing `sarbast-testkit`'s copy of the harness.
- F-04 Sotun: a multi-record transaction in `RecordStore`. Then make posting a single transaction.
- F-05 Sync (local SQLite/SQLCipher plus server sync) and the Tauri desktop transport. Sotun M8 sync and SQLite pillars come first.
- F-06 Constraint messages in fa and ckb (Sotun messages are English only today).
- F-07 The currency-exchange edition stays out of scope until the gold edition is finished (Sarbast rule 3).

## Known limits of this plan

- `journal.post` and `journal.reverse` are one database transaction (`sotun_engine::unit`, 2026-12-09). Other posting callers are not yet (SB-10): they stay safe because only the final single-row state change counts, but a crash can leave orphan drafts. A cleanup job is a follow-up.
- The draft UI contract was written before the backend existed. Where a screen needs data the backend cannot give yet, the adapter returns `not_implemented`, and the package lists it.
- The Tahesab parity rows are not all covered in round 1. The gold package lists which parity rows it covers.
