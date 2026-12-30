//! Saved journal drafts (`sb_ledger.journal.draft_*`): a half-written entry anyone with the
//! journal right can reopen. A draft never touches the ledger; posting it runs the normal journal
//! post and removes the draft in the same transaction.

use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use sarbast_posting::{Code, st};

use crate::util;

/// Most lines one draft holds, and most drafts one list returns.
const MAX_LINES: usize = 200;
const MAX_DRAFTS: u32 = 200;

/// What a stored line may carry: the same keys `journal.post` reads.
const KEYS: [&str; 8] = [
    "account_id",
    "party_id",
    "debit_minor",
    "credit_minor",
    "unit",
    "rate",
    "base_minor",
    "memo",
];

/// `sb_ledger.journal.draft_save {id?, version?, date, memo?, lines}`. A draft may be unbalanced
/// or have lines without an account.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let date = sarbast_posting::posting::check_date(
        input.get("date").and_then(Value::as_str).unwrap_or(""),
    )?;
    let raw = input
        .get("lines")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    if raw.len() > MAX_LINES {
        return Err(Code::Validation.with("too many lines", &[("field", "lines".into())]));
    }
    let lines: Vec<Value> = raw
        .iter()
        .map(|l| {
            let kept: Map<String, Value> = KEYS
                .iter()
                .filter_map(|k| Some(((*k).to_string(), l.get(*k)?.as_str()?.into())))
                .collect();
            Value::Object(kept)
        })
        .collect();
    let memo = input.get("memo").and_then(Value::as_str).unwrap_or("");
    let rec = st::rec(json!({ "date": date, "memo": memo, "lines": lines }));
    let saved = if input.get("id").and_then(Value::as_str).is_some() {
        let id = util::uuid_field(input, "id")?;
        let version = match input.get("version").and_then(Value::as_i64) {
            Some(v) => v,
            None => st::version_of(&st::get(ctx, "ledger", "journal_draft", id).await?),
        };
        st::update(ctx, "ledger", "journal_draft", id, version, &rec, &[]).await?
    } else {
        st::create(ctx, "ledger", "journal_draft", &rec, &[]).await?
    };
    Ok(json!({ "id": st::id_of(&saved)?, "version": st::version_of(&saved) }))
}

/// `sb_ledger.journal.draft_list`: every saved draft, newest date first.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let rows = st::list(ctx, "ledger", "journal_draft", None, &["-date"], MAX_DRAFTS).await?;
    let names = crate::documents::member_names(ctx).await;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        out.push(json!({
            "id": st::id_of(r)?,
            "version": st::version_of(r),
            "date": st::str_of(r, "date").unwrap_or(""),
            "memo": st::str_of(r, "memo").unwrap_or(""),
            "lines": r.get("lines").cloned().unwrap_or_else(|| json!([])),
            "by": st::uuid_of(r, "created_by")
                .and_then(|u| names.get(&u).cloned())
                .unwrap_or_default(),
        }));
    }
    Ok(Value::Array(out))
}

/// `sb_ledger.journal.draft_delete {id}`.
pub async fn delete(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = util::uuid_field(input, "id")?;
    let d = st::get(ctx, "ledger", "journal_draft", id).await?;
    st::delete(ctx, "ledger", "journal_draft", id, st::version_of(&d)).await?;
    Ok(json!({ "ok": true }))
}

/// `sb_ledger.journal.draft_post {id}`: post the draft as it was saved and remove it. A draft that
/// does not balance is refused by the post and stays.
pub async fn post(ctx: &Ctx, input: &Value) -> Result<Value> {
    sotun_engine::unit(ctx, post_in_unit(ctx, input)).await
}

async fn post_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = util::uuid_field(input, "id")?;
    let d = st::get(ctx, "ledger", "journal_draft", id).await?;
    let entry = json!({
        "date": st::str_of(&d, "date").unwrap_or(""),
        "memo": st::str_of(&d, "memo").unwrap_or(""),
        "lines": d.get("lines").cloned().unwrap_or_else(|| json!([])),
    });
    let done = crate::journal::post_journal_in_unit(ctx, &entry).await?;
    st::delete(ctx, "ledger", "journal_draft", id, st::version_of(&d)).await?;
    Ok(done)
}
