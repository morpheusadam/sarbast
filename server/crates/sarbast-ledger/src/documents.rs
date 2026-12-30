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
        // a document waiting for approval is not in the books yet
        "draft" | "pending" => "draft",
        "posted" => "posted",
        _ => "void",
    }
}

/// Short form of a user id (the first block of the uuid); `system` when unknown.
pub fn short_user(id: Option<uuid::Uuid>) -> String {
    id.map(|u| u.to_string()[..8].to_string())
        .unwrap_or_else(|| "system".into())
}

/// Display names of the company's users, by user id; empty when the member list is unavailable.
pub(crate) async fn member_names(ctx: &Ctx) -> std::collections::HashMap<uuid::Uuid, String> {
    let Ok(out) = ctx
        .kernel()
        .execute(ctx.internal(), "sotun.member.list", json!({}))
        .await
    else {
        return Default::default();
    };
    out["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let id: uuid::Uuid = m["user_id"].as_str()?.parse().ok()?;
            let name = m["display_name"].as_str().filter(|s| !s.trim().is_empty());
            let email = m["email"].as_str().filter(|s| !s.trim().is_empty());
            Some((id, name.or(email)?.to_string()))
        })
        .collect()
}

/// The author's display name, else the short id.
fn user_label(
    names: &std::collections::HashMap<uuid::Uuid, String>,
    id: Option<uuid::Uuid>,
) -> String {
    id.and_then(|u| names.get(&u).cloned())
        .unwrap_or_else(|| short_user(id))
}

fn num(row: &sqlx::postgres::PgRow, col: &str) -> i128 {
    row.get::<Option<String>, _>(col)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

/// `sb_ledger.document.list`.
pub async fn list(ctx: &Ctx, number: &str, opening: bool) -> Result<Value> {
    newest(ctx, number, opening, LIMIT).await
}

/// The `limit` newest documents. Each branch of the union takes its own newest, so the whole books
/// are never put in order to show a handful. `opening` keeps only the first-day and capital entries.
pub async fn newest(ctx: &Ctx, number: &str, opening: bool, limit: i64) -> Result<Value> {
    let base = util::base_unit(ctx).await?;
    let mut tx = sql::read_tx(ctx).await?;
    // tenant rows look like one row to the planner: a nested loop would add up the whole
    // table again for every row of a large shop
    sqlx::query("set local enable_nestloop = off")
        .execute(tx.conn())
        .await?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let party = sql::table(ctx, "party", "party")?;
    let unit = sql::table(ctx, "ledger", "unit")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let l = sql::table(ctx, "ledger", "journal_line")?;

    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select docs.*, (select count(*) from {l} dl where dl.entry = docs.je and dl.archived_at is null) as lines, \
                (select he.id from {e} he where he.id = docs.je and he.state::text = 'draft') as held from ( \
           (select i.id, 'invoice' as src, i.kind::text as kind, coalesce(i.number, '') as number, \
                  i.\"date\"::text as d, coalesce(p.name, '') as party_name, u.code as unit, \
                  i.total_minor::text as amount, i.state::text as state, i.created_by, \
                  '' as source_kind, '' as purpose, false as reversible, '' as memo, \
                  (select coalesce(sum(wl.debit_minor), 0)::text from {l} wl join {unit} wu on wu.id = wl.unit where wl.entry = i.journal_entry and wl.archived_at is null and wu.kind::text = 'commodity') as wsum, (select min(wu.code) from {l} wl join {unit} wu on wu.id = wl.unit where wl.entry = i.journal_entry and wl.archived_at is null and wu.kind::text = 'commodity') as wunit, \
                  (select rv.number from {e} rv where rv.reverses = i.journal_entry and rv.archived_at is null limit 1) as reversed_by, i.journal_entry as je  \
           from {inv} i left join {party} p on p.id = i.party \
           left join {unit} u on u.id = i.unit \
           where i.archived_at is null and not $3 \
             and ($2 = '' or position(lower($2) in lower(coalesce(i.number, ''))) > 0) \
           order by i.\"date\" desc, coalesce(i.number, '') desc limit $1) \
           union all \
           (select m.id, 'payment', m.kind::text, coalesce(m.number, ''), m.\"date\"::text, \
                  coalesce(p.name, ''), u.code, m.amount_minor::text, m.state::text, m.created_by, \
                  '', '', false, '', \
                  (select coalesce(sum(wl.debit_minor), 0)::text from {l} wl join {unit} wu on wu.id = wl.unit where wl.entry = m.journal_entry and wl.archived_at is null and wu.kind::text = 'commodity') , (select min(wu.code) from {l} wl join {unit} wu on wu.id = wl.unit where wl.entry = m.journal_entry and wl.archived_at is null and wu.kind::text = 'commodity'), \
                  (select rv.number from {e} rv where rv.reverses = m.journal_entry and rv.archived_at is null limit 1), m.journal_entry  \
           from {pay} m left join {party} p on p.id = m.party \
           left join {unit} u on u.id = m.unit \
           where m.archived_at is null and not $3 \
             and ($2 = '' or position(lower($2) in lower(coalesce(m.number, ''))) > 0) \
           order by m.\"date\" desc, coalesce(m.number, '') desc limit $1) \
           union all \
           (select e.id, 'entry', '', coalesce(e.number, ''), e.\"date\"::text, \
                  coalesce((select p.name from {l} l2 join {party} p on p.id = l2.party \
                            where l2.entry = e.id and l2.archived_at is null \
                            order by l2.seq limit 1), ''), null, \
                  (select coalesce(sum(greatest(n.net, 0)), 0) from ( \
                     select sum(l.base_debit_minor - l.base_credit_minor) as net \
                     from {l} l where l.entry = e.id and l.archived_at is null \
                     group by l.account) n)::text, \
                  e.state::text, e.created_by, coalesce(e.source_kind, ''), \
                  coalesce(e.purpose, ''), \
                  e.reverses is null and e.state::text = 'posted' \
                    and coalesce(e.source_kind, '') in ('', 'ledger.manual', 'ledger.opening', 'gold.sale', 'gold.fixing', 'gold.intake', 'gold.wholesale_tx', 'money.revaluation', 'money.balance'), coalesce(e.memo, ''), \
                  (select coalesce(sum(wl.debit_minor), 0)::text from {l} wl join {unit} wu on wu.id = wl.unit where wl.entry = e.id and wl.archived_at is null and wu.kind::text = 'commodity') , (select min(wu.code) from {l} wl join {unit} wu on wu.id = wl.unit where wl.entry = e.id and wl.archived_at is null and wu.kind::text = 'commodity'), \
                  (select rv.number from {e} rv where rv.reverses = e.id and rv.archived_at is null limit 1), e.id  \
           from {e} e \
           where e.archived_at is null \
             and (not $3 or (e.purpose in ('opening', 'capital') and e.reverses is null)) \
             and not exists (select 1 from {inv} i where i.journal_entry = e.id) \
             and not exists (select 1 from {pay} m where m.journal_entry = e.id) \
             and (e.reverses is null or ( \
               not exists (select 1 from {inv} i where i.journal_entry = e.reverses) \
               and not exists (select 1 from {pay} m where m.journal_entry = e.reverses))) \
             and ($2 = '' or position(lower($2) in lower(coalesce(e.number, ''))) > 0) \
           order by e.\"date\" desc, coalesce(e.number, '') desc limit $1) \
         ) docs \
         order by d desc, number desc \
         limit $1"
    )))
    .bind(limit)
    .bind(number.trim())
    .bind(opening)
    .fetch_all(tx.conn())
    .await?;
    // the header rate of each document's entry: currency, rate, source and date (D3)
    let jes: Vec<uuid::Uuid> = rows
        .iter()
        .filter_map(|r| r.get::<Option<uuid::Uuid>, _>("je"))
        .collect();
    let mut rates: std::collections::HashMap<uuid::Uuid, [Option<String>; 4]> =
        std::collections::HashMap::new();
    if !jes.is_empty() {
        let hdr = sqlx::query(sqlx::AssertSqlSafe(format!(
            "select e.id, u.code as doc_unit, e.rate::text as rate, e.rate_source::text as src, \
                    e.rate_date::text as rd \
             from {e} e left join {unit} u on u.id = e.doc_unit where e.id = any($1)"
        )))
        .bind(&jes)
        .fetch_all(tx.conn())
        .await?;
        for h in &hdr {
            rates.insert(
                h.get("id"),
                [h.get("doc_unit"), h.get("rate"), h.get("src"), h.get("rd")],
            );
        }
    }
    tx.commit().await?;

    let names = member_names(ctx).await;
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
        let [h_unit, h_rate, h_src, h_date] = r
            .get::<Option<uuid::Uuid>, _>("je")
            .and_then(|j| rates.get(&j).cloned())
            .unwrap_or_default();
        out.push(json!({
            "doc_unit": h_unit,
            "rate": h_rate,
            "rate_source": h_src,
            "rate_date": h_date,
            "id": r.get::<uuid::Uuid, _>("id"),
            // the journal entry it posted, for sb_ledger.journal.get; none while not posted
            "entry_id": r.get::<Option<uuid::Uuid>, _>("je"),
            "number": r.get::<String, _>("number"),
            "type": doc_type,
            "date": r.get::<String, _>("d"),
            "party_name": r.get::<String, _>("party_name"),
            "amount": util::money(&unit, num(r, "amount")),
            "status": ui_status(r.get::<Option<String>, _>("state").as_deref().unwrap_or("")),
            "created_by": user_label(&names, r.get("created_by")),
            "approval_entry_id": r.get::<Option<uuid::Uuid>, _>("held"),
            "reversible": r.get::<bool, _>("reversible"),
            "reversed_by": r.get::<Option<String>, _>("reversed_by"),
            "memo": r.get::<String, _>("memo"),
            "lines": r.get::<i64, _>("lines"),
            "weight": match r.get::<Option<String>, _>("wunit") {
                Some(wu) => util::money(&wu, num(r, "wsum")),
                None => Value::Null,
            },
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
        assert_eq!(ui_status("pending"), "draft");
        assert_eq!(ui_status("reversed"), "void");
        assert_eq!(ui_status("rejected"), "void");
        assert_eq!(ui_status("void"), "void");
        assert_eq!(short_user(None), "system");
        assert_eq!(
            short_user(Some(uuid::Uuid::from_u128(0xabcdef12 << 96))),
            "abcdef12"
        );
    }
}
