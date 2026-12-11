//! The document list (`sb_ledger.document.list`): sales and purchase invoices, receipts and
//! payments, and the journal entries that no document owns (manual entries, transfers, reversals
//! of those), newest first, as `DocumentRow[]`.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;

use sarbast_posting::sql;

use crate::accounts::{invoice_doc_type, payment_doc_type, source_doc_type};
use crate::util;

/// Most rows one call returns.
pub const LIMIT: i64 = 500;

/// UI status of a stored document or entry state.
pub fn ui_status(state: &str) -> &'static str {
    match state {
        "draft" => "draft",
        "posted" => "posted",
        _ => "void",
    }
}

/// Short form of a user id (the first block of the uuid); `system` when unknown.
pub fn short_user(id: Option<uuid::Uuid>) -> String {
    id.map(|u| u.to_string()[..8].to_string())
        .unwrap_or_else(|| "system".into())
}

fn num(row: &sqlx::postgres::PgRow, col: &str) -> i128 {
    row.get::<Option<String>, _>(col)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

/// `sb_ledger.document.list`.
pub async fn list(ctx: &Ctx, number: &str) -> Result<Value> {
    let base = util::base_unit(ctx).await?;
    let mut tx = sql::read_tx(ctx).await?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let party = sql::table(ctx, "party", "party")?;
    let unit = sql::table(ctx, "ledger", "unit")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let l = sql::table(ctx, "ledger", "journal_line")?;

    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select * from ( \
           select i.id, 'invoice' as src, i.kind::text as kind, coalesce(i.number, '') as number, \
                  i.\"date\"::text as d, coalesce(p.name, '') as party_name, u.code as unit, \
                  i.total_minor::text as amount, i.state::text as state, i.created_by, \
                  '' as source_kind, '' as purpose, false as reversible \
           from {inv} i left join {party} p on p.id = i.party \
           left join {unit} u on u.id = i.unit \
           where i.archived_at is null \
           union all \
           select m.id, 'payment', m.kind::text, coalesce(m.number, ''), m.\"date\"::text, \
                  coalesce(p.name, ''), u.code, m.amount_minor::text, m.state::text, m.created_by, \
                  '', '', false \
           from {pay} m left join {party} p on p.id = m.party \
           left join {unit} u on u.id = m.unit \
           where m.archived_at is null \
           union all \
           select e.id, 'entry', '', coalesce(e.number, ''), e.\"date\"::text, '', null, \
                  (select coalesce(sum(l.base_debit_minor), 0) from {l} l \
                   where l.entry = e.id and l.archived_at is null)::text, \
                  e.state::text, e.created_by, coalesce(e.source_kind, ''), \
                  coalesce(e.purpose, ''), \
                  e.reverses is null and e.state::text = 'posted' \
                    and coalesce(e.source_kind, '') in ('', 'ledger.manual', 'ledger.opening') \
           from {e} e \
           where e.archived_at is null \
             and not exists (select 1 from {inv} i where i.journal_entry = e.id) \
             and not exists (select 1 from {pay} m where m.journal_entry = e.id) \
             and (e.reverses is null or ( \
               not exists (select 1 from {inv} i where i.journal_entry = e.reverses) \
               and not exists (select 1 from {pay} m where m.journal_entry = e.reverses))) \
         ) docs \
         where position(lower($2) in lower(number)) > 0 or $2 = '' \
         order by d desc, number desc \
         limit $1"
    )))
    .bind(LIMIT)
    .bind(number.trim())
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;

    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let src: String = r.get("src");
        let kind: String = r.get("kind");
        let doc_type = match src.as_str() {
            "invoice" => invoice_doc_type(&kind),
            "payment" => payment_doc_type(&kind),
            _ => {
                let t = source_doc_type(
                    r.get::<String, _>("source_kind").as_str(),
                    r.get::<String, _>("purpose").as_str(),
                );
                // an entry of a document whose link is missing still belongs to that document's
                // area, not to this list
                if matches!(t, "sale" | "purchase" | "receipt" | "payment") {
                    continue;
                }
                t
            }
        };
        let unit = r
            .get::<Option<String>, _>("unit")
            .unwrap_or_else(|| base.clone());
        out.push(json!({
            "id": r.get::<uuid::Uuid, _>("id"),
            "number": r.get::<String, _>("number"),
            "type": doc_type,
            "date": r.get::<String, _>("d"),
            "party_name": r.get::<String, _>("party_name"),
            "amount": util::money(&unit, num(r, "amount")),
            "status": ui_status(r.get::<Option<String>, _>("state").as_deref().unwrap_or("")),
            "created_by": short_user(r.get("created_by")),
            "reversible": r.get::<bool, _>("reversible"),
        }));
    }
    Ok(Value::Array(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn statuses_map_to_the_ui_set() {
        assert_eq!(ui_status("posted"), "posted");
        assert_eq!(ui_status("draft"), "draft");
        assert_eq!(ui_status("reversed"), "void");
        assert_eq!(ui_status("void"), "void");
        assert_eq!(short_user(None), "system");
        assert_eq!(
            short_user(Some(uuid::Uuid::from_u128(0xabcdef12 << 96))),
            "abcdef12"
        );
    }
}
