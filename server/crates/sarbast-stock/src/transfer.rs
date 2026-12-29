//! Transfers: goods that go from one warehouse to another. The company owns the same goods at the
//! same cost before and after, so a transfer moves stock and posts nothing to the ledger. UI
//! `StockTransfer`.

use rust_decimal::Decimal;
use sarbast_party::util::{date_input, dec_input, dec_str, field_err, text};
use sarbast_posting::errors::map_store;
use sarbast_posting::posting::check_open;
use sarbast_posting::{numbering, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::item::{on_hand_in, tracked};
use crate::moves::{
    Move, TRANSFER_SOURCE, TRANSFER_VOID_SOURCE, id_input, lock, names, negative_allowed,
    short_stock, write,
};

/// `sb_stock.transfer.list` -> `StockTransfer[]`, newest first.
pub async fn list(ctx: &Ctx, _input: Value) -> Result<Value> {
    let sort = ["-date", "-number"];
    let rows = st::list_all(ctx, "stock", "stock_transfer", None, &sort).await?;
    let moved: Vec<Uuid> = rows
        .iter()
        .flat_map(|r| lines_of(r).into_iter().map(|l| l.0))
        .collect();
    let items = sql::column_of(ctx, "stock", "item", "name", &moved).await?;
    let places = names(ctx, "warehouse").await?;
    rows.iter()
        .map(|r| {
            let place = |k: &str| st::uuid_of(r, k).unwrap_or_default();
            let lines: Vec<Value> = lines_of(r)
                .into_iter()
                .map(|(item, qty)| {
                    json!({
                        "item_id": item.to_string(),
                        "item_name": items.get(&item).cloned().unwrap_or_default(),
                        "qty": dec_str(qty),
                    })
                })
                .collect();
            let (from, to) = (place("from_warehouse"), place("to_warehouse"));
            Ok(json!({
                "id": st::id_of(r)?.to_string(),
                "number": st::str_of(r, "number").unwrap_or(""),
                "date": st::str_of(r, "date").unwrap_or(""),
                "from_id": from.to_string(),
                "from_name": places.get(&from).cloned().unwrap_or_default(),
                "to_id": to.to_string(),
                "to_name": places.get(&to).cloned().unwrap_or_default(),
                "notes": st::str_of(r, "notes").unwrap_or(""),
                "voided": st::str_of(r, "state") == Some("void"),
                "lines": lines,
            }))
        })
        .collect::<Result<Vec<_>>>()
        .map(Value::Array)
}

fn lines_of(r: &Record) -> Vec<(Uuid, Decimal)> {
    r.get("lines")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|l| {
                    let get = |k| l.get(k).and_then(Value::as_str);
                    Some((get("item")?.parse().ok()?, get("qty")?.parse().ok()?))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// `sb_stock.transfer.save` `{from_id, to_id, lines: [{item_id, qty}], date?, notes?, idem_key?}`
/// -> `{id, number}`. The same `idem_key` gives the same transfer again.
pub async fn save(ctx: &Ctx, input: Value) -> Result<Value> {
    sotun_engine::unit(ctx, Box::pin(save_in_unit(ctx, input))).await
}

async fn save_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    let answer = |r: &Record| -> Result<Value> {
        Ok(json!({ "id": st::id_of(r)?.to_string(), "number": st::str_of(r, "number") }))
    };
    let key = text(&input, "idem_key");
    if let Some(k) = &key {
        let same = json!({ "idem_key": k });
        if let Some(r) = st::find_one(ctx, "stock", "stock_transfer", same).await? {
            return answer(&r);
        }
    }
    let mut ends = [Uuid::nil(); 2];
    for (end, k) in ends.iter_mut().zip(["from_id", "to_id"]) {
        let id =
            id_input(&input, k)?.ok_or_else(|| field_err(k, "validation", "choose a warehouse"))?;
        let w = st::get(ctx, "stock", "warehouse", id).await?;
        if !st::bool_of(&w, "active") {
            return Err(field_err(k, "validation", "this warehouse is not active"));
        }
        *end = id;
    }
    let [from, to] = ends;
    if from == to {
        return Err(field_err(
            "to_id",
            "transfer.same",
            "choose two different warehouses",
        ));
    }
    let date = date_input(ctx, &input).await?;
    check_open(ctx, &date).await?;
    let raw = input.get("lines").and_then(Value::as_array);
    let raw = raw
        .filter(|l| !l.is_empty())
        .ok_or_else(|| field_err("lines", "validation", "add at least one item"))?;
    let mut lines: Vec<(Record, Decimal)> = Vec::with_capacity(raw.len());
    for (i, l) in raw.iter().enumerate() {
        let path = format!("lines.{i}.item_id");
        let id = id_input(l, "item_id")?
            .ok_or_else(|| field_err(&path, "validation", "choose an item"))?;
        let item = st::get(ctx, "stock", "item", id).await?;
        if !tracked(&item) {
            let msg = "the stock of this item is not counted";
            return Err(field_err(&path, "validation", msg));
        }
        let path = format!("lines.{i}.qty");
        let qty = dec_input(l, "qty", &path)?
            .filter(|q| *q > Decimal::ZERO)
            .ok_or_else(|| field_err(&path, "validation", "enter a quantity"))?;
        lines.push((item, qty));
    }
    let number = numbering::next(ctx, "transfer").await?.text;
    let stored: Vec<Value> = lines
        .iter()
        .map(|(it, q)| json!({ "item": st::str_of(it, "id"), "qty": dec_str(*q) }))
        .collect();
    let rec = st::rec(json!({
        "number": number,
        "date": date,
        "from_warehouse": from.to_string(),
        "to_warehouse": to.to_string(),
        "lines": stored,
        "notes": text(&input, "notes"),
        "state": "posted",
        "idem_key": key,
    }));
    let r = st::create(ctx, "stock", "stock_transfer", &rec, &[])
        .await
        .map_err(map_store)?;
    carry(ctx, &r, TRANSFER_SOURCE, from, to, &lines).await?;
    answer(&r)
}

/// `sb_stock.transfer.void` `{id}` -> `{ok: true}`: bring the goods back.
pub async fn void(ctx: &Ctx, input: Value) -> Result<Value> {
    sarbast_posting::limits::check_reversal(ctx).await?;
    sotun_engine::unit(ctx, Box::pin(void_in_unit(ctx, input))).await
}

async fn void_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_input(&input, "id")?
        .ok_or_else(|| field_err("id", "validation", "choose a transfer"))?;
    let r = st::get(ctx, "stock", "stock_transfer", id).await?;
    if st::str_of(&r, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    check_open(ctx, st::str_of(&r, "date").unwrap_or("")).await?;
    let mut lines = Vec::new();
    for (item, qty) in lines_of(&r) {
        lines.push((st::get(ctx, "stock", "item", item).await?, qty));
    }
    let end = |k: &str| st::uuid_of(&r, k).unwrap_or_default();
    let (from, to) = (end("from_warehouse"), end("to_warehouse"));
    carry(ctx, &r, TRANSFER_VOID_SOURCE, to, from, &lines).await?;
    let patch = st::rec(json!({ "state": "void" }));
    let version = st::version_of(&r);
    st::update(ctx, "stock", "stock_transfer", id, version, &patch, &[]).await?;
    Ok(json!({ "ok": true }))
}

/// Move every line out of `from` and into `to` at the item's cost, which stays as it is.
async fn carry(
    ctx: &Ctx,
    doc: &Record,
    source_kind: &str,
    from: Uuid,
    to: Uuid,
    lines: &[(Record, Decimal)],
) -> Result<()> {
    let id = st::id_of(doc)?;
    let negative = negative_allowed(ctx).await?;
    let ids = lines
        .iter()
        .map(|(item, _)| st::id_of(item))
        .collect::<Result<Vec<_>>>()?;
    lock(ctx, &ids).await?;
    for (i, (item, qty)) in lines.iter().enumerate() {
        let item_id = st::id_of(item)?;
        let have = on_hand_in(ctx, item_id, from).await?;
        if have < *qty && !negative {
            return Err(short_stock(item, have, *qty));
        }
        let cost = st::minor_of(item, "cost_minor");
        for (direction, warehouse) in [("out", from), ("in", to)] {
            let source_id = format!("{id}:{}:{direction}", i + 1);
            let m = Move {
                date: st::str_of(doc, "date").unwrap_or(""),
                item: item_id,
                qty: *qty,
                unit_cost_minor: cost,
                source_kind,
                source_id: &source_id,
                doc_no: st::str_of(doc, "number").unwrap_or(""),
                warehouse: Some(warehouse),
            };
            write(ctx, &m, direction, cost).await?;
        }
    }
    Ok(())
}
