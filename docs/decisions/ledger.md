# ledger: chart, account ledger, manual journals, documents, reports, day and period close

Branch `sarbast/ledger`. Follows SB-10, SB-11 and SB-13 of `docs/DECISIONS.md`. Every commit by
this package ends with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

Capabilities (`server/crates/sarbast-ledger`): `sb_ledger.account.list`, `sb_ledger.ledger.get`,
`sb_ledger.document.list`, `sb_ledger.journal.post`, `sb_ledger.journal.reverse`,
`sb_ledger.report.{trial_balance,profit_loss,balance_sheet,cash_flow}`, `sb_ledger.close.get`,
`sb_ledger.close.day`, `sb_ledger.close.period`, `sb_ledger.health.ping`. UI adapter
(`ui/packages/client-sotun/src/adapters/ledger.ts`): `core.document.list`, `core.account.list`,
`core.ledger.get`, `core.journal.post`, `core.close.get`, `core.close.day`, `core.close.period`,
`core.audit.list`.

| ID | date | decision | why |
|---|---|---|---|
| L-01 | 2026-12-08 | `core.report.run` is not overridden: the builtin REPORT_ROUTES already send `trial_balance`, `profit_loss`, `balance_sheet` and `cash_flow` to `sb_ledger.report.*` with `{from, to}`. | One route table; the other packages' reports keep working through the same builtin. |
| L-02 | 2026-12-08 | Trial balance and balance sheet are as of `to`; profit and loss covers `from..to`; the balance sheet adds a "Current earnings" line (income minus expense up to `to`) so it balances without a year-end close. Reports need `from` and `to` (422 without them, `validation` when `from > to`). | SB-13 report set; a balance sheet must balance before any closing entry exists. |
| L-03 | 2026-12-08 | Cash flow is monthly (six rows ending at `to`'s month); each entry's net effect on cash/bank accounts counts once as inflow or outflow. | Contract shape `{month, inflow, outflow, net}`; counting per entry keeps internal cash transfers at zero. |
| L-04 | 2026-12-08 | Month close is a `ledger.period` row with code `YYYY-MM`, state `closed`, plus a new non-anchor bool `locked` on `period.yaml`. `closed` can become `locked`; `locked` is final (`bad_transition`); any other status is a 422. Months are reported `locked`, `closed` or `open` from periods that cover the whole month (the year period counts too). | `check_period` in `sarbast_posting` already refuses closed periods, so no posting change is needed; the lock stops a later reopen. |
| L-05 | 2026-12-08 | Day close uses a new model `ledger.day_close {date unique, note}`. Business date = max(day after the last closed day, today). `close.day` records the business date and answers the next one. The only close check is `drafts` (draft journal entries, trade invoices and money payments). | No existing model held a business date; the other checks of the UI list (bank rec, cash count, backup, approvals) belong to packages that do not exist yet. |
| L-06 | 2026-12-08 | `journal.post` checks balance and closed periods before it takes a `journal` number; with a client idempotency key the entry is posted with source `ledger.manual|<key>` and a replay skips the number. Without a `journal` series the entry has no number. | A refused entry must not burn a number (gapless series); replays must return the same entry. |
| L-07 | 2026-12-08 | Manual entries are posted in the base unit (setup.company `base_unit`, else the first currency unit by code); lines need exactly one positive side. | SB-10 base-unit rule; the UI sends both sides and zero on the empty one. |
| L-08 | 2026-12-08 | Policies: `ledger.accountant` gets `sb_ledger.*`; `ledger.clerk` gets the reads (`account.list`, `ledger.get`, `document.list`, `report.*`, `close.get`). `close.period` is `Tier::Admin`, `journal.post`, `journal.reverse` and `close.day` are `Tier::Post`. | SB-11: month close is an owner/admin act; clerks read but do not post. |
| L-09 | 2026-12-08 | `core.audit.list` reads `sotun.audit.list` (limit 200) and maps it to the contract: `user` = first 8 chars of the user id, `entity` = target prefix before `:`, `device` = door, and the free-form action folded to the fixed set by keyword (login, void/reverse/delete, post, approve, close, setup/settings, create, else update). | The engine owns the audit trail; the contract's action set is closed. |
| L-10 | 2026-12-08 | Live and e2e runs use their own DB suffixes (`SARBAST_LIVE_SUFFIX=ledger`, `SARBAST_E2E_SUFFIX=e2e_ledger`), ports 8711/5181 and a server binary pre-built under the build lock (`SARBAST_SERVER_BIN`). The live test closes and locks `2001-01` so later live files that post this year are not affected. | Two other agents build and test on the same machine at the same time. |

## Not done / known gaps

- `created_by` in the document list and `user` in the audit list are short user ids, not names
  (no user-name lookup capability for packages yet).
- Close checks cover drafts only; bank rec, cash count, backup and approvals checks are left to
  the packages that own them.
- A locked period can still be edited through plain `ledger.period` CRUD (no model-level guard);
  there is no reopen capability for a closed month.
- The UI adapter cannot pass a client idempotency key (the transport does not give one), so a
  double-clicked manual journal from the UI posts twice; the server side supports the key.
- `docs/decisions/README.md` status row for `ledger` is not updated (shared file; for the next
  glue merge).

## Verification

2026-12-08, worktree `~/server/projects/sarbast-wt/ledger` on Fedora.

- `source server/tools/test_db.sh ledger && bash server/tools/check.sh` (fmt, clippy -D warnings,
  validate, all tests): `passed 59, failed 0, ignored 3, skipped 0` / `check.sh: OK`
  (sarbast-ledger: 10 unit, 3 forbid, 5 ledger, 1 smoke).
- `pnpm lint`: `check:css ok: no light-dark(), subgrid or anchor positioning.` (eslint, knip clean)
- `pnpm typecheck`: no errors. `pnpm format:check`: `Checked 219 files ... No fixes applied.`
- `pnpm test`: `Test Files 9 passed (9)` / `Tests 66 passed (66)`. `pnpm build`: exit 0.
- `SARBAST_LIVE_SUFFIX=ledger pnpm test:live`: `src/ledger.live.test.ts (4 tests)`,
  `src/glue.live.test.ts (7 tests)` / `Tests 11 passed (11)`.
- `pnpm e2e:sotun` (ports 8711/5181, suffix e2e_ledger): `5 passed (21.0s)` (3 ledger, 2 smoke).
- Mock e2e, `playwright test --project=chromium`: `37 passed (45.9s)`. `design/v01/*.png`
  reverted after the run.
