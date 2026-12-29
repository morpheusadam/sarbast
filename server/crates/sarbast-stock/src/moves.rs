//! Stock moves: the posting API other areas call (receive, issue, reverse) and the recent-moves
//! list (UI `StockMove`).
//!
//! A move is idempotent on `(source_kind, source_id)`: calling again with the same source returns
//! the move already written. `source_id` is `<document id>:<line no>`.
//! Cost is a moving average kept on `item.cost_minor`: a receipt re-averages it, an issue takes
//! the current cost.

use std::collections::HashMap;

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_party::util::{dec_of, dec_str, field_err, text};
use sarbast_posting::num::div_round_decimal;
use sarbast_posting::records::{self, STOCK_ITEM, STOCK_MOVE};
use sarbast_posting::{Code, Mode, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::item::{on_hand, on_hand_in, tracked};

/// `source_kind` of stock-count adjustments.
pub const COUNT_SOURCE: &str = "stock.count";
/// `source_kind` of stock booked with a new item.
pub const OPENING_SOURCE: &str = "stock.opening";
/// `source_kind` of the two moves of a transfer line.
pub const TRANSFER_SOURCE: &str = "stock.transfer";
/// `source_kind` of the moves that undo a transfer.
pub const TRANSFER_VOID_SOURCE: &str = "stock.transfer.void";

/// One move to write.
#[derive(Debug, Clone)]
pub struct Move<'a> {
    pub date: &'a str,
    pub item: Uuid,
    pub qty: Decimal,
    /// Cost per unit in base minor units. Used by [`receive`]; [`issue`] takes the item cost.
    pub unit_cost_minor: i128,
    pub source_kind: &'a str,
    pub source_id: &'a str,
    pub doc_no: &'a str,
    /// Where the goods are; `None` = the default warehouse.
    pub warehouse: Option<Uuid>,
}

/// What a move did.
#[derive(Debug, Clone)]
pub struct Moved {
    /// The move record; `None` for an item whose stock is not tracked (a service).
    pub record: Option<Record>,
    /// Value of the move in base minor units (`qty x unit cost`, rounded half up).
    pub value_minor: i128,
}

/// The warehouse a document uses when it names none: the one marked default, else `MAIN`,
/// created on first use.
pub async fn main_warehouse(ctx: &Ctx) -> Result<Uuid> {
    let marked = json!({ "is_default": true });
    if let Some(w) = st::find_one(ctx, "stock", "warehouse", marked).await? {
        return st::id_of(&w);
    }
    for _ in 0..3 {
        if let Some(w) = st::find_one(ctx, "stock", "warehouse", json!({ "code": "MAIN" })).await? {
            return st::id_of(&w);
        }
        let r = st::rec(json!({ "code": "MAIN", "name": "Main warehouse", "active": true }));
        match st::create(ctx, "stock", "warehouse", &r, &[]).await {
            Ok(w) => return st::id_of(&w),
            Err(e) if st::is_duplicate(&e) => continue,
            Err(e) => return Err(sarbast_posting::errors::map_store(e)),
        }
    }
    Err(sotun_types::Error::internal())
}

/// `qty x unit_cost`, rounded half up to whole minor units.
pub fn value_of(qty: Decimal, unit_cost_minor: i128) -> i128 {
    (qty * Decimal::from_i128_with_scale(unit_cost_minor, 0))
        .round_dp_with_strategy(0, rust_decimal::RoundingStrategy::MidpointAwayFromZero)
        .to_i128()
        .unwrap_or(0)
}

fn check_qty(qty: Decimal) -> Result<()> {
    if qty <= Decimal::ZERO {
        return Err(Code::Validation.with(
            "the quantity must be more than zero",
            &[("field", "qty".into())],
        ));
    }
    Ok(())
}

async fn existing(ctx: &Ctx, m: &Move<'_>) -> Result<Option<Record>> {
    st::find_one(
        ctx,
        "stock",
        "stock_move",
        json!({ "source_kind": m.source_kind, "source_id": m.source_id }),
    )
    .await
}

pub(crate) async fn place(ctx: &Ctx, m: &Move<'_>) -> Result<Uuid> {
    match m.warehouse {
        Some(w) => Ok(w),
        None => main_warehouse(ctx).await,
    }
}

/// Write one move as it is: no cost change and no check of the stock (the callers do both).
pub(crate) async fn write(
    ctx: &Ctx,
    m: &Move<'_>,
    direction: &str,
    unit_cost: i128,
) -> Result<Record> {
    let warehouse = place(ctx, m).await?;
    records::create(
        ctx,
        &STOCK_MOVE,
        st::rec(json!({
            "date": m.date,
            "item": m.item.to_string(),
            "warehouse": warehouse.to_string(),
            "direction": direction,
            "qty": m.qty.to_string(),
            "unit_cost_minor": unit_cost.to_string(),
            "source_kind": m.source_kind,
            "source_id": m.source_id,
            "doc_no": m.doc_no,
            "state": "posted",
        })),
    )
    .await
}

fn moved(r: Record) -> Moved {
    let v = value_of(dec_of(&r, "qty"), st::minor_of(&r, "unit_cost_minor"));
    Moved {
        record: Some(r),
        value_minor: v,
    }
}

/// Stock in at `unit_cost_minor`; the item's moving-average cost is updated.
pub async fn receive(ctx: &Ctx, m: &Move<'_>) -> Result<Moved> {
    check_qty(m.qty)?;
    if let Some(r) = existing(ctx, m).await? {
        return Ok(moved(r));
    }
    let item = st::get(ctx, "stock", "item", m.item).await?;
    if !tracked(&item) {
        return Ok(Moved {
            record: None,
            value_minor: value_of(m.qty, m.unit_cost_minor),
        });
    }
    let before = on_hand(ctx, m.item).await?;
    let r = write(ctx, m, "in", m.unit_cost_minor).await?;
    let qty = m.qty;
    let unit_cost = m.unit_cost_minor;
    records::modify(ctx, &STOCK_ITEM, m.item, |cur| {
        let old = Decimal::from_i128_with_scale(st::minor_of(cur, "cost_minor"), 0);
        let new = if before <= Decimal::ZERO {
            Decimal::from_i128_with_scale(unit_cost, 0)
        } else {
            let total = before * old + qty * Decimal::from_i128_with_scale(unit_cost, 0);
            div_round_decimal(total, before + qty, 0, Mode::HalfUp).unwrap_or(old)
        };
        st::rec(json!({ "cost_minor": new.trunc().to_string() }))
    })
    .await?;
    Ok(moved(r))
}

/// True when the company allows stock to go below zero (setting `allow_negative_stock`, TD-053).
pub async fn negative_allowed(ctx: &Ctx) -> Result<bool> {
    Ok(st::list(ctx, "setup", "company", None, &[], 1)
        .await?
        .first()
        .is_some_and(|c| st::bool_of(c, "allow_negative_stock")))
}

/// `insufficient_stock` with params `item`, `on_hand` and `requested`.
pub fn short_stock(item: &Record, have: Decimal, want: Decimal) -> sotun_types::Error {
    let code = st::str_of(item, "code").unwrap_or("").to_string();
    Code::InsufficientStock.with(
        format!(
            "only {} of item `{code}` in stock, {} requested",
            dec_str(have),
            dec_str(want)
        ),
        &[
            ("item", code),
            ("on_hand", dec_str(have)),
            ("requested", dec_str(want)),
        ],
    )
}

/// Stock out at the item's current cost. Not enough stock of a tracked item is
/// `insufficient_stock` with params `item`, `on_hand` and `requested`.
pub async fn issue(ctx: &Ctx, m: &Move<'_>) -> Result<Moved> {
    check_qty(m.qty)?;
    if let Some(r) = existing(ctx, m).await? {
        return Ok(moved(r));
    }
    let item = st::get(ctx, "stock", "item", m.item).await?;
    let cost = st::minor_of(&item, "cost_minor");
    if !tracked(&item) {
        return Ok(Moved {
            record: None,
            value_minor: value_of(m.qty, cost),
        });
    }
    let have = on_hand_in(ctx, m.item, place(ctx, m).await?).await?;
    if have < m.qty && !negative_allowed(ctx).await? {
        return Err(short_stock(&item, have, m.qty));
    }
    Ok(moved(write(ctx, m, "out", cost).await?))
}

/// The posted moves of one document (`source_id` starting with `<doc_id>:`).
pub async fn moves_of(ctx: &Ctx, source_kind: &str, doc_id: Uuid) -> Result<Vec<Record>> {
    st::list_all(
        ctx,
        "stock",
        "stock_move",
        Some(json!({
            "source_kind": source_kind,
            "source_id": { "like": format!("{doc_id}:%") },
            "state": "posted",
        })),
        &["source_id"],
    )
    .await
}

/// Undo one move with the opposite move (same quantity and unit cost) under `source_kind`.
/// Undoing a receipt needs the stock still on hand (a receipt that was partly sold cannot be
/// taken back), and it puts the item's moving-average cost back as it was before the receipt.
pub async fn reverse_move(ctx: &Ctx, mv: &Record, source_kind: &str, date: &str) -> Result<Moved> {
    let item = st::uuid_of(mv, "item").ok_or_else(sotun_types::Error::internal)?;
    let source_id = st::str_of(mv, "source_id").unwrap_or("").to_string();
    let doc_no = st::str_of(mv, "doc_no").unwrap_or("").to_string();
    let m = Move {
        date,
        item,
        qty: dec_of(mv, "qty"),
        unit_cost_minor: st::minor_of(mv, "unit_cost_minor"),
        source_kind,
        source_id: &source_id,
        doc_no: &doc_no,
        warehouse: st::uuid_of(mv, "warehouse"),
    };
    if st::str_of(mv, "direction") == Some("in") {
        if let Some(r) = existing(ctx, &m).await? {
            return Ok(moved(r));
        }
        let have = on_hand(ctx, item).await?;
        let here = on_hand_in(ctx, item, place(ctx, &m).await?).await?;
        if here < m.qty {
            let code = st::get(ctx, "stock", "item", item)
                .await
                .ok()
                .and_then(|r| st::str_of(&r, "code").map(str::to_string))
                .unwrap_or_default();
            return Err(Code::InsufficientStock.with(
                format!("the stock received for item `{code}` has already gone out"),
                &[
                    ("item", code),
                    ("on_hand", dec_str(here)),
                    ("requested", dec_str(m.qty)),
                ],
            ));
        }
        let r = write(ctx, &m, "out", m.unit_cost_minor).await?;
        // Taking a receipt back takes its value out of the stock too, so the moving average
        // goes back to what it was without that receipt (the exact inverse of `receive`).
        let qty = m.qty;
        let unit_cost = Decimal::from_i128_with_scale(m.unit_cost_minor, 0);
        records::modify(ctx, &STOCK_ITEM, item, |cur| {
            let avg = Decimal::from_i128_with_scale(st::minor_of(cur, "cost_minor"), 0);
            let left = have - qty;
            let pool = have * avg - qty * unit_cost;
            // nothing left, or earlier issues were costed above this receipt so no sane
            // average remains: keep the last cost rather than write a wrong one
            let new = if left <= Decimal::ZERO || pool <= Decimal::ZERO {
                avg
            } else {
                div_round_decimal(pool, left, 0, Mode::HalfUp).unwrap_or(avg)
            };
            st::rec(json!({ "cost_minor": new.trunc().to_string() }))
        })
        .await?;
        Ok(moved(r))
    } else {
        receive(ctx, &m).await
    }
}

/// Ids and names of every record of a stock model.
pub(crate) async fn names(ctx: &Ctx, model: &str) -> Result<HashMap<Uuid, String>> {
    Ok(st::list_all(ctx, "stock", model, None, &[])
        .await?
        .iter()
        .filter_map(|r| {
            Some((
                st::id_of(r).ok()?,
                st::str_of(r, "name").unwrap_or("").to_string(),
            ))
        })
        .collect())
}

/// `sb_stock.stock.moves` `{item_id?, warehouse_id?, from?, to?, limit?}` -> `StockMove[]`: posted
/// moves, newest first (80 unless `limit` says otherwise, 1000 at most).
pub async fn recent(ctx: &Ctx, input: Value) -> Result<Value> {
    let mut f = json!({ "state": "posted" });
    for (key, field) in [("item_id", "item"), ("warehouse_id", "warehouse")] {
        if let Some(id) = id_input(&input, key)? {
            f[field] = json!(id.to_string());
        }
    }
    let mut range = serde_json::Map::new();
    for (key, op) in [("from", "gte"), ("to", "lte")] {
        if let Some(d) = text(&input, key) {
            let d = sarbast_posting::posting::check_date(&d)
                .map_err(|_| field_err(key, "validation", "the date must be YYYY-MM-DD"))?;
            range.insert(op.into(), json!(d));
        }
    }
    if !range.is_empty() {
        f["date"] = Value::Object(range);
    }
    let limit = input
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(80)
        .clamp(1, 1000) as usize;
    let sort = ["-date", "-created_at"];
    let mut moves = if limit <= 80 {
        st::list(ctx, "stock", "stock_move", Some(f), &sort, 80).await?
    } else {
        st::list_all(ctx, "stock", "stock_move", Some(f), &sort).await?
    };
    moves.truncate(limit);
    // the names of the goods on these rows only, not of the whole catalogue
    let ids: Vec<Uuid> = moves
        .iter()
        .filter_map(|r| st::uuid_of(r, "item"))
        .collect();
    let items = sql::column_of(ctx, "stock", "item", "name", &ids).await?;
    let places = names(ctx, "warehouse").await?;
    let of = |m: &HashMap<Uuid, String>, id: Option<Uuid>| {
        id.and_then(|i| m.get(&i)).cloned().unwrap_or_default()
    };
    let out: Vec<Value> = moves
        .iter()
        .map(|r| {
            let (item, place) = (st::uuid_of(r, "item"), st::uuid_of(r, "warehouse"));
            let qty = dec_of(r, "qty");
            let out_dir = st::str_of(r, "direction") == Some("out");
            let source = st::str_of(r, "source_kind").unwrap_or("");
            let signed = if out_dir { -qty } else { qty };
            let (kind, qty) = match source {
                COUNT_SOURCE => ("adjust", signed),
                TRANSFER_SOURCE | TRANSFER_VOID_SOURCE => ("transfer", signed),
                _ if out_dir => ("out", qty),
                _ => ("in", qty),
            };
            let doc = st::str_of(r, "source_id")
                .and_then(|s| s.split(':').next())
                .filter(|_| source.starts_with("trade.invoice"))
                .unwrap_or("");
            json!({
                "id": st::id_of(r).map(|i| i.to_string()).unwrap_or_default(),
                "date": st::str_of(r, "date").unwrap_or(""),
                "item_id": item.map(|i| i.to_string()).unwrap_or_default(),
                "item_name": of(&items, item),
                "warehouse_id": place.map(|i| i.to_string()).unwrap_or_default(),
                "warehouse_name": of(&places, place),
                "doc_no": st::str_of(r, "doc_no").unwrap_or(""),
                "invoice_id": doc,
                "kind": kind,
                "qty": dec_str(qty),
            })
        })
        .collect();
    Ok(Value::Array(out))
}

/// An optional record id of the input; anything that is not an id is a `validation` error on it.
pub(crate) fn id_input(input: &Value, k: &str) -> Result<Option<Uuid>> {
    text(input, k)
        .map(|s| Uuid::parse_str(&s))
        .transpose()
        .map_err(|_| field_err(k, "validation", "this is not an id"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values() {
        assert_eq!(value_of(Decimal::new(25, 1), 3), 8); // 7.5 -> 8
        assert_eq!(value_of(Decimal::new(2, 0), 1500), 3000);
        assert_eq!(value_of(Decimal::new(1, 3), 400), 0); // 0.4 -> 0
    }
}
