//! "Worth a look" checks of the shop edition: a likely double entry, a price far from the usual
//! one, goods or a cash box below zero. They are computed when the inbox is read, can each be
//! dismissed, and never block anything.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use time::Duration;

use sarbast_ledger::accounts::{AccRow, sums};
use sarbast_posting::{modules, sql};

use crate::util;

/// Id prefix of a computed warning; the rest says what it is about.
pub const PREFIX: &str = "odd:";
/// Days of documents looked at.
const DAYS: i64 = 7;
/// Warnings of one kind at most, so a messy day does not bury the inbox.
const MAX: i64 = 5;

struct Found {
    code: &'static str,
    key: String,
    params: Value,
    doc: Option<String>,
}

/// The open warnings (not yet filtered by what was dismissed). Only the shop edition has them.
pub async fn find(ctx: &Ctx, balances: Option<&[AccRow]>) -> Result<Vec<Value>> {
    if modules::edition_profile(ctx).await? != "inventory" {
        return Ok(Vec::new());
    }
    let today = sarbast_ledger::close::business_date(ctx).await?;
    let since = util::fmt_date(today - Duration::days(DAYS));
    let inv = sql::table(ctx, "trade", "invoice")?;
    let line = sql::table(ctx, "trade", "invoice_line")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let it = sql::table(ctx, "stock", "item")?;
    let mv = sql::table(ctx, "stock", "stock_move")?;
    let pt = sql::table(ctx, "party", "party")?;

    let mut found = Vec::new();
    let mut tx = sql::read_tx(ctx).await?;
    sqlx::query("set local enable_nestloop = off")
        .execute(tx.conn())
        .await?;

    // The same person, amount and day, entered more than once. The walk-in customer is everybody
    // at the counter, so two equal sales there are normal.
    for (table, code) in [(&inv, "double_invoice"), (&pay, "double_payment")] {
        let total = if code == "double_invoice" {
            "d.total_minor"
        } else {
            "d.amount_minor"
        };
        let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
            "select d.kind::text || ':' || d.party::text || ':' || {total}::text || ':' || \
             d.\"date\"::text as key, p.name as name, count(*)::text as count, \
             (array_agg(d.id::text order by d.created_at desc))[1] as doc, d.kind::text as kind \
             from {table} d join {pt} p on p.id = d.party \
             where d.state::text = 'posted' and d.archived_at is null and d.\"date\" >= $1::date \
             and coalesce(p.code::text, '') <> 'WALKIN' \
             group by d.kind, d.party, p.name, {total}, d.\"date\" having count(*) > 1 \
             order by d.\"date\" desc limit {MAX}"
        )))
        .bind(since.clone())
        .fetch_all(tx.conn())
        .await?;
        for r in &rows {
            let sale: String = r.get("kind");
            found.push(Found {
                code,
                key: r.get("key"),
                params: json!({
                    "name": r.get::<String, _>("name"),
                    "count": r.get::<String, _>("count"),
                }),
                doc: (code == "double_invoice" && sale == "sale").then(|| r.get("doc")),
            });
        }
    }

    // A sale line priced more than 40% away from the item's own price. The first condition only
    // lets the lines of the recent days be found by their index instead of reading them all.
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select l.id::text as key, i.id::text as doc, i.number as number, it.name as name, \
         round((l.unit_price_minor - it.sale_price_minor) * 100 / it.sale_price_minor)::text as pct \
         from {line} l join {inv} i on i.id = l.invoice join {it} it on it.id = l.item \
         where l.invoice = any(array(select id from {inv} where \"date\" >= $1::date)) \
           and i.kind::text = 'sale' and i.state::text = 'posted' and i.archived_at is null \
           and l.archived_at is null and i.\"date\" >= $1::date and it.sale_price_minor > 0 \
           and coalesce(it.price_unit::text, '') = '' and l.unit_price_minor > 0 \
           and coalesce(l.pack_size, 0) = 0 \
           and abs(l.unit_price_minor - it.sale_price_minor) * 10 > it.sale_price_minor * 4 \
         order by i.\"date\" desc, i.number desc limit {MAX}"
    )))
    .bind(since)
    .fetch_all(tx.conn())
    .await?;
    for r in &rows {
        found.push(Found {
            code: "odd_price",
            key: r.get("key"),
            params: json!({
                "name": r.get::<String, _>("name"),
                "number": r.get::<String, _>("number"),
                "pct": r.get::<String, _>("pct"),
            }),
            doc: Some(r.get("doc")),
        });
    }

    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select it.id::text || ':' || trim_scale(s.q)::text as key, it.name, \
         trim_scale(s.q)::text as qty \
         from (select item, sum(case when direction::text = 'in' then qty else -qty end) as q \
         from {mv} where state::text = 'posted' and archived_at is null group by item) s \
         join {it} it on it.id = s.item \
         where s.q < 0 and it.archived_at is null and it.track_stock order by s.q limit {MAX}"
    )))
    .fetch_all(tx.conn())
    .await?;
    for r in &rows {
        found.push(Found {
            code: "stock_below_zero",
            key: r.get("key"),
            params: json!({
                "name": r.get::<String, _>("name"),
                "count": r.get::<String, _>("qty"),
            }),
            doc: None,
        });
    }
    tx.commit().await?;

    let cash = util::money_accounts(ctx, true).await?;
    let summed;
    let balances = match balances {
        Some(b) => b,
        None => {
            summed = sums(ctx, None, Some(&util::fmt_date(today))).await?;
            &summed
        }
    };
    for a in balances {
        if !a.is_group && cash.contains(&a.id) && a.balance() < 0 {
            found.push(Found {
                code: "negative_cash",
                // The balance is part of the id: a dismissal does not silence a box for good.
                key: format!("{}:{}", a.id, a.balance()),
                params: json!({ "name": a.name }),
                doc: None,
            });
        }
    }

    let date = util::fmt_date(today);
    Ok(found
        .into_iter()
        .map(|f| {
            json!({
                "id": format!("{PREFIX}{}:{}", f.code, f.key),
                "kind": "exception",
                "code": f.code,
                "params": f.params,
                "created_at": format!("{date}T00:00:00Z"),
                "doc_id": f.doc,
                "status": "open",
            })
        })
        .collect())
}
