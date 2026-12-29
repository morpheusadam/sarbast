//! `sb_money.cashcount.day`: the end of a shop's day. For every cash box: what it held this
//! morning, what came in and went out today, what should be in it now, and the last count.

use sarbast_posting::{sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;

use crate::common::*;
use crate::shop_list::whole;

pub async fn day(ctx: &Ctx) -> Result<Value> {
    let today = today(ctx).await?;
    let base = base_unit(ctx).await?;
    let lines = sql::table(ctx, "ledger", "journal_line")?;
    let entries = sql::table(ctx, "ledger", "journal_entry")?;
    let boxes = st::list_all(
        ctx,
        APP,
        "cash_account",
        Some(json!({ "kind": "cash", "active": true })),
        &["code"],
    )
    .await?;
    let mut units = Units::default();
    let mut out = Vec::with_capacity(boxes.len());
    for r in &boxes {
        let a = cash_acc_of(ctx, r, base, &mut units).await?;
        let (Some(ledger), Some(unit)) = (a.ledger, a.unit_id) else {
            continue;
        };
        let expected = acc_balance(ctx, &a).await?;
        let mut tx = sql::read_tx(ctx).await?;
        let moved = sqlx::query(sqlx::AssertSqlSafe(format!(
            "select coalesce(sum(l.debit_minor), 0)::text as got, \
                    coalesce(sum(l.credit_minor), 0)::text as gave \
             from {lines} l join {entries} e on e.id = l.entry \
             where l.account = $1 and l.unit = $2 and e.\"date\" = $3::date and e.state in {}",
            sql::COUNTED_STATES
        )))
        .bind(ledger)
        .bind(unit)
        .bind(&today)
        .fetch_one(tx.conn())
        .await?;
        tx.commit().await?;
        let got = whole(&moved.get::<String, _>("got"));
        let gave = whole(&moved.get::<String, _>("gave"));
        let last = st::list(
            ctx,
            APP,
            "cash_count",
            Some(json!({ "cash_account": a.id.to_string() })),
            &["-date", "-number"],
            1,
        )
        .await?;
        out.push(json!({
            "account_id": a.id,
            "name": a.name,
            "unit": a.unit,
            "opening": money(&a.unit, expected - got + gave),
            "received": money(&a.unit, got),
            "paid": money(&a.unit, gave),
            "expected": money(&a.unit, expected),
            "last": last.first().map(|c| json!({
                "date": st::str_of(c, "date").unwrap_or(""),
                "counted": money(&a.unit, st::minor_of(c, "counted_minor")),
                "difference": money(&a.unit, st::minor_of(c, "difference_minor")),
            })),
            "denominations": if Some(unit) == base {
                crate::recon::denominations(ctx).await?
            } else {
                Vec::new()
            },
        }));
    }
    Ok(json!({ "date": today, "boxes": out }))
}
