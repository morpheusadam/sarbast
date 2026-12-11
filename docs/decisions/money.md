# money: cash and bank accounts, receipts and payments, transfers, cheques, bank reconciliation, cash count

Branch `sarbast/money`. Follows SB-10, SB-11 and SB-13 of `docs/DECISIONS.md`. Every commit by
this package ends with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

Capabilities (`server/crates/sarbast-money`): `sb_money.account.list`, `sb_money.payment.list`,
`sb_money.payment.save`, `sb_money.payment.void`, `sb_money.transfer.save`, `sb_money.cheque.list`,
`sb_money.cheque.set_status`, `sb_money.bankrec.get`, `sb_money.bankrec.match`,
`sb_money.cashcount.setup`, `sb_money.cashcount.save`, `sb_money.health.ping`. UI adapter
(`ui/packages/client-sotun/src/adapters/money.ts`): `core.money.accounts`, `core.money.list`,
`core.money.save`, `core.cheque.list`, `core.cheque.status`, `core.bankrec.get`,
`core.bankrec.match`, `core.cashcount.setup`, `core.cashcount.save`.

New non-anchor models in `server/apps/money/models`: `transfer`, `cheque`, `statement_line`,
`cash_count`; new non-anchor fields: `payment.{method, reference, invoice, memo}`,
`cash_account.account_no`. Every money document is written by a capability (readonly overrides);
HTTP writes to `money.payment` are refused (`forbidden`).

| ID | date | decision | why |
|---|---|---|---|
| M-01 | 2026-12-08 | A receipt debits the cash/bank account's ledger account and credits AR; a payment debits AP and credits the cash/bank account. The counter account comes from the invoice kind when `invoice_id` is given, else from the party kind (supplier -> AP, customer -> AR, any other kind: AR for a receipt, AP for a payment). | One simple rule that matches Tahesab's "دریافت / پرداخت" against a person's account. |
| M-02 | 2026-12-08 | `invoice_id` settles that invoice: the open amount (total minus posted receipts/payments on it) may not be exceeded (`validation`, field `amount`, code `over_allocation`); the invoice must belong to the same party and unit. | Over-allocation hides money that belongs on account. |
| M-03 | 2026-12-08 | Cheque status is tracking only. Money posts when the receipt/payment is saved with method `cheque`; a cheque row is made then (number = `cheque_number`, else `reference`, else the payment number; received cheques start `on_hand`, issued ones `issued`). `bounced` voids the payment (reversal entry); other moves only change the status, along a fixed transition table (`bad_transition` otherwise). | Posting at clearing would need a "cheques in hand" account the contract does not have; bounced is the only status that changes the books. |
| M-04 | 2026-12-08 | `payment.void` posts a reversal through `sarbast_posting` and sets status `void`; the original entry stays. | Journals are append-only (SB-10). |
| M-05 | 2026-12-08 | `payment.save` is idempotent: the posting source is `money.save` with the idempotency key as `source_id`; a replay returns the first `{id, number}`. | A double click or retry must not post twice. |
| M-06 | 2026-12-08 | Transfers are their own model (`money.transfer`) and appear in `core.money.list` with kind `transfer`, `account_name` "From -> To" and no party. Both accounts must share a unit (no exchange here; F-07 is out of scope). | The list contract has the `transfer` kind; currency exchange is a separate feature. |
| M-07 | 2026-12-08 | Number series: `payment` for receipts/payments, `transfer` and `cashcount` when they exist, else they fall back to `payment`. | setup's series are read-only for this package; the fallback keeps fresh books working. |
| M-08 | 2026-12-08 | Bank reconciliation: `bankrec.get` returns statement lines (`money.statement_line`) and the book lines of the account (posted payments, receipts and transfers); `bankrec.match` links a statement line to a book line (or clears it with `match_id: null`) without forcing equal amounts. | Bank fees and rounding often differ by a little; the user decides. |
| M-09 | 2026-12-08 | Cash count: `cashcount.setup` gives the first cash account, its ledger balance as `expected`, and the denominations of the country profile (default IQD: 50000, 25000, 10000, 5000, 1000, 500, 250). `cashcount.save` stores the count and posts any difference against the `cash_over_short` system account. | Matches the cash-desk end-of-day flow; the over/short account is a ledger system key. |
| M-10 | 2026-12-08 | Balances come from the posted journal lines of the account's ledger account in the account's unit (`common::ledger_balance`), never from a stored total. | One source of truth (SB-10). |
| M-11 | 2026-12-08 | Policies: `money.manager` gets `sb_money.*`; `money.viewer` gets the reads (`account.list`, `payment.list`, `cheque.list`, `bankrec.get`, `cashcount.setup`). | Same split as the other packages. |
| M-12 | 2026-12-08 | Live and e2e tests seed the books they need themselves with find-or-create (unit, system accounts, open 2026 period, `payment` series, cash/bank accounts, a customer). | The live/e2e workspace is fresh and other files may already have seeded the same rows. |

## Not done / known gaps

- No idempotency replay test in the Rust suite: the testkit's `exec` sends no idempotency key.
- Currency exchange between accounts of different units (F-07) is out of scope; `transfer.save`
  refuses it.
- The money e2e only checks the read side of the screen; the save dialog needs `core.party.list`,
  which belongs to the parties package.

- **M-13 (2026-12-11, TP-044):** transfer reading. Only a deposit announcement posts (Dr creditor control, Cr payer control, both with party); assign and cancel post nothing. Requests are in the base unit. Remaining and pending are derived from the assignment rows, never stored.
