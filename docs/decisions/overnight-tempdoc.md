# Overnight status: temporary documents and data cleanup (2026-12-19)

Branch `overnight/tempdoc` (from origin/main `20e537e`). Two Input-Parity rows. UI + contract + mock only; the Rust server is not implemented yet.

## TSANAD_MOVAGHAT (drafts, `gold-ui/src/drafts.tsx`)

Built:
- Amount column with footer total. The money effect per line comes from the new optional `VoucherDraft.amounts` (signed, same order as `kinds`); the mock fills it.
- Group tab and group date: the kit group-by on the date and kinds columns.
- "Show by breakdown": one row per line (`breakdownRows`), actions still work per document (`pickedIds`).
- Report-management box ("options" toggle): breakdown switch, make-report print, net total.
- Function keys: F7 discard, F8 print, F9 post (`draftKeyAction`), shown as key hints on the buttons.
- Persian captions aligned to Tahesab (print / delete selected, complete document, account details).

Not done: a separate "choose group" selector (the table group-by covers it); server side `amounts`.

## TPAKSAZI (closing document, `gold-ui/src/closing.tsx`, menu node `cash-cleanup` -> `/gold/closing`)

Decision: Tahesab's purge is replaced by archive / close-year. Nothing is ever deleted.
- Contract: `gold.closing.preview`, `gold.closing.apply`, `gold.closing.list` (`ClosingOptions`, `ClosingPreview`, `ClosingRecord`).
- Apply makes a closing record `CL-n`, archives (hides, read-only) documents up to the cutoff date, and carries balances forward. Balances stay unchanged because the ledger is not touched.
- Archived documents are hidden from `gold.voucher.list`; void and describe on them fail with `gold.closing.archived_readonly`.
- Spec captions covered: carry customer balances, bank balances, tags, cheques in collection, made goods, melted/misc, coin and bullion stock and account, stones, silver, platinum; only selected coins; carry date (day after cutoff or head of account); archive work names and activity log; "clear all tag-section info" (scope `tags_only`); "reset whole environment" (scope `all`, with archive of parties without carry); delete-all-without-carry becomes "archive parties without carry", blocked unless every balance is zero (`gold.closing.balance_not_zero`); Apply F6 and Exit Esc.
- Preview shows counts before the confirm step.

Server status (branch overnight/closing-server):
- `sb_gold.closing.preview/apply/list` are real. Apply posts a `closing_out` and a `closing_in` ledger entry per carried (account, unit, party) group (clearing account `gold_opening` for commodities, `opening_balance` otherwise), in chunks of 100 groups, then seals entries and archives vouchers and tag documents. Nothing is deleted.
- Bank and cash: every account of every `money.cash_account` is carried per account and per currency, gated by `bank_balances`.
- Gold stock keeps its own kinds: tags (on-hand single-piece gold tags, per karat), made goods (on-hand tags with count above 1, per karat) and melted/misc (the remainder). Weights are fine milligrams, per karat, with memos; parts are capped at the ledger balance. This split is derived from tag records because the ledger holds one `XAU-MG` unit.
- `coin_codes` narrows both coin carries to the chosen coins; covered by a Rust test and a mock test that computes per-coin carries.
- `archive_parties_no_carry` is blocked by ledger balances and also by open records (custody, commitment, consignment); coin holders are covered by the ledger groups. Parties are deactivated, never deleted.
- Archived documents: `describe`, `void`, `post_draft`, `discard_draft` refuse with `gold.closing.archived_readonly`; entries are sealed so `reverse` refuses; generic HTTP update/delete is forbidden by policy for these kinds. Tag documents have no mutation path.
Open:
- Tag and made-goods split is by record status at the closing run, not by date: closing with a past cutoff while tags changed later is not re-derived historically.
- Silver/platinum tags are not split (single carry per metal).
- Archive flag must be enforced in the server for every write path, not only void and describe.
- "Only selected coins" is passed as `coin_codes` (coin ids); the mock does not filter by it.
