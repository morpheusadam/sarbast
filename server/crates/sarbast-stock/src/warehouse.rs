//! Warehouses: where the goods are. A company starts with one (`MAIN`), and one is always the
//! default that documents use when they name none. UI `Warehouse`.

use std::collections::HashMap;

use rust_decimal::Decimal;
use sarbast_party::util::{base_unit_code, field_err, money, next_code, text};
use sarbast_posting::errors::map_store;
use sarbast_posting::{sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::item::levels_all;
use crate::moves::{id_input, main_warehouse, value_of};

/// `sb_stock.warehouse.list` -> `Warehouse[]`, the default one first, with the number of items in
/// stock and their value at cost.
pub async fn list(ctx: &Ctx, _input: Value) -> Result<Value> {
    let main = main_warehouse(ctx).await?;
    let unit = base_unit_code(ctx).await?;
    let levels = levels_all(ctx).await?;
    // only the goods that are on a shelf need their cost
    let held = levels.iter().map(|l| l.0).collect::<Vec<_>>();
    let costs: HashMap<Uuid, i128> = sql::column_of(ctx, "stock", "item", "cost_minor", &held)
        .await?
        .into_iter()
        .map(|(id, n)| (id, n.split('.').next().unwrap_or("").parse().unwrap_or(0)))
        .collect();
    let mut totals: HashMap<Uuid, (usize, i128)> = HashMap::new();
    for (item, place, qty) in levels {
        let t = totals.entry(place).or_default();
        t.0 += 1;
        let value = value_of(qty.abs(), costs.get(&item).copied().unwrap_or(0));
        t.1 += if qty < Decimal::ZERO { -value } else { value };
    }
    let open = !sarbast_posting::shop_roles::restricted(ctx);
    if !sarbast_posting::shop_roles::sees_cost(ctx, open).await? {
        // the value of the goods on the shelves is their cost
        totals.values_mut().for_each(|t| t.1 = 0);
    }
    let mut rows = st::list_all(ctx, "stock", "warehouse", None, &["code"]).await?;
    rows.sort_by_key(|r| st::id_of(r).ok() != Some(main));
    rows.iter()
        .map(|r| {
            let id = st::id_of(r)?;
            let (items, value) = totals.get(&id).copied().unwrap_or_default();
            Ok(json!({
                "id": id.to_string(),
                "code": st::str_of(r, "code").unwrap_or(""),
                "name": st::str_of(r, "name").unwrap_or(""),
                "address": st::str_of(r, "address").unwrap_or(""),
                "is_default": id == main,
                "active": st::bool_of(r, "active"),
                "items": items,
                "value": money(&unit, value),
            }))
        })
        .collect::<Result<Vec<_>>>()
        .map(Value::Array)
}

/// `sb_stock.warehouse.save` `{id?, name, code?, address?, active?, is_default?}` -> `{id}`.
pub async fn save(ctx: &Ctx, input: Value) -> Result<Value> {
    sotun_engine::unit(ctx, Box::pin(save_in_unit(ctx, input))).await
}

async fn save_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    let name = text(&input, "name")
        .ok_or_else(|| field_err("name", "validation", "enter a name for the warehouse"))?;
    let id = id_input(&input, "id")?;
    let main = main_warehouse(ctx).await?;
    let all = st::list_all(ctx, "stock", "warehouse", None, &[]).await?;
    let others = || all.iter().filter(|r| st::id_of(r).ok() != id);
    let code = match text(&input, "code") {
        Some(c) => c,
        None => match all.iter().find(|r| st::id_of(r).ok() == id) {
            Some(r) => st::str_of(r, "code").unwrap_or("").to_string(),
            None => next_code("WH-", 2, all.iter().filter_map(|r| st::str_of(r, "code"))),
        },
    };
    for (field, v) in [("name", &name), ("code", &code)] {
        if others().any(|r| st::str_of(r, field) == Some(v.as_str())) {
            return Err(field_err(field, "unique", "another warehouse has this"));
        }
    }
    let active = input.get("active").and_then(Value::as_bool);
    let default = input.get("is_default").and_then(Value::as_bool) == Some(true);
    if active == Some(false) {
        if default || id == Some(main) {
            return Err(field_err(
                "active",
                "warehouse.default",
                "choose another default warehouse first",
            ));
        }
        if levels_all(ctx)
            .await?
            .iter()
            .any(|(_, w, _)| Some(*w) == id)
        {
            return Err(field_err(
                "active",
                "warehouse.has_stock",
                "move the goods out of this warehouse first",
            ));
        }
    }
    let mut v = json!({ "name": name, "code": code });
    if input.get("address").is_some() {
        v["address"] = json!(text(&input, "address"));
    }
    if let Some(a) = active {
        v["active"] = json!(a);
    }
    if default {
        v["active"] = json!(true);
        v["is_default"] = json!(true);
        for r in others().filter(|r| st::bool_of(r, "is_default")) {
            let off = st::rec(json!({ "is_default": false }));
            let (id, version) = (st::id_of(r)?, st::version_of(r));
            st::update(ctx, "stock", "warehouse", id, version, &off, &[]).await?;
        }
    }
    let saved = match id {
        None => st::create(ctx, "stock", "warehouse", &st::rec(v), &[]).await,
        Some(id) => {
            let version = st::version_of(&st::get(ctx, "stock", "warehouse", id).await?);
            st::update(ctx, "stock", "warehouse", id, version, &st::rec(v), &[]).await
        }
    }
    .map_err(map_store)?;
    Ok(json!({ "id": st::id_of(&saved)?.to_string() }))
}
