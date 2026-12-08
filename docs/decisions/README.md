# Package decisions

`docs/DECISIONS.md` holds the plan-level decisions (SB-01 and up). This folder holds what each build
package decided and found while implementing them: one file per package, named by its key.

| Package key | File | Status |
|---|---|---|
| `glue` | [glue.md](glue.md) | done (backend skeleton, posting kernel, test harness, client-sotun, sotun mode) |
| `ledger` | `ledger.md` | not started |
| `parties-stock` | `parties-stock.md` | not started |
| `trade` | `trade.md` | not started |
| `money` | `money.md` | not started |
| `setup-desk` | `setup-desk.md` | not started |
| `gold` | `gold.md` | not started |

## Format of a package file

1. A table with the columns `ID | date | decision | why`. IDs are `<letter><number>` per package
   (`G-01` for glue). A decision that overrides or corrects `docs/DECISIONS.md` says so and names the SB id.
2. `## Not done / known gaps`: honest list of what the package left out or could not prove.
3. `## Verification`: the exact summary lines of the gates that were run, pasted from their output
   (not retyped from memory), with the date.

A package edits only its own file here. Changes to a shared file go through the glue package or
are logged here as a gap for the next merge.
