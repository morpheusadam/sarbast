//! Sales & Inventory: what one sale made, from the cost actually posted with it. Posted returns of
//! the sale come off it. A figure that would be a guess is left out altogether: a line typed by
//! hand, goods that left at no cost or before they had come in, a bought service with no posted
//! cost.

use std::collections::HashMap;

use rust_decimal::Decimal;
use sarbast_posting::{sql, st};
use sarbast_stock::item::tracked;
use sarbast_stock::moves;
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::invoice::{SOURCE, lines_of, returns_of};

/// In base minor units; `None` when the caller may not see cost or no honest figure exists.
/// `lines` and `items` are the sale's own: a return can only bring back what was sold.
pub(crate) async fn of(
    ctx: &Ctx,
    sale: &Record,
    lines: &[Record],
    items: &HashMap<Uuid, Record>,
) -> Result<Option<i128>> {
    if st::str_of(sale, "kind") != Some("sale")
        || st::str_of(sale, "state") != Some("posted")
        || !sarbast_posting::shop_roles::sees_cost(ctx, false).await?
    {
        return Ok(None);
    }
    let id = st::id_of(sale)?;
    // an edit gives the goods out again before the older version gives them back
    let replaced = match st::uuid_of(sale, "replaces") {
        Some(old) => moves::moves_of(ctx, SOURCE, old).await?,
        None => Vec::new(),
    };
    let Some(mut profit) = side(ctx, sale, lines, items, Some(&replaced)).await? else {
        return Ok(None);
    };
    for back in returns_of(ctx, id).await? {
        if st::str_of(&back, "state") != Some("posted") {
            continue;
        }
        let lines = lines_of(ctx, st::id_of(&back)?).await?;
        let Some(less) = side(ctx, &back, &lines, items, None).await? else {
            return Ok(None);
        };
        profit -= less;
    }
    Ok(Some(profit))
}

/// Takings without tax less the posted cost of one document; `going_out` is set for the sale
/// itself, whose goods must have been in stock when they left.
async fn side(
    ctx: &Ctx,
    doc: &Record,
    lines: &[Record],
    items: &HashMap<Uuid, Record>,
    going_out: Option<&[Record]>,
) -> Result<Option<i128>> {
    let id = st::id_of(doc)?;
    let moved = moves::moves_of(ctx, SOURCE, id).await?;
    let mut cost = 0i128;
    for line in lines {
        let Some((item, known)) = st::uuid_of(line, "item").and_then(|i| Some((i, items.get(&i)?)))
        else {
            return Ok(None);
        };
        let source = format!(
            "{id}:{}",
            line.get("seq")
                .and_then(serde_json::Value::as_i64)
                .unwrap_or(0)
        );
        let Some(mv) = moved
            .iter()
            .find(|m| st::str_of(m, "source_id") == Some(source.as_str()))
        else {
            // nothing left the stock: right for a service nothing was paid for, unknown otherwise
            if tracked(known) || st::minor_of(known, "cost_minor") != 0 {
                return Ok(None);
            }
            continue;
        };
        let unit_cost = st::minor_of(mv, "unit_cost_minor");
        if unit_cost <= 0 {
            return Ok(None);
        }
        if let Some(replaced) = going_out
            && sold_short(ctx, item, st::id_of(mv)?, replaced).await?
        {
            return Ok(None);
        }
        cost += moves::value_of(sarbast_party::util::dec_of(mv, "qty"), unit_cost);
    }
    Ok(Some(
        st::minor_of(doc, "total_minor") - st::minor_of(doc, "tax_minor") - cost,
    ))
}

/// Was more of `item` out than had come in once the move `at` was written? Its cost was then a
/// stand-in that a later purchase corrects elsewhere in the books.
async fn sold_short(ctx: &Ctx, item: Uuid, at: Uuid, replaced: &[Record]) -> Result<bool> {
    let m = sql::table(ctx, "stock", "stock_move")?;
    let mut tx = sql::read_tx(ctx).await?;
    let held: String = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select coalesce(sum(case when direction = 'in' then qty::numeric else -(qty::numeric) end), 0)::text \
         from {m} where item = $1 and id <= $2 and state = 'posted' and archived_at is null"
    )))
    .bind(item)
    .bind(at)
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    let given_back: Decimal = replaced
        .iter()
        .filter(|m| {
            st::uuid_of(m, "item") == Some(item) && st::str_of(m, "direction") == Some("out")
        })
        .map(|m| sarbast_party::util::dec_of(m, "qty"))
        .sum();
    Ok(held.parse::<Decimal>().unwrap_or(Decimal::ZERO) + given_back < Decimal::ZERO)
}
