# setup-desk: first-run setup, shell hello, home desk, dashboard, inbox, settings, assistant
Branch `sarbast/setup-desk`. Follows SB-10, SB-11 and SB-13 of `docs/DECISIONS.md`. Every commit by
this package ends with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
Capabilities (`server/crates/sarbast-setup`): `sb_setup.health.ping`, `sb_setup.system.hello`,
`sb_setup.system.update`, `sb_setup.setup.complete`, `sb_setup.home.desk`,
`sb_setup.dashboard.get`, `sb_setup.settings.get`, `sb_setup.settings.save`,
`sb_setup.inbox.list`, `sb_setup.inbox.resolve`, `sb_setup.assistant.ask`. UI adapter
(`ui/packages/client-sotun/src/adapters/setup.ts`): `core.system.hello`, `core.system.update`,
`core.setup.complete`, `core.home.desk`, `core.dashboard.get`, `core.settings.get`,
`core.settings.save`, `core.inbox.list`, `core.inbox.resolve`, `core.assistant.ask`.

| ID | date | decision | why |
|---|---|---|---|
| S-01 | 2026-12-08 | `sarbast-setup` depends on `sarbast-ledger` for the business date, the base unit, the date helpers and the counted entry states. | One definition of the business date and of "posted" for every desk figure. |
| S-02 | 2026-12-08 | Revenue is read from the ledger, not from invoices: the net of the leaf income accounts over the period in the base unit (sales less returns; the `fx_gain_loss` account is left out). Counts, categories and top customers come from posted sale invoices. | Manual journals and future trade postings show up the same way; the dashboard agrees with profit and loss. |
| S-03 | 2026-12-08 | Numbering rules are `setup.number_series` rows whose key is the contract doc type: `sale`, `purchase`, `receipt`, `payment`, `transfer`, `journal`. `setup.complete` creates the missing ones (padding 6) and never resets an existing counter. | The UI edits rules by doc type. trade and money should take numbers from these keys (the testkit fixture still uses `invoice`/`payment`). |
| S-04 | 2026-12-08 | `setup.complete` is idempotent: it upserts the single `setup.company` row, the `setup.country_profile` (code = preset, `data` = the profile as sent), the `gold` module flag and the series. The profile currency becomes the company base unit (a ledger currency unit is created when missing; 2 decimals for USD, EUR, GBP, TRY and AED, else 0) and its rounding the cash rounding step. | A retried or repeated first-run must not fail or duplicate rows. |
| S-05 | 2026-12-08 | The inbox lists stored `setup.inbox_item` rows (new model; other areas add items once per `source` with `inbox::push`) plus one virtual `draft_reminder:<business date>` item while drafts are waiting. Resolving the reminder stores it with its status, so it does not come back that day. | The inbox has something real to show before trade and money push their own items. |
| S-06 | 2026-12-08 | Members are read from `sotun.memberships` joined to `sotun.users` inside a workspace-scoped read transaction; when that read fails only the caller is listed. The role shown is owner, then admin, then the first app role, else member. | Sotun has no member-list capability for packages. |
| S-07 | 2026-12-08 | Policies: every member (`*`) may call `health.ping`, `system.hello`, `system.update` and `home.desk`; `setup.manager` gets `sb_setup.*`; `setup.viewer` the reads; `ledger.accountant` dashboard, inbox and assistant; `ledger.clerk` the assistant. Tiers: `setup.complete` and `settings.save` Admin, `inbox.resolve` Draft, the rest Read. | The shell must open for every member; settings change the whole workspace. |
| S-08 | 2026-12-08 | Role labels: additive keys `core.settings.role.{admin,member,ledger.*,setup.*,party.*,stock.*,trade.*,money.*}` in en, fa and ckb (ckb empty, falls back to English). | The settings page shows `dt("core.settings.role.<id>")` and the server emits these ids. |
| S-09 | 2026-12-08 | Backup `keep_days` is 1..365 (server and `company.backup_keep_days`), the same range the settings screen checks. | One rule on both sides. |
| S-10 | 2026-12-08 | The assistant is a keyword router (fa, en, ckb) over four topics: `sales_today`, `top_debtor`, `cash`, `low_stock`, else `unknown`; it returns the message key, minor-unit string params and a link. | No model call on a zero budget; the UI writes the sentence. |
| S-11 | 2026-12-08 | The `core.system.hello` adapter keeps the builtin fallback before a workspace is chosen or when `sb_setup.system.hello` fails or gives no `server_version`, and falls back to the workspace name while the company row is empty; `core.session.unlock` keeps the builtin. | The sidebar shows a name right after sign-up, before setup is done. |
| S-12 | 2026-12-08 | Live and e2e runs use their own DB suffixes (`SARBAST_LIVE_SUFFIX=setup`, `SARBAST_E2E_SUFFIX=e2e_setup`) and ports 8712/5182. The e2e spec runs `setup.complete` with the workspace name as company name. | Parallel packages do not share databases; the smoke spec's sidebar link stays the same. |

## Not done / known gaps
- `core.session.unlock`: builtin `{ok:true}` (no lock screen on the server).
- Settings `devices` is always empty; there is no device registry.
- Saving the `user` section (activate/deactivate a member, change role) returns `not_implemented`:
  Sotun has no member-management capability. The switch on the users page shows that error.
- `system.update` reports the running version as the newest (no update feed).
- `backup.last_backup` is stored as sent; nothing runs a backup yet.
- `docs/decisions/README.md` status row for `setup-desk` is not updated (shared file; for the next
  glue merge).
- UI (core-ui, not this package): `settings.tsx` mounts each section with `key={k(section)}`, and
  `useCoreMutation` waits for the cap refetch before the per-call `onSuccess`. A save that changes
  the value remounts the section first, so the "Settings saved." toast never shows. The e2e spec
  checks the clean form and the value after a reload instead.

## Verification
Fedora, branch `sarbast/setup-desk`, 2026-12-08:
- `server/tools/check.sh` (test DB suffix `setup`, `CARGO_BUILD_JOBS=4`): 63 passed, 0 failed,
  3 ignored; fmt and clippy clean.
- `pnpm lint`, `pnpm typecheck`, `pnpm format:check`: clean.
- `pnpm test`: 66 passed (9 files). `pnpm build`: OK.
- `pnpm test:live` (suffix `setup`): 16 passed (setup 5, ledger 4, glue 7).
- `pnpm e2e:sotun` (ports 8712/5182, suffix `e2e_setup`): 10 passed (setup 5, ledger and smoke 5).
- Chromium mock e2e: 37 passed.
