# glue: backend skeleton, posting kernel, test harness, client-sotun, sotun mode

Branch `sarbast/glue`. Follows SB-01..SB-24 of `docs/DECISIONS.md`. Every commit by this package
ends with the trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

| ID | date | decision | why |
|---|---|---|---|
| G-01 | 2026-12-08 | The pnpm workspace root is the repo root (not `ui/`). Root `package.json` gets `dev:sotun`, `build:sotun`, `e2e:sotun` and `test:live`; `build` now also builds the sotun bundle. | The existing workspace, lockfile and CI already live at the root; `ui/package.json` does not exist. |
| G-02 | 2026-12-08 | SB-01 says Sotun is public; `morpheusadam/sotun` is private today. `docs/DECISIONS.md` SB-01 is corrected. `.github/workflows/server.yml` sets a git `insteadOf` rule with the optional secret `SOTUN_READ_TOKEN` and does nothing when it is absent. | A private git dependency cannot be fetched by CI without a token; making the repo public is the owner's call. Superseded: the repo is public since 2026-12-08 and the step is removed (SB-30). |
| G-03 | 2026-12-08 | SB-10 clarified: reports count `posted` and `reversed` entries together. `docs/DECISIONS.md` SB-10 is corrected. | After `reverse` the original is `reversed` and the mirror entry is `posted`; counting only `posted` would drop the original and leave the mirror, which is wrong. The pair nets to zero. |
| G-04 | 2026-12-08 | Idempotency keys: `post` uses `"{source_kind}|{source_id}|{purpose}"` (empty `source_kind` means no key); `reverse` uses `reverse|<entry_id>`. The key is a unique column. A retry finds the draft or the posted entry, finishes it and returns `created: false`. | Safe repeat after a crash between the draft and the final state change (SB-10), without a multi-record transaction. |
| G-05 | 2026-12-08 | `gold/policies.yaml` is reduced to the `sb_gold.health.ping` permit for every role. The gold package adds its real rules. | Anchor models only; a permit for models that do not exist yet would be dead or wrong. Other areas keep their role rules (`ledger/policies.yaml` forbids all journal writes over HTTP). |
| G-06 | 2026-12-08 | When `SOTUN_APPS_DIR` is unset, `sarbast-server` uses a compile-time default (`server/apps` of the checkout), via `config_from_env`. | Sotun's own default (`./apps`) is wrong for a binary started from another directory; tests and `validate` must find the apps without setup. |
| G-07 | 2026-12-08 | `sarbast-server` has the subcommands `serve [--migrate]`, `validate` and `migrate`. `validate` needs no database: it uses a placeholder DB URL unless `SOTUN_DATABASE_URL` is set. | `validate` runs in `check.sh` and on machines without Postgres. `migrate` and `serve --migrate` were added so a fresh database can be brought up with one command. |
| G-08 | 2026-12-08 | `SARBAST_REQUIRE_DB=1` (set by `check.sh` and `server.yml`) turns a skipped database test into a panic. `check.sh` also fails when any output contains `SKIPPED`. | A gate must never go green with the database tests silently skipped. |
| G-09 | 2026-12-08 | Document numbers come from `numbering::next` with a version-checked update and retry. A number taken by a posting that then fails is not given back, so a hole can appear. | Gap-free under crash would need a transaction Sotun does not offer yet (F-04). Holes are rare and safe; legal numbering rules are the ledger package's to tighten. |
| G-10 | 2026-12-08 | Error text lives under `core.error.<code>` (and `core.error.transport.offline`), not `error.<code>` as the task said. Sign-in texts are `shell.login.*`. Real ckb translations were written for all 35 new keys. | The i18n namespaces are fixed to `shell`, `kit`, `core`, `gold`, and core-ui already looks up `core.error.*`. |
| G-11 | 2026-12-08 | `SotunTransport` reuses the existing `Transport` kind `"http"`. No new kind was added to `@sarbast/sdk`. | The contract package is not in this package's scope; `"http"` is what the type already offers for a network backend. |
| G-12 | 2026-12-08 | `SotunTransport.call` passes ids starting with `sb_` or `sotun.` straight to `/api/v1/t/{slug}/cap/{id}` (global ids without the tenant). Every other UI id goes through a per-area adapter in `src/adapters/`; an id nobody serves answers `not_implemented`. `core.system.hello`, `core.session.unlock` and `core.report.run` have built-in fallbacks. | Six packages fill adapters in parallel without touching the transport. The UI keeps working while areas are unfinished. |
| G-13 | 2026-12-08 | The login gate (`ui/apps/web/src/sotun/LoginGate.tsx`) is loaded only in `sotun` mode by a dynamic import in `composition.ts`. The web, mock and tauri bundles do not contain it (`pnpm check:bundle`). | SB-21: the mock bundle stays unchanged apart from the composition switch. |
| G-14 | 2026-12-08 | The vite `sotun` mode proxies `/api` to `SARBAST_API_ORIGIN` (default `http://127.0.0.1:8700`), so the session cookie stays same-origin. The CSRF header `X-Sotun: 1` is sent on unsafe requests. | No CORS configuration and no `Secure` cookie problems on plain http in dev (`SOTUN_ENV=dev`). |
| G-15 | 2026-12-08 | Live tests (`pnpm test:live`) and `pnpm e2e:sotun` start their own `sarbast-server` against a persistent test database (`sarbast_test_live_glue`, `sarbast_test_e2e`) and are not part of `pnpm test` or the mock e2e. They are not run in CI. | They need Postgres and a built server binary; CI covers the unit tests, the sotun bundle build and the server job. |
| G-16 | 2026-12-08 | Files outside the nominal scope were touched, each by the smallest edit: `ui/apps/web/src/main.tsx` (mount the gate), root `vitest.config.ts` (exclude `*.live.test.ts`), `ui/apps/web/playwright.config.ts` (`testIgnore` for `e2e/sotun`), `.gitignore` (`.env.sotun` negation and `e2e/sotun/.state/`), `scripts/check-bundle.mjs` (`dist-sotun`), `knip.json`, root `package.json` (`build`). | Each is a one-line wiring change needed so that the new mode is built, checked and kept out of the mock runs. |
| G-17 | 2026-12-08 | `.github/workflows/ci.yml` needs no new step: `pnpm test`, `typecheck` and `pnpm build` (which now includes `build:sotun`) already cover the new package and bundle. | No duplicate jobs; the server has its own workflow. |

| G-18 | 2026-12-08 | Adversarial review fix: before the one flip to posted, the lines stored under the entry are read back and compared with the intended lines, and both are re-checked per unit. A crashed draft is completed only when it matches; any difference is a Validation error and the entry stays a draft. Replay under an existing idempotency key with different content (date, lines, amounts) is also refused. |
| G-19 | 2026-12-08 | Review fix: a line in the company base unit must carry base == amount, the base side must equal the line side, and amounts parse strictly (whole minor units only) in post and reverse. A foreign-unit line still needs a base amount. |
| G-20 | 2026-12-08 | Review fix: `journal_line.party` is `on_delete: restrict` (deleting a party can no longer cascade into posted lines) and `stock_move.state` is readonly over HTTP. |
| G-21 | 2026-12-08 | Round 1 moved glue to Sotun `21a8614`; the decisions are SB-25 to SB-30 in `docs/DECISIONS.md` and the gate in `docs/STATUS.md`. G-05 now means `gold/policies.yaml` is `permit: []` and the ping rule sits in `crates/sarbast-gold/policies.yaml`. |
## Not done / known gaps

- The home screen of the web app needs the capability `home.desk`, which no area serves yet. In sotun
  mode it shows its error state until the setup-desk package ships it. The sotun smoke test therefore
  asserts the shell navigation and the company name, not the home content.
- Only `health.ping` is served by the area plugins. Every adapter in `client-sotun/src/adapters/`
  is a stub that answers `not_implemented`. Six packages (ledger, parties-stock, trade, money,
  setup-desk, gold) are deferred by decision of 2026-12-08: the engine comes first.
- Posting is not one database transaction (F-04). A crash can leave an orphan draft entry; a cleanup
  job is a follow-up. A taken document number can leave a hole (G-09).
- `server.yml` is written but has not run on GitHub: it needs the Sotun repo to be readable (G-02),
  and the Postgres 18 service plus role setup mirror `tools/test_db.sh` without being exercised there.
- The mock e2e suite has 17 failures, all `[webkit]` `browserType.launch`: the WebKit system libraries
  are missing on Fedora and installing them needs sudo (not available to the agent). Chromium and
  Firefox are green. This is an environment gap, not a regression.
- Playwright browser downloads are geo-blocked from this network; installing them needs
  `HTTPS_PROXY=http://127.0.0.1:10808`.
- Under Node 26 the live tests print an `ExperimentalWarning` about `localStorage`. It is harmless:
  `session.ts` wraps every storage access in try/catch.
- Live tests and `e2e:sotun` are not run in CI (G-15).
- fa and ckb constraint messages from the backend are pending (F-06). ckb is 38 of 935 keys filled.

- Review leftovers (2026-12-08, not fixed here): `account.unit` is not enforced against the line unit (fixtures post IQD to accounts with other units; needs a design decision); posted trade and money documents are editable and deletable over HTTP by trade.manager/admin (belongs to the trade and money packages); `journal_entry.number` is not unique; reversing a reversal is allowed and nets to the original (tested).
- Not reviewed in this pass: sarbast-server lib/main (SIGTERM shutdown), setup/party/money YAML and policies, tools scripts, frontend i18n files and client-sotun tests.
## Verification

Run on Fedora in `~/server/projects/sarbast-wt/glue`, 2026-12-08.

```
server/tools/check.sh            check.sh: OK
                                 passed 32, failed 0, ignored 3, skipped 0
sarbast-server validate          7 apps, 15 plugins, 146 capabilities
pnpm typecheck                   ok
pnpm test                        66 passed
pnpm lint / format:check         ok (pnpm lint:eslint exit 0, knip clean, check:css clean)
pnpm i18n:check                  935 keys x 3 locales; en and fa complete; ckb 38/935 filled
pnpm check:names                 0 hits in 316 files
pnpm build + pnpm check:bundle   ok (mock bundle unchanged apart from the composition switch)
pnpm test:live                   7 passed
pnpm e2e:sotun                   2 passed
pnpm e2e (mock)                  54 passed, 40 skipped, 17 failed (all [webkit] browserType.launch)
```
Review pass: 12 new DB tests in `crates/sarbast-posting/tests/review.rs` (stored-line verification, replay content, base-unit rules, per-unit balance incl. gold, append-only over HTTP, tenant isolation, reversal of a reversal, stock_move state).
