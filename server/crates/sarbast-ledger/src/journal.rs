//! Manual journal entries (`sb_ledger.journal.post`, `sb_ledger.journal.reverse`). Every entry
//! goes through `sarbast_posting::post` / `reverse`, which own the balance, period and account
//! rules.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, post_numbered, reverse, st};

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
        // a contact on the line moves their balance (parties are a sub-ledger, exam 133)
        let draft = match util::uuid_field(l, "party_id") {
            Ok(p) => {
                st::get(ctx, "party", "party", p).await?;
                draft.party(p)
            }
            Err(_) => draft,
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

    if let Some(lock) = sarbast_posting::locked_through(ctx).await?
        && date.as_str() <= lock.as_str()
    {
        return Err(Code::PeriodClosed.with(
            format!("the day {lock} is closed; {date} cannot be posted into"),
            &[
                ("date", date.clone()),
                ("period", "day".to_string()),
                ("lock", lock),
            ],
        ));
    }

    // the number is taken last (and not at all on a replay under the same client key)
    let key = ctx.idempotency_key.clone().unwrap_or_default();
    let (source_kind, source_id) = if key.is_empty() {
        (String::new(), String::new())
    } else {
        (SOURCE_KIND.to_string(), key)
    };
    let entry = post_numbered(
        ctx,
        EntryDraft {
            date,
            memo,
            source_kind,
            source_id,
            purpose: "journal".into(),
            number: None,
            lines,
            ..Default::default()
        },
        "journal",
    )
    .await?;
    Ok(json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }))
}

/// `sb_ledger.journal.get {entry_id}`: one entry with its lines, for the document detail view.
pub async fn get_entry(ctx: &Ctx, input: &Value) -> Result<Value> {
    use sarbast_posting::sql;
    use sqlx::Row;
    let id = util::uuid_field(input, "entry_id")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let p = sql::table(ctx, "party", "party")?;
    let mut tx = sql::read_tx(ctx).await?;
    let head = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select coalesce(number, '') as number, \"date\"::text as d, coalesce(memo, '') as memo, \
                state::text as state from {e} where id = $1 and archived_at is null"
    )))
    .bind(id)
    .fetch_optional(tx.conn())
    .await?
    .ok_or_else(|| Code::NotFound.with("no such entry", &[]))?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select a.code as code, a.name as name, coalesce(pp.name, '') as party, u.code as unit, \
                l.debit_minor::text as dr, l.credit_minor::text as cr, coalesce(l.memo, '') as memo \
         from {l} l join {a} a on a.id = l.account join {u} u on u.id = l.unit \
         left join {p} pp on pp.id = l.party \
         where l.entry = $1 and l.archived_at is null order by l.seq"
    )))
    .bind(id)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let lines: Vec<Value> = rows
        .iter()
        .map(|r| {
            let unit: String = r.get("unit");
            let amount =
                |c: &str| util::money(&unit, r.get::<String, _>(c).parse::<i128>().unwrap_or(0));
            json!({
                "account": format!("{} {}", r.get::<String, _>("code"), r.get::<String, _>("name")),
                "party": r.get::<String, _>("party"),
                "debit": amount("dr"),
                "credit": amount("cr"),
                "memo": r.get::<String, _>("memo"),
            })
        })
        .collect();
    Ok(json!({
        "id": id,
        "number": head.get::<String, _>("number"),
        "date": head.get::<String, _>("d"),
        "memo": head.get::<String, _>("memo"),
        "state": head.get::<String, _>("state"),
        "lines": lines,
    }))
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
    let cur = st::get(ctx, "ledger", "journal_entry", id).await?;
    if st::str_of(&cur, "state") == Some("draft") {
        // refusing a held entry is the approver's decision: `sb_ledger.journal.reject`
        return Err(Code::BadTransition.with(
            "a held entry cannot be reversed",
            &[("from", "draft".into()), ("to", "reversed".into())],
        ));
    }
    let entry = reverse(ctx, id, date, memo).await?;
    Ok(json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }))
}

/// `sb_ledger.journal.approve` (FLOW-7.4): approve held entries, the listed ones or every held
/// entry (`all`). Answers `{approved, skipped}`; an entry already approved counts as skipped.
pub async fn approve_entries(ctx: &Ctx, input: &Value) -> Result<Value> {
    // one transaction: every entry and its document are approved together or not at all
    sotun_engine::unit(ctx, approve_in_unit(ctx, input)).await
}

async fn approve_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let mut ids: Vec<uuid::Uuid> = Vec::new();
    if input.get("all").and_then(Value::as_bool) == Some(true) {
        for r in st::list_all(
            ctx,
            "ledger",
            "journal_entry",
            Some(json!({ "state": "draft" })),
            &["date"],
        )
        .await?
        {
            ids.push(st::id_of(&r)?);
        }
    } else {
        for v in input
            .get("entry_ids")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
        {
            ids.push(
                v.as_str()
                    .and_then(|s| s.parse().ok())
                    .ok_or_else(|| Code::Validation.with("entry_ids must be uuids", &[]))?,
            );
        }
    }
    let (mut approved, mut skipped) = (0u32, 0u32);
    for id in ids {
        let posted = sarbast_posting::approve(ctx, id).await?;
        if posted.created {
            release_document(ctx, id).await?;
            approved += 1;
        } else {
            skipped += 1;
        }
    }
    Ok(json!({ "approved": approved, "skipped": skipped }))
}

/// `sb_ledger.journal.reject {entry_id, reason?}` (FLOW-7.4): refuse a held manual entry. An entry
/// that belongs to a document is refused by voiding the document, which also takes back its goods
/// and settled amounts.
pub async fn reject_entry(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = util::uuid_field(input, "entry_id")?;
    let e = st::get(ctx, "ledger", "journal_entry", id).await?;
    let kind = st::str_of(&e, "source_kind").unwrap_or("");
    if !kind.is_empty() && kind != SOURCE_KIND {
        return Err(Code::BadTransition.with(
            "this entry belongs to a document; void the document instead",
            &[("from", kind.to_string()), ("to", "rejected".into())],
        ));
    }
    let reason = input.get("reason").and_then(Value::as_str).map(str::trim);
    sarbast_posting::reject(ctx, id, reason).await?;
    Ok(json!({ "ok": true }))
}

/// FLOW-7.4: a trade invoice, receipt/payment or transfer posted while its entry was held waits in
/// state `pending`; approving the entry makes the document `posted`.
async fn release_document(ctx: &Ctx, entry_id: uuid::Uuid) -> Result<()> {
    let e = st::get(ctx, "ledger", "journal_entry", entry_id).await?;
    let (app, kind) = match st::str_of(&e, "source_kind") {
        Some("trade.invoice") => ("trade", "invoice"),
        Some("money.payment") => ("money", "payment"),
        Some("money.transfer") => ("money", "transfer"),
        _ => return Ok(()),
    };
    let Some(doc_id) = st::str_of(&e, "source_id").and_then(|s| s.parse::<uuid::Uuid>().ok())
    else {
        return Ok(());
    };
    let doc = match st::get(ctx, app, kind, doc_id).await {
        Ok(d) => d,
        Err(_) => return Ok(()),
    };
    if st::str_of(&doc, "state") == Some("pending") {
        st::update(
            ctx,
            app,
            kind,
            doc_id,
            st::version_of(&doc),
            &st::rec(json!({ "state": "posted" })),
            &["state"],
        )
        .await?;
    }
    Ok(())
}
