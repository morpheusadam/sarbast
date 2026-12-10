# gold: rates, tags, counter sale, wholesale metal accounts, fixing, settings
Branch `sarbast/gold`. Follows SB-16 and SB-17 of `docs/DECISIONS.md`. Every commit by this
package ends with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Decision IDs use `K-` (`G-` belongs to glue).
Capabilities (`server/crates/sarbast-gold`): `sb_gold.rate.today`, `sb_gold.rate.set`,
`sb_gold.dashboard.get`, `sb_gold.tag.list`, `sb_gold.counter.complete`, `sb_gold.fixing.book`,
`sb_gold.fixing.create`, `sb_gold.wholesale.list`, `sb_gold.wholesale.tx`,
`sb_gold.party.balance`, `sb_gold.settings.get`, `sb_gold.settings.save`,
`sb_gold.report.{stock_by_karat, rate_history, unfixed}` (ReportResult), `sb_gold.health.ping`.
UI adapter (`ui/packages/client-sotun/src/adapters/gold.ts`): `gold.rate.today`, `gold.rate.set`,
`gold.dashboard`, `gold.tag.list`, `gold.counter.complete`, `gold.fixing.book`,
`gold.fixing.create`, `gold.wholesale.list`, `gold.wholesale.tx`, `gold.party.balance`,
`gold.settings.get`, `gold.settings.save`.
Models in `server/apps/gold/models` (all gold data lives in `gold_` tables): `rate`,
`rate_history`, `tag`, `sale`, `fixing`, `wholesale_tx`, `consignment`, `settings`. `sale`,
`fixing` and `wholesale_tx` are written only by capabilities; HTTP create/update/delete/restore/
import on them is refused (`forbidden`) for every role.
| ID | date | decision | why |
|---|---|---|---|
| K-01 | 2026-12-08 | Every capability except `health.ping` calls `modules::require(ctx, "gold")` first; a missing `gold` module flag counts as off and answers `module_disabled`. | A shop without the gold module must not see or post gold; ping stays open for health checks. |
| K-02 | 2026-12-08 | Metal is kept in the ledger in unit `XAU-MG` = milligrams of fine (pure) gold, scale 0, kind commodity. Gross grams x purity -> fine mg, half up. Gold lines carry `with_base(0)`: metal has no base-currency value in the journal. | SB-16. Integer fine mg keep 18k/21k/24k comparable and exact; valuation of stock in money is a report concern, not a posting one. |
| K-03 | 2026-12-08 | `ensure_books` creates on first use (idempotent, find-or-create): unit `XAU-MG` and accounts `gold_stock` G-1001, `gold_party` G-1002, `gold_cost_of_sales` G-5001 (in XAU-MG), `gold_sales` G-4001, `gold_wage` G-4002, `gold_purchases` G-5002, `gold_making_cost` G-5003 (in the company base unit). It needs `setup.company.base_unit`; without it every posting cap answers `validation`. | The ledger anchors are read-only for this package; creating records is allowed, editing models is not. |
| K-04 | 2026-12-08 | Counter sale entry (series `gold_sale`, fallback `invoice`): Dr cash / bank / AR(party) for the payments, Dr `gold_purchases` for old gold taken in, Cr `gold_sales` for the metal value, Cr `gold_wage` for the wage (a negative wage, i.e. a discount, is a debit); metal: Dr `gold_cost_of_sales` / Cr `gold_stock` for fine mg sold, and the reverse for fine mg of trade-ins. Sold tags become `sold`. | One balanced entry per sale carries both money and metal, so the gold balance and the cash balance move together. |
| K-05 | 2026-12-08 | `gold_cost_of_sales` is the metal counter-account for every metal in/out that is not party metal. | Keeps `gold_stock` equal to metal on hand; the XAU side of the books always balances without a money value. |
| K-06 | 2026-12-08 | Counter refusals: no lines -> `gold.counter.no_lines`; unknown or not-in-stock tag -> `gold.counter.tag_unavailable`; payments short without a party -> `gold.counter.underpaid` (with a party the rest goes to AR); payments above the total -> `gold.counter.overpaid`. | Matches the UI's error keys; change is not given back by the system. |
| K-07 | 2026-12-08 | Wholesale (series `gold_wholesale`, fallback `journal`): issue = Dr `gold_party`(party) / Cr `gold_stock` fine mg, wage Dr AR / Cr `gold_wage`; receive = Dr `gold_stock` / Cr `gold_party`(party), wage Dr `gold_making_cost` / Cr AP. | A goldsmith/wholesaler account holds metal and money side by side (Tahesab "metal account"). |
| K-08 | 2026-12-08 | Fixing (series `gold_fixing`, fallback `journal`) turns open party metal into money at a rate per 21k gram: party owes metal -> Dr AR / Cr `gold_sales`, Dr `gold_cost_of_sales` / Cr `gold_party`; shop owes metal -> Dr `gold_purchases` / Cr AP, Dr `gold_party` / Cr `gold_cost_of_sales`. Fixing above the open balance is refused (`gold.fixing.above_balance`). | Fixing must not create metal debt in the other direction by accident. |
| K-09 | 2026-12-08 | The fixing book, wholesale list and party balance tell metal in 21k grams (fine mg / 0.875); positive = the party owes the shop. | Tahesab and Iraqi shops talk in 21k ("mithqal/gram 21"). |
| K-10 | 2026-12-08 | Purity per karat: gold settings presets (`basis_bp` + `karat_purity`) first, then the company country profile `data.karat_purity_bp`, else `k/24`. | SB-17: shops use local standards (e.g. 21k = 875 or 880). |
| K-11 | 2026-12-08 | `rate.set` stores today's buy/sell per karat (minor units per gram) and appends `rate_history`; buy above sell -> `gold.rate.buy_above_sell`. `rate.today` returns the change vs the previous rate in percent with two places. | Rate board and chart on the rates screen. |
| K-12 | 2026-12-08 | Documents are posted via `sarbast_posting::post` only, as draft -> number -> post -> `posted`; a failed numbering/posting removes the draft. Source kind `gold.<model>`, source id the record id; replays under the same idempotency key return the first result. | No direct journal writes; a failed post leaves nothing behind. |
| K-13 | 2026-12-08 | Errors: Rust answers `validation` with `errors[].code = gold.*`; the adapter lifts the first `gold.*` issue code into the envelope code, so the screens show `gold.error.<code>`. Unknown codes fall back to `gold.error.generic`. Added keys `gold.error.counter.overpaid`, `counter.tag_unavailable`, `fixing.above_balance` (en, fa; ckb empty like the rest). | The gold screens read only `envelope.code`; adapter types stay local so `client-sotun` gets no new dependency. |
| K-14 | 2026-12-08 | Policies: `gold.manager` gets `sb_gold.*`; `gold.viewer` gets the reads and `report.*`; ping for everyone. | Same split as money. |
| K-15 | 2026-12-08 | Live and e2e tests seed what they need themselves with find-or-create (unit, accounts, period 2026, company base unit, `gold` module flag, parties) and run-unique tag codes. | Repeatable on a shared test tenant. |
## Tahesab parity
| Row | Tahesab behaviour | Sarbast | Status |
|---|---|---|---|
| TP-038 | Daily buy/sell rate per karat | `rate.set` / `rate.today` + history chart | done |
| TP-039 | Tagged pieces (weight, karat, wage) | `gold.tag` + `tag.list`, sold tags marked | done |
| TP-056 | Counter sale with old gold trade-in and mixed payment | `counter.complete` (K-04, K-06) | done |
| TP-059 | Goldsmith/wholesaler metal account with wage | `wholesale.tx` / `wholesale.list` (K-07) | done |
| TP-061 | Fixing (rate-fixing open metal) | `fixing.create` / `fixing.book` (K-08) | done |
| TP-069 | Party balance in 21k grams | `party.balance` (K-09) | done |
| TP-070 | Karat purity standards per shop | settings presets / country profile (K-10) | done |
## Not done / known gaps
- Stock valuation in base currency (metal stays at base 0 in the journal; a report can value it at today's rate).
- Consignment: the `consignment` model is listed in the fixing book but no capability posts it yet.
- Market rate source (automatic rate feed): `rate_source` is stored, only manual entry works.
- Currency exchange (F-07) is out of scope.
- The gold e2e covers the rates and tags screens; the counter, fixing and wholesale dialogs need
  `core.party.list` data from the parties package and are covered by the live test instead.
## Verification
2026-12-09, on `sarbast/gold` rebased onto origin/main 7027dbf (fresh `sarbast_test_gold`):
- `cargo fmt --check`: rc=0
- `cargo clippy --workspace --all-targets -j 4 -- -D warnings`: rc=0
- `check.sh`: `check.sh: OK`; gold `test result: ok. 5 passed` (unit), `test result: ok. 4 passed` (tests/gold.rs), workspace 110 passed
- `pnpm lint` / `typecheck` rc=0; `format:check`: `Checked 245 files in 69ms. No fixes applied.`
- `pnpm test`: `Test Files  9 passed (9)`, `Tests  66 passed (66)`; `pnpm build` rc=0
- `SARBAST_LIVE_SUFFIX=gold pnpm test:live`: `Test Files  8 passed (8)`, `Tests  37 passed (37)`
- `SARBAST_E2E_SUFFIX=gold pnpm --filter @sarbast/web e2e:sotun`: `17 passed (1.0m)`
- `pnpm --filter @sarbast/web e2e --project=chromium`: `37 passed (45.2s)`

| K-16 | 2026-12-10 | Tags are written only by `sb_gold.tag.intake` / `sb_gold.tag.update` (CRUD writes forbidden). Intake: Dr `gold_stock` / Cr `gold_party`(supplier), or Cr `gold_cost_of_sales` for opening stock; a changed fine weight posts the difference against `gold_cost_of_sales`. The supplier's wage is not posted by intake. | A piece must not enter stock without its metal on the books. |
