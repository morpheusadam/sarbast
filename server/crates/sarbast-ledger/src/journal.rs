//! Manual journal entries (`sb_ledger.journal.post`, `sb_ledger.journal.reverse`). Every entry
//! goes through `sarbast_posting::post` / `reverse`, which own the balance, period and account
//! rules.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, numbering, post, reverse};

use crate::util;

/// Source kind of manual entries; with the client's idempotency key it makes the replay key.
pub const SOURCE_KIND: &str = "ledger.manual";

/// `sb_ledger.journal.post`: post a balanced manual entry in the base unit and answer
/// `{id, number}`. The number comes from the `journal` series when the company has one.
pub async fn post_journal(ctx: &Ctx, input: &Value) -> Result<Value> {
    // one transaction: the number, the entry and its lines commit together or not at all
    sotun_engine::unit(ctx, post_journal_in_unit(ctx, input)).await
}

async fn post_journal_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let date = input
        .get("date")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    sarbast_posting::posting::check_date(&date)?;
    let memo = input
        .get("memo")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let raw = input
        .get("lines")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if raw.len() < 2 {
        return Err(Code::Validation.with(
            "a journal entry needs at least two lines",
            &[("field", "lines".into())],
        ));
    }
    let unit = util::base_unit(ctx).await?;
    let mut lines = Vec::with_capacity(raw.len());
    let mut diff = 0i128;
    for (i, l) in raw.iter().enumerate() {
        let account = util::uuid_field(l, "account_id").map_err(|_| {
            Code::Validation.with(
                format!("line {} needs an account", i + 1),
                &[("field", format!("lines/{i}/account_id"))],
            )
        })?;
        let dr = util::parse_minor(l.get("debit_minor"), &format!("lines/{i}/debit_minor"))?;
        let cr = util::parse_minor(l.get("credit_minor"), &format!("lines/{i}/credit_minor"))?;
        diff += dr - cr;
        let draft = match (dr, cr) {
            (d, 0) if d > 0 => LineDraft::dr(AccountRef::Id(account), &unit, d),
            (0, c) if c > 0 => LineDraft::cr(AccountRef::Id(account), &unit, c),
            _ => {
                return Err(Code::Validation.with(
                    format!("line {} must have exactly one positive side", i + 1),
                    &[("field", format!("lines/{i}"))],
                ));
            }
        };
        lines.push(if memo.is_empty() {
            draft
        } else {
            draft.memo(&memo)
        });
    }

    // `post` checks these again; checking them first keeps a refused entry from taking a number
    if diff != 0 {
        return Err(Code::EntryUnbalanced.with(
            format!("unit {unit} is off by {diff}"),
            &[("unit", unit.clone()), ("diff", diff.to_string())],
        ));
    }
    if let Some(p) = sarbast_posting::st::find_one(
        ctx,
        "ledger",
        "period",
        json!({ "state": "closed", "start_date": { "lte": date }, "end_date": { "gte": date } }),
    )
    .await?
    {
        let code = sarbast_posting::st::str_of(&p, "code")
            .unwrap_or("")
            .to_string();
        return Err(Code::PeriodClosed.with(
            format!("the period {code} is closed"),
            &[("date", date.clone()), ("period", code)],
        ));
    }

    // a replay with the same client key returns the stored entry before a number is taken
    let key = ctx.idempotency_key.clone().unwrap_or_default();
    let (source_kind, source_id) = if key.is_empty() {
        (String::new(), String::new())
    } else {
        (SOURCE_KIND.to_string(), key)
    };
    let number = if source_kind.is_empty() || !replayed(ctx, &source_id).await? {
        take_number(ctx).await?
    } else {
        None
    };
    let entry = post(
        ctx,
        EntryDraft {
            date,
            memo,
            source_kind,
            source_id,
            purpose: "journal".into(),
            number,
            lines,
        },
    )
    .await?;
    Ok(json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }))
}

async fn replayed(ctx: &Ctx, source_id: &str) -> Result<bool> {
    Ok(sarbast_posting::st::find_one(
        ctx,
        "ledger",
        "journal_entry",
        json!({ "source_kind": SOURCE_KIND, "source_id": source_id, "state": "posted" }),
    )
    .await?
    .is_some())
}

/// The next `journal` number, or none when the series is not set up.
async fn take_number(ctx: &Ctx) -> Result<Option<String>> {
    match numbering::next(ctx, "journal").await {
        Ok(n) => Ok(Some(n.text)),
        Err(e) if Code::parse(&e.code) == Some(Code::NotFound) => Ok(None),
        Err(e) => Err(e),
    }
}

/// `sb_ledger.journal.reverse {entry_id, date, memo?}`: post the mirror entry of a posted entry.
pub async fn reverse_journal(ctx: &Ctx, input: &Value) -> Result<Value> {
    // one transaction: the number, the entry and its lines commit together or not at all
    sotun_engine::unit(ctx, reverse_journal_in_unit(ctx, input)).await
}

async fn reverse_journal_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = util::uuid_field(input, "entry_id")?;
    let date = input
        .get("date")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let memo = input.get("memo").and_then(Value::as_str);
    let entry = reverse(ctx, id, date, memo).await?;
    Ok(json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }))
}
