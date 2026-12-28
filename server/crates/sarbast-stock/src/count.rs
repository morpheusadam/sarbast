//! Stock count: one open count per workspace collects counted quantities; posting it writes
//! adjustment moves for every difference and one journal entry for their net value
//! (inventory against stock_adjustment). UI `StockCount`.

use std::collections::HashMap;

use rust_decimal::Decimal;
use sarbast_party::util::{base_unit_code, date_input, dec_input, dec_str, field_err, today};
use sarbast_posting::errors::map_store;
use sarbast_posting::posting::AccountRef;
use sarbast_posting::{EntryDraft, LineDraft, post, st};
use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::item::{on_hand_all, tracked, ui_unit};
use crate::moves::{COUNT_SOURCE, Move, issue, receive, value_of};

async fn open_count(ctx: &Ctx) -> Result<Option<Record>> {
    let open = st::list(
        ctx,
        "stock",
        "stock_count",
        Some(json!({ "status": "open" })),
        &["-date"],
        1,
    )
    .await?;
    Ok(open.into_iter().next())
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

/// `sb_stock.count.get` -> `StockCount`: the open count, or a new one (`id` "new") dated today.
pub async fn get(ctx: &Ctx, _input: Value) -> Result<Value> {
    let open = open_count(ctx).await?;
    let counts = counts_of(open.as_ref());
    let stock = on_hand_all(ctx).await?;
    let lines: Vec<Value> = countable(ctx)
        .await?
        .iter()
        .filter_map(|r| {
            let id = st::id_of(r).ok()?;
            let counted = counts
                .get(&id.to_string())
                .and_then(Value::as_str)
                .map(str::to_string);
            Some(json!({
                "item_id": id.to_string(),
                "code": st::str_of(r, "code").unwrap_or(""),
                "name": st::str_of(r, "name").unwrap_or(""),
                "unit": ui_unit(st::str_of(r, "uom")),
                "expected": dec_str(stock.get(&id).copied().unwrap_or(Decimal::ZERO)),
                "counted": counted,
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
    Ok(json!({ "id": id, "date": date, "status": "open", "lines": lines }))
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
            let r = st::rec(json!({
                "date": date,
                "status": "open",
                "counts": counts,
            }));
            st::create(ctx, "stock", "stock_count", &r, &[])
                .await
                .map_err(map_store)
        }
    }
}

/// `sb_stock.count.save` `{lines: [{item_id, counted}], post, date?}` -> `{ok: true}`.
/// With `post` the differences against stock on hand are booked and the count is closed.
pub async fn save(ctx: &Ctx, input: Value) -> Result<Value> {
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
    let open = open_count(ctx).await?;
    let mut counts = counts_of(open.as_ref());
    for (id, c) in &lines {
        match c {
            Some(q) => counts.insert(id.to_string(), json!(dec_str(*q))),
            None => counts.remove(&id.to_string()),
        };
    }
    let count = store_counts(ctx, open, date, counts.clone()).await?;
    if input.get("post").and_then(Value::as_bool) == Some(true) {
        post_count(ctx, &count, &counts, &items).await?;
    }
    Ok(json!({ "ok": true }))
}

async fn post_count(
    ctx: &Ctx,
    count: &Record,
    counts: &Map<String, Value>,
    items: &HashMap<Uuid, Record>,
) -> Result<()> {
    let count_id = st::id_of(count)?;
    let date = st::str_of(count, "date").unwrap_or("").to_string();
    let doc_no = format!("SC-{date}");
    let stock = on_hand_all(ctx).await?;
    // (item, difference, cost) for every counted item that differs from stock on hand
    let mut diffs = Vec::new();
    let mut net: i128 = 0;
    for (key, v) in counts {
        let (Ok(id), Some(c)) = (key.parse::<Uuid>(), v.as_str()) else {
            continue;
        };
        let Some(item) = items.get(&id) else { continue };
        let counted: Decimal = c.parse().unwrap_or(Decimal::ZERO);
        let diff = counted - stock.get(&id).copied().unwrap_or(Decimal::ZERO);
        if diff.is_zero() {
            continue;
        }
        let cost = st::minor_of(item, "cost_minor");
        let value = value_of(diff.abs(), cost);
        net += if diff > Decimal::ZERO { value } else { -value };
        diffs.push((id, diff, cost));
    }
    // the journal first: a closed period stops the count before any stock moves
    let journal = if net == 0 {
        None
    } else {
        let unit = base_unit_code(ctx).await?;
        let amt = net.abs();
        let (dr, cr) = if net > 0 {
            ("inventory", "stock_adjustment")
        } else {
            ("stock_adjustment", "inventory")
        };
        let e = post(
            ctx,
            EntryDraft {
                date: date.clone(),
                memo: format!("Stock count {doc_no}"),
                source_kind: COUNT_SOURCE.into(),
                source_id: count_id.to_string(),
                purpose: "adjust".into(),
                number: None,
                lines: vec![
                    LineDraft::dr(AccountRef::key(dr), &unit, amt),
                    LineDraft::cr(AccountRef::key(cr), &unit, amt),
                ],
                ..Default::default()
            },
        )
        .await?;
        Some(e.id)
    };
    for (id, diff, cost) in diffs {
        let source_id = format!("{count_id}:{id}");
        let m = Move {
            date: &date,
            item: id,
            qty: diff.abs(),
            unit_cost_minor: cost,
            source_kind: COUNT_SOURCE,
            source_id: &source_id,
            doc_no: &doc_no,
        };
        if diff > Decimal::ZERO {
            receive(ctx, &m).await?;
        } else {
            issue(ctx, &m).await?;
        }
    }
    let mut patch = json!({ "status": "posted" });
    if let Some(j) = journal {
        patch["journal_entry"] = json!(j.to_string());
    }
    let fresh = st::get(ctx, "stock", "stock_count", count_id).await?;
    st::update(
        ctx,
        "stock",
        "stock_count",
        count_id,
        st::version_of(&fresh),
        &st::rec(patch),
        &[],
    )
    .await?;
    Ok(())
}
