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

Open:
- Rust server: `sb_gold.closing.*` and `amounts` on drafts are not written. The mock defines the behavior.
- Real carry-forward lines (opening entries in the new period) are only counted in the mock; the server must post them as ledger entries.
- Archive flag must be enforced in the server for every write path, not only void and describe.
- "Only selected coins" is passed as `coin_codes` (coin ids); the mock does not filter by it.
