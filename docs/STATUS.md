# Sarbast backend: status

## Version 0.8.2

Date 2027-01-01. The program is now called Zmeryar Desktop.

- The new name is on the window, the sign-in page, the phone pages, the shortcuts and the list of installed apps.
- It is the same program with the same books: it updates in place, and nothing has to be moved or set again.
- A new Excel export goes into a folder called Zmeryar-Excel; an older export stays where it is.

## Version 0.8.1

Date 2027-01-01. A fuller home page for Sales and Inventory, and an update that finishes by itself.

- The home page shows sales, money received, cash, profit and debts with small trend lines, the sales and profit of the last days, invoices by status, a shop pulse, best sellers and the money expected in the next two weeks.
- An update says first that the program will close and open again, and the new version always opens with its own pages.
- Settings has all of its sections again, and the menu and the scroll bar have a clearer look.
- The printed invoice follows the print settings: logo, signature, stamp, telephone, address and the note at the foot.
- A new shop makes a copy of its books every day and keeps thirty; the switch is on the backup page.
- A customer link can be permanent, and a customer the shop knows can open their account with a code sent to their phone.
- The first day of the fiscal year can be changed on the page of the company, and the warehouse card opens the goods of each warehouse.
- A new record always shows in its list, also when the list was still loading; a dollar account shows its latest transactions in dollars; the sample shop is no longer half empty at the start of a year.

## Version 0.8.0

Date 2026-12-30. Sales and Inventory works the way the old shop program did.

- Every page the shop's menu opens has the old program's names, fields, field order, columns and filters, in the look of this program: dashboard, accounts, goods, warehouses, stock and cardex, stock movements, customers, invoices, receipts and payments, expenses, banks and cash boxes, journal entries, six reports and settings.
- An invoice asks how much was paid when it is saved, takes a new customer or a new item on the spot, and has a page for viewing, printing and correcting it.
- A deleted invoice can leave its payments on the customer's account; a payment or an expense can be recorded without a customer.
- The top bar holds the dollar rate and the fiscal year. The fuller screens stay in the program and are not shown in this edition.
- The Gold edition is unchanged.

## Version 0.7.0

Date 2026-12-30. Ready for accounts from the Sarbast site.

- Links open in the computer's own browser instead of a second program window.
- When `SARBAST_SITE_URL` is set, the program only signs in: new people go to the site, and a site account opens the shop here. It is off in this version, and email accounts keep working.
- Sales and inventory: the side menu is short now and follows the old shop program row for row: goods and stock, daily work, six reports, settings. Sales and purchases share one Invoices row, banks and cash boxes have their own page, and the other screens are found with Ctrl+K.

## Version 0.6.1

Date 2026-12-30. The move from Zhmeryar, tried with a larger shop.

- An invoice paid in parts with fractions of a toman is settled here too; before, it could stay open by the last part.
- Rounding in accounts and customers with many journal lines is no longer reported as a difference.

## Version 0.6.0

Date 2026-12-30. A new logo and a new front door.

- A new logo in the program, its icon and its start screen.
- A redesigned sign-in page, which also offers a newer version when there is one.
- A freshly installed program opens on "Create your account".

## Version 0.5.0

Date 2026-12-30. The shop's phones can open the installed program.

- Settings, Devices: let phones on the shop's own Wi-Fi in. It is off until the owner switches it on.
- The connection is encrypted, and only a phone that scanned a one-time code on this computer gets in. Any phone can be removed again.

## Version 0.4.0

Date 2026-12-30. The installed program updates itself.

- A note at the bottom right says when a new version is ready; one press backs up, updates and opens the program again.
- A barcode scanned right after the counter opens is no longer lost while the goods load.

## Version 0.3.0

Date 2026-12-29. A second edition: Sales and Inventory. The first setup asks which one the business needs.

- Shop: a home page with today's sales, profit, money in hand, debts and what runs low.
- Shop: sales, purchases, returns, quotations, payments and expenses in plain words, with the books kept behind them.
- Shop: bring everything over from Zhmeryar at the first setup or later from Settings, with the totals compared.
- Shop: instalments, customer page, text messages, club, cheques and staff who see only their own work.
- Shop: spreadsheets in and out, barcodes, scales and labels, and an assistant that also works offline.
- The screen lock asks for the account password, and signing out ends the session on the server.
- Attachments open only for people allowed to see the record they belong to.

## Version 0.2.0

Date 2026-12-27. The full gold and money exercise was replayed on the real server and every difference was fixed.

- Every report opens on the real server, and the report list opens in under two seconds.
- Foreign money keeps its own rate: exchange, settling a debt in another currency, and revaluation at a date you choose.
- Profit counts the gold still on hand at its average cost, including gold sold and old gold taken at the counter.
- Fixings, wholesale, intakes and counter sales can be voided. The pieces of a voided sale go back in stock.
- Close a day or a year, and unlock a day when it must be corrected.
- Gold rates: a karat you never priced can stay empty.
- A rate or an amount you typed is never replaced by a market rate that arrives a moment later.
- Bank reconciliation says so when there is no bank account yet.
- Forms: Escape, Enter and the calculator in amount boxes behave the same everywhere.

## Stable UI guard (FAM-16, D22)

Date 2026-12-24. Layout changes now ship behind a guard so accountants are not surprised by a moved screen.

- A "what changed" card appears once per new release and can be reopened from About; its text comes from this file.
- Settings has a Layout choice: Current or Classic. Classic sets `data-ui="classic"` on the page root; any screen that moves in a later release must keep its old arrangement under that marker.
- The 12 main screens have pixel snapshots in the e2e gate (`pnpm e2e:visual`).

## Round 2: full gate on Sotun f0deb01

Date 2026-12-09, Sarbast `ab70a08` (Sotun bump of SB-31). No code change was needed.

| Suite | Result |
|---|---|
| `server/tools/check.sh` (fmt, clippy, validate, tests) | 111 passed, 0 failed, 0 skipped |
| `check:names`, `lint`, `typecheck`, `i18n:check`, `build`, `check:bundle` | pass |
| `pnpm test` (unit) | 66 passed |
| `pnpm test:live` | 37 passed |
| `pnpm e2e:sotun` | 17 passed |
| `playwright test --project=chromium` (mock e2e) | 37 passed |
| `format:check` | pass once the untracked `.serena/` folder is git-ignored |

The chromium run rewrites the screenshots in `design/v01/`; restore them unless the UI changed.

## Round 1: glue on Sotun 21a8614

Date 2026-12-08. The plan (`sarbast/plan`) and the glue package (`sarbast/glue`) are merged into
`main`. The Sotun pin is `21a8614daf501924d4a1facdee7c929ade41f053`; Sotun itself was not changed.
Decisions: `docs/DECISIONS.md` SB-25 to SB-30 and `docs/decisions/glue.md` G-21.

What changed for the new engine:
- Area policy rules moved to `server/crates/sarbast-<area>/policies.yaml` (Sotun D-SEC-5a).
- `sarbast-server` follows `sotun serve` again: files plugin, owner credential dropped in `serve`,
  notifier channels, `migrate` covers workspaces, new `provisioner` subcommand.
- The test kit refuses skipped database tests under CI; live tests and e2e run a provisioner.

Gate (Fedora, `-j 4`):

| Suite | Result |
|---|---|
| `cargo fmt --check` | clean |
| `cargo clippy --workspace --all-targets -- -D warnings` | clean |
| `sarbast-server validate` | 7 apps, 16 plugins, 161 capabilities |
| server tests (`tools/test_db.sh` + `tools/check.sh`) | 44 passed, 0 failed, 3 ignored, 0 skipped |
| `pnpm check:names`, i18n check | pass |
| `pnpm lint` (eslint, knip, css), `typecheck`, `format:check` | pass |
| `pnpm test` (unit) | 66 passed (9 files) |
| `pnpm build` | pass |
| `pnpm test:live` | 7 passed |
| `pnpm e2e:sotun` | 2 passed |
| `playwright test --project=chromium` (mock e2e) | 37 passed |

Not run: firefox and webkit e2e (only chromium was in scope for this round).

Next: phase 2, the six area packages (ledger, parties-stock, trade, money, setup-desk, gold), each
on `sarbast/<key>` in `~/server/projects/sarbast-wt/<key>`, as in `docs/DECISIONS.md` "Packages".
