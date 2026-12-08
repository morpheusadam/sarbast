//! The desk assistant (`sb_setup.assistant.ask`): a keyword router over a few fixed questions,
//! answered from the books. It returns a message key, its parameters (amounts as minor-unit
//! strings) and a link to the page that shows the details; the UI writes the sentence.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use uuid::Uuid;

use sarbast_posting::sql;

use crate::desk;
use crate::util::num;

/// Keyword groups in the order they are tried (Persian, English, Kurdish Sorani).
pub const TOPICS: &[(&str, &[&str])] = &[
    ("sales_today", &["فروش", "sale", "sell", "sold", "فرۆش"]),
    ("top_debtor", &["بده", "طلب", "owe", "receivable", "قەرز"]),
    ("cash", &["صندوق", "نقد", "cash", "پارە"]),
    ("low_stock", &["موجودی", "کم", "stock", "low"]),
];

/// The topic a question is about, `unknown` when no keyword matches.
pub fn topic(question: &str) -> &'static str {
    let q = question.to_lowercase();
    TOPICS
        .iter()
        .find(|(_, words)| words.iter().any(|w| q.contains(w)))
        .map(|(key, _)| *key)
        .unwrap_or("unknown")
}

fn answer(key: &str, params: Value, link: Option<String>) -> Value {
    json!({ "key": key, "params": params, "link": link })
}

/// `sb_setup.assistant.ask`.
pub async fn ask(ctx: &Ctx, input: &Value) -> Result<Value> {
    let question = input.get("question").and_then(Value::as_str).unwrap_or("");
    let d = sarbast_ledger::close::business_date(ctx).await?;
    Ok(match topic(question) {
        "sales_today" => {
            let amount = desk::revenue(ctx, d, d).await?;
            let count = desk::sales_count(ctx, d).await?;
            answer(
                "sales_today",
                json!({ "amount": amount.to_string(), "count": count.to_string() }),
                Some("/sales".into()),
            )
        }
        "top_debtor" => match top_debtor(ctx).await? {
            Some((id, name, amount)) => answer(
                "top_debtor",
                json!({ "name": name, "amount": amount.to_string() }),
                Some(format!("/contacts/{id}")),
            ),
            None => answer("unknown", json!({}), None),
        },
        "cash" => {
            let amount = desk::money_on_hand(ctx, d, true).await?;
            answer(
                "cash",
                json!({ "amount": amount.to_string() }),
                Some("/money".into()),
            )
        }
        "low_stock" => answer(
            "low_stock",
            json!({ "count": low_stock(ctx).await?.to_string() }),
            Some("/stock".into()),
        ),
        _ => answer("unknown", json!({}), None),
    })
}

/// The party owing the most on the receivables account (base units), if anyone owes anything.
async fn top_debtor(ctx: &Ctx) -> Result<Option<(Uuid, String, i128)>> {
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let p = sql::table(ctx, "party", "party")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select p.id, p.name, sum(l.base_debit_minor - l.base_credit_minor)::text as n \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         join {p} p on p.id = l.party \
         where a.system_key = 'ar' and e.state in {states} \
           and e.archived_at is null and l.archived_at is null \
         group by p.id, p.name \
         having sum(l.base_debit_minor - l.base_credit_minor) > 0 \
         order by sum(l.base_debit_minor - l.base_credit_minor) desc, p.name limit 1",
        states = sql::COUNTED_STATES
    )))
    .fetch_optional(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(row.map(|r| (r.get("id"), r.get::<String, _>("name"), num(&r, "n"))))
}

/// Active stock-tracked items with nothing on hand (posted moves in less out is zero or below).
async fn low_stock(ctx: &Ctx) -> Result<i64> {
    let mut tx = sql::read_tx(ctx).await?;
    let it = sql::table(ctx, "stock", "item")?;
    let mv = sql::table(ctx, "stock", "stock_move")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select count(*) as n from {it} it \
         where it.archived_at is null and it.active and it.track_stock \
           and coalesce((select sum(case when m.direction::text = 'in' then m.qty else -m.qty end) \
                         from {mv} m where m.item = it.id and m.state::text = 'posted' \
                           and m.archived_at is null), 0) <= 0"
    )))
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(row.get::<Option<i64>, _>("n").unwrap_or(0))
}
