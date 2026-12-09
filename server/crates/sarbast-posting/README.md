# sarbast-posting

The one crate every Sarbast area depends on for posting, numbering, rounding and error codes
(`docs/DECISIONS.md` SB-08, SB-10, SB-13, SB-14, SB-18). Packages never write
`ledger.journal_entry` or `ledger.journal_line` themselves; they call `post` and `reverse`.

All functions take a Sotun `Ctx` (the caller's kernel context: tenant, actor) and return
`sotun_types::Result`. Errors carry a Sarbast code (see `Code`) that maps to the HTTP status and
to the UI message `core.error.<code>`.

## Posting

```rust
use sarbast_posting::{AccountRef, EntryDraft, LineDraft, keys, post, reverse};

pub async fn post(ctx: &Ctx, d: EntryDraft) -> Result<PostedEntry>;
pub async fn reverse(ctx: &Ctx, entry_id: Uuid, date: &str, memo: Option<&str>) -> Result<PostedEntry>;
```

```rust
let entry = post(&ctx, EntryDraft {
    date: "2026-12-08".into(),            // YYYY-MM-DD
    memo: "Cash sale".into(),
    source_kind: "trade.invoice".into(),   // idempotency key = source_kind|source_id|purpose
    source_id: invoice_id.to_string(),
    purpose: "sale".into(),
    number: None,                          // or Some(numbering::next(&ctx, "journal").await?.text)
    lines: vec![
        LineDraft::dr(AccountRef::key(keys::CASH), "IQD", 150_000),
        LineDraft::cr(AccountRef::key(keys::SALES), "IQD", 150_000).memo("goods"),
    ],
}).await?;
assert!(entry.created);                    // false when the key already existed (a retry)
```

- Amounts are integer minor units (`i128`). `LineDraft::dr/cr` set the base amount equal to the
  amount (base-currency line); use `.with_base(n)` for a foreign-currency line and
  `.party(id)` / `.memo(..)` for the optional fields.
- `AccountRef::Id(uuid)` or `AccountRef::key("cash")` (system keys are in `keys::ALL`).
- The entry must balance in both the line currency per unit and the base amounts, else
  `entry_unbalanced`. A closed period gives `period_closed`; a group account gives
  `account_not_postable`.
- Idempotency: the key `"{source_kind}|{source_id}|{purpose}"` is stored in a unique column. A
  retry (also after a crash between draft and post) finishes the same entry and returns
  `created: false`. Leave `source_kind` empty for a one-off manual entry with no key.
- `reverse` posts a mirror entry with key `reverse|<entry_id>` (safe to repeat) and then marks the
  original `reversed`. Only a `posted` entry can be reversed, else `bad_transition`. Reports count
  `posted` and `reversed` entries together, so a reversal nets to zero.

## Numbering

```rust
pub async fn next(ctx: &Ctx, series_key: &str) -> Result<numbering::Number>; // { value, text }
```

Bumps `setup.number_series` with the Sotun counter (one locked update), so concurrent callers
queue and never collide. Inside a unit of work take the number last: `post_numbered(ctx, draft,
series)` does that for a journal entry.

## Rounding

```rust
div_round(n: i128, d: i128, mode: Mode) -> i128
allocate(total: i128, weights: &[i128]) -> Vec<i128>   // sums to `total` exactly
```

`Mode` is the rounding rule: `HalfUp` (ties away from zero), `HalfEven`, `Floor`. Every package rounds through this one
kernel, never with its own float math.

## Module flags and errors

```rust
modules::is_enabled(&ctx, "stock").await?;   // bool
modules::require(&ctx, "stock").await?;       // Err(module_disabled) when off
Code::Validation.with("price must be positive", &[("field", "price".into())]);
```

`Code::ALL` lists the 16 codes (SB-14): `entry_unbalanced`, `period_closed`, `module_disabled`,
`not_implemented`, `stale_version`, `insufficient_stock`, `document_posted`, `duplicate_number`,
`auth_required`, `forbidden`, `validation`, `not_found`, `over_allocation`, `bad_transition`,
`rate_missing`, `account_not_postable`.

## Other modules

- `sql`: tenant table names and read-only SQL transactions for reports (`read_tx`).
- `records`: typed writers for anchor models whose fields only Rust may set.
- `st`: small store helpers (`find_one`, `get`, `create`, `update` with internal access, field
  readers such as `str_of`, `minor_of`).
- `posting::EVENT_POSTED` (`sb_ledger.entry.posted.v1`) is emitted after every post.
