//! Stock count: one open count per warehouse collects counted quantities; posting it writes
//! adjustment moves for every difference and one journal entry for their net value
//! (inventory against stock_adjustment). UI `StockCount`. The one-off correction and the opening
//! stock of a new item book through the same function.

use std::collections::HashMap;

use rust_decimal::Decimal;
use sarbast_party::util::{
    base_unit_code, date_input, dec_input, dec_str, field_err, int_str, text, today,
};
use sarbast_posting::errors::map_store;
use sarbast_posting::posting::{AccountRef, check_open};
use sarbast_posting::{EntryDraft, LineDraft, post, st};
use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::item::{levels_all, on_hand_in, tracked, ui_unit};
use crate::moves::{
    COUNT_SOURCE, Move, OPENING_SOURCE, id_input, issue, main_warehouse, names, receive, value_of,
};

/// The warehouse of the input, or the default one. An unknown id is a `not_found`.
pub(crate) async fn warehouse_input(ctx: &Ctx, input: &Value, key: &str) -> Result<Uuid> {
    match id_input(input, key)? {
        Some(id) => st::id_of(&st::get(ctx, "stock", "warehouse", id).await?),
        None => main_warehouse(ctx).await,
    }
}

/// The open count of a warehouse. One without a warehouse is from before there were several, so it
/// belongs to the default one.
async fn open_count(ctx: &Ctx, warehouse: Uuid) -> Result<Option<Record>> {
    let main = main_warehouse(ctx).await?;
    let open = json!({ "status": "open" });
    Ok(
        st::list_all(ctx, "stock", "stock_count", Some(open), &["-date"])
            .await?
            .into_iter()
            .find(|c| st::uuid_of(c, "warehouse").unwrap_or(main) == warehouse),
    )
}

/// One counted item: the quantity found and the stock on hand at that moment. The difference is
/// between those two, so what is sold while the count is open is not lost. A plain string is a
/// count saved before the stock was kept with it.
fn counted_of(v: &Value) -> Option<(Decimal, Option<Decimal>)> {
    let dec = |v: &Value| v.as_str().and_then(|s| s.parse().ok());
    match v {
        Value::Object(o) => Some((o.get("qty").and_then(dec)?, o.get("stock").and_then(dec))),
        v => Some((dec(v)?, None)),
    }
}

fn counts_of(r: Option<&Record>) -> Map<String, Value> {
    r.and_then(|c| c.get("counts"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

/// Active goods whose stock is tracked, by code.
async fn countable(ctx: &Ctx) -> Result<Vec<Record>> {
    let items = st::list_all(
        ctx,
        "stock",
        "item",
        Some(json!({ "active": true })),
        &["code"],
    )
    .await?;
    Ok(items.into_iter().filter(tracked).collect())
}

async fn stock_of(ctx: &Ctx, warehouse: Uuid) -> Result<HashMap<Uuid, Decimal>> {
    Ok(levels_all(ctx)
        .await?
        .into_iter()
        .filter(|(_, w, _)| *w == warehouse)
        .map(|(i, _, q)| (i, q))
        .collect())
}

/// `sb_stock.count.get` `{warehouse_id?}` -> `StockCount`: the open count of the warehouse, or a new
/// one (`id` "new") dated today.
pub async fn get(ctx: &Ctx, input: Value) -> Result<Value> {
    let warehouse = warehouse_input(ctx, &input, "warehouse_id").await?;
    let open = open_count(ctx, warehouse).await?;
    let counts = counts_of(open.as_ref());
    let stock = stock_of(ctx, warehouse).await?;
    let lines: Vec<Value> = countable(ctx)
        .await?
        .iter()
        .filter_map(|r| {
            let id = st::id_of(r).ok()?;
            let counted = counts.get(&id.to_string()).and_then(counted_of);
            let now = stock.get(&id).copied().unwrap_or(Decimal::ZERO);
            Some(json!({
                "item_id": id.to_string(),
                "code": st::str_of(r, "code").unwrap_or(""),
                "name": st::str_of(r, "name").unwrap_or(""),
                "unit": ui_unit(st::str_of(r, "uom")),
                "expected": dec_str(counted.and_then(|c| c.1).unwrap_or(now)),
                "counted": counted.map(|c| dec_str(c.0)),
            }))
        })
        .collect();
    let (id, date) = match &open {
        Some(c) => (
            st::id_of(c)?.to_string(),
            st::str_of(c, "date").unwrap_or("").to_string(),
        ),
        None => ("new".to_string(), today(ctx).await?),
    };
    Ok(json!({
        "id": id,
        "date": date,
        "status": "open",
        "warehouse_id": warehouse.to_string(),
        "lines": lines,
    }))
}

/// `sb_stock.count.list` -> the posted counts and corrections, newest first.
pub async fn list(ctx: &Ctx, _input: Value) -> Result<Value> {
    let posted = Some(json!({ "status": "posted" }));
    let sort = ["-date", "-created_at"];
    let rows = st::list(ctx, "stock", "stock_count", posted, &sort, 80).await?;
    let places = names(ctx, "warehouse").await?;
    let main = main_warehouse(ctx).await?;
    rows.iter()
        .map(|r| {
            let place = st::uuid_of(r, "warehouse").unwrap_or(main);
            Ok(json!({
                "id": st::id_of(r)?.to_string(),
                "date": st::str_of(r, "date").unwrap_or(""),
                "warehouse_id": place.to_string(),
                "warehouse_name": places.get(&place).cloned().unwrap_or_default(),
                "reason": st::str_of(r, "reason").unwrap_or(""),
                "items": counts_of(Some(r)).len(),
            }))
        })
        .collect::<Result<Vec<_>>>()
        .map(Value::Array)
}

/// Checked `lines` of a save: item id -> counted quantity (`None` clears it).
fn parse_lines(
    input: &Value,
    items: &HashMap<Uuid, Record>,
) -> Result<Vec<(Uuid, Option<Decimal>)>> {
    let lines = input
        .get("lines")
        .and_then(Value::as_array)
        .ok_or_else(|| field_err("lines", "validation", "`lines` must be a list"))?;
    let mut out = Vec::with_capacity(lines.len());
    for (i, l) in lines.iter().enumerate() {
        let id = l
            .get("item_id")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<Uuid>().ok())
            .filter(|id| items.contains_key(id))
            .ok_or_else(|| {
                field_err(
                    &format!("lines.{i}.item_id"),
                    "validation",
                    "unknown or untracked item",
                )
            })?;
        let path = format!("lines.{i}.counted");
        let counted = dec_input(l, "counted", &path)?;
        if counted.is_some_and(|c| c < Decimal::ZERO) {
            return Err(field_err(
                &path,
                "validation",
                "a counted quantity cannot be negative",
            ));
        }
        out.push((id, counted));
    }
    Ok(out)
}

/// Write the merged counts to the open count (created when there is none).
async fn store_counts(
    ctx: &Ctx,
    open: Option<Record>,
    date: Option<String>,
    warehouse: Uuid,
    counts: Map<String, Value>,
) -> Result<Record> {
    match open {
        Some(c) => {
            let mut patch = json!({ "counts": counts });
            if let Some(d) = date {
                patch["date"] = json!(d);
            }
            st::update(
                ctx,
                "stock",
                "stock_count",
                st::id_of(&c)?,
                st::version_of(&c),
                &st::rec(patch),
                &[],
            )
            .await
        }
        None => {
            let date = match date {
                Some(d) => d,
                None => today(ctx).await?,
            };
            create_count(
                ctx,
                json!({
                    "date": date,
                    "status": "open",
                    "warehouse": warehouse.to_string(),
                    "counts": counts,
                }),
            )
            .await
        }
    }
}

async fn create_count(ctx: &Ctx, v: Value) -> Result<Record> {
    st::create(ctx, "stock", "stock_count", &st::rec(v), &[])
        .await
        .map_err(map_store)
}

/// `sb_stock.count.save` `{lines: [{item_id, counted}], post, date?, warehouse_id?}` -> `{ok: true}`.
/// With `post` the differences against stock on hand are booked and the count is closed.
pub async fn save(ctx: &Ctx, input: Value) -> Result<Value> {
    sotun_engine::unit(ctx, Box::pin(save_in_unit(ctx, input))).await
}

async fn save_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    let items: HashMap<Uuid, Record> = countable(ctx)
        .await?
        .into_iter()
        .filter_map(|r| Some((st::id_of(&r).ok()?, r)))
        .collect();
    let lines = parse_lines(&input, &items)?;
    let date = match input.get("date") {
        None | Some(Value::Null) => None,
        Some(_) => Some(date_input(ctx, &input).await?),
    };
    let warehouse = warehouse_input(ctx, &input, "warehouse_id").await?;
    let stock = stock_of(ctx, warehouse).await?;
    let open = open_count(ctx, warehouse).await?;
    let shop = sarbast_posting::shop_roles::shop_edition(ctx).await?;
    let mut counts = counts_of(open.as_ref());
    for (id, c) in &lines {
        let key = id.to_string();
        let Some(q) = c else {
            counts.remove(&key);
            continue;
        };
        // a screen sends every line again; an unchanged one keeps the stock it was counted against
        if counts.get(&key).and_then(counted_of).map(|c| c.0) != Some(*q) {
            let now = stock.get(id).copied().unwrap_or(Decimal::ZERO);
            // Sales & Inventory compares with the stock as it was when the number was typed
            let typed = if shop {
                json!({ "qty": dec_str(*q), "stock": dec_str(now) })
            } else {
                json!(dec_str(*q))
            };
            counts.insert(key, typed);
        }
    }
    let count = store_counts(ctx, open, date, warehouse, counts.clone()).await?;
    if input.get("post").and_then(Value::as_bool) == Some(true) {
        let mut diffs = Vec::new();
        for (key, v) in &counts {
            let (Ok(id), Some((qty, at))) = (key.parse::<Uuid>(), counted_of(v)) else {
                continue;
            };
            let Some(item) = items.get(&id) else { continue };
            let was = at.unwrap_or_else(|| stock.get(&id).copied().unwrap_or(Decimal::ZERO));
            diffs.push((id, qty - was, st::minor_of(item, "cost_minor")));
        }
        close(ctx, &count, warehouse, diffs).await?;
    }
    Ok(json!({ "ok": true }))
}

/// `sb_stock.count.quick` `{item_id, change | counted, warehouse_id?, reason?, date?}` ->
/// `{ok: true, id, number}`: correct the stock of one item (damage, a gift, a mistake) without a full count.
pub async fn quick(ctx: &Ctx, input: Value) -> Result<Value> {
    sotun_engine::unit(ctx, Box::pin(quick_in_unit(ctx, input))).await
}

async fn quick_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    let missing = || field_err("item_id", "validation", "choose an item");
    let id = id_input(&input, "item_id")?.ok_or_else(missing)?;
    let item = st::get(ctx, "stock", "item", id).await?;
    if !tracked(&item) {
        let msg = "the stock of this item is not counted";
        return Err(field_err("item_id", "validation", msg));
    }
    let warehouse = warehouse_input(ctx, &input, "warehouse_id").await?;
    let date = date_input(ctx, &input).await?;
    let now = on_hand_in(ctx, id, warehouse).await?;
    let (counted, by_change) = match (
        dec_input(&input, "counted", "counted")?,
        dec_input(&input, "change", "change")?,
    ) {
        (Some(c), _) if c >= Decimal::ZERO => (c, false),
        (None, Some(d)) if !d.is_zero() => (now + d, true),
        _ => return Err(field_err("change", "validation", "enter a quantity")),
    };
    // the journal lists goods put in or taken out by hand as `in` and `out`, not as a count
    let counts = json!({ id.to_string(): {
        "qty": dec_str(counted), "stock": dec_str(now), "change": by_change,
    } });
    let count = create_count(
        ctx,
        json!({
            "date": date,
            "status": "open",
            "warehouse": warehouse.to_string(),
            "reason": text(&input, "reason"),
            "counts": counts,
        }),
    )
    .await?;
    // goods received by hand may come with their own price per unit; it moves the average cost
    let cost = match int_str(&input, "unit_cost_minor", "unit_cost_minor")? {
        Some(c) if c < 0 => {
            let msg = "the cost cannot be negative";
            return Err(field_err("unit_cost_minor", "validation", msg));
        }
        // whoever may not see costs may not set one either
        Some(c) if counted > now && sarbast_posting::shop_roles::sees_cost(ctx, true).await? => c,
        _ => st::minor_of(&item, "cost_minor"),
    };
    let diff = (id, counted - now, cost);
    close(ctx, &count, warehouse, vec![diff]).await?;
    // the movement it made; a count that changed nothing answers with the count itself
    let count = st::id_of(&count)?;
    let source = json!({ "source_kind": COUNT_SOURCE, "source_id": format!("{count}:{id}") });
    let moved = st::find_one(ctx, "stock", "stock_move", source).await?;
    let made = moved.as_ref().map(st::id_of).transpose()?.unwrap_or(count);
    Ok(json!({ "ok": true, "id": made, "number": count_number(&date) }))
}

fn count_number(date: &str) -> String {
    format!("SC-{date}")
}

/// Book the differences of a count and close it.
async fn close(
    ctx: &Ctx,
    count: &Record,
    warehouse: Uuid,
    diffs: Vec<(Uuid, Decimal, i128)>,
) -> Result<()> {
    let count_id = st::id_of(count)?;
    let date = st::str_of(count, "date").unwrap_or("").to_string();
    let doc_no = count_number(&date);
    let memo = match st::str_of(count, "reason").filter(|r| !r.is_empty()) {
        Some(reason) => format!("Stock count {doc_no}: {reason}"),
        None => format!("Stock count {doc_no}"),
    };
    let journal = book(
        ctx,
        &Booking {
            date: &date,
            source_kind: COUNT_SOURCE,
            source: count_id,
            contra: "stock_adjustment",
            memo,
            doc_no: &doc_no,
            warehouse,
        },
        diffs,
    )
    .await?;
    let mut patch = json!({ "status": "posted" });
    if let Some(j) = journal {
        patch["journal_entry"] = json!(j.to_string());
    }
    let version = st::version_of(&st::get(ctx, "stock", "stock_count", count_id).await?);
    let patch = st::rec(patch);
    st::update(ctx, "stock", "stock_count", count_id, version, &patch, &[]).await?;
    Ok(())
}

struct Booking<'a> {
    date: &'a str,
    source_kind: &'a str,
    source: Uuid,
    /// The account on the other side of the inventory.
    contra: &'a str,
    memo: String,
    doc_no: &'a str,
    warehouse: Uuid,
}

/// Move the stock of every `(item, difference, unit cost)` and post the net value.
async fn book(
    ctx: &Ctx,
    b: &Booking<'_>,
    diffs: Vec<(Uuid, Decimal, i128)>,
) -> Result<Option<Uuid>> {
    // all the items at once and in id order, before the entry of the count holds anything
    crate::moves::lock(ctx, &diffs.iter().map(|d| d.0).collect::<Vec<_>>()).await?;
    // the journal first: a closed period stops the count before any stock moves
    check_open(ctx, b.date).await?;
    let net: i128 = diffs
        .iter()
        .map(|(_, diff, cost)| {
            let value = value_of(diff.abs(), *cost);
            if *diff > Decimal::ZERO { value } else { -value }
        })
        .sum();
    let journal = if net == 0 {
        None
    } else {
        let unit = base_unit_code(ctx).await?;
        let (dr, cr) = if net > 0 {
            ("inventory", b.contra)
        } else {
            (b.contra, "inventory")
        };
        let e = post(
            ctx,
            EntryDraft {
                date: b.date.to_string(),
                memo: b.memo.clone(),
                source_kind: b.source_kind.into(),
                source_id: b.source.to_string(),
                purpose: "adjust".into(),
                number: None,
                lines: vec![
                    LineDraft::dr(AccountRef::key(dr), &unit, net.abs()),
                    LineDraft::cr(AccountRef::key(cr), &unit, net.abs()),
                ],
                ..Default::default()
            },
        )
        .await?;
        Some(e.id)
    };
    for (id, diff, cost) in diffs {
        if diff.is_zero() {
            continue;
        }
        let source_id = format!("{}:{id}", b.source);
        let m = Move {
            date: b.date,
            item: id,
            qty: diff.abs(),
            unit_cost_minor: cost,
            source_kind: b.source_kind,
            source_id: &source_id,
            doc_no: b.doc_no,
            warehouse: Some(b.warehouse),
        };
        if diff > Decimal::ZERO {
            receive(ctx, &m).await?;
        } else {
            issue(ctx, &m).await?;
        }
    }
    Ok(journal)
}

/// Book the stock a new item starts with, at its cost, against the opening balance.
pub(crate) async fn opening(ctx: &Ctx, item: &Record, qty: Decimal, input: &Value) -> Result<()> {
    let id = st::id_of(item)?;
    let warehouse = warehouse_input(ctx, input, "warehouse_id").await?;
    let date = date_input(ctx, input).await?;
    let code = st::str_of(item, "code").unwrap_or("");
    book(
        ctx,
        &Booking {
            date: &date,
            source_kind: OPENING_SOURCE,
            source: id,
            contra: "opening_balance",
            memo: format!("Opening stock {code}"),
            doc_no: "",
            warehouse,
        },
        vec![(id, qty, st::minor_of(item, "cost_minor"))],
    )
    .await?;
    Ok(())
}
