//! Items: the list with stock on hand, create and edit (UI `Item`, `ItemInput`).

use std::collections::HashMap;

use rust_decimal::Decimal;
use sarbast_party::util::{
    base_unit_code, date_input, dec_input, dec_of, dec_str, field_err, int_str, money, text,
};
use sarbast_posting::errors::map_store;
use sarbast_posting::{Code, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

/// The UI item units (`ItemUnit`).
pub const UNITS: [&str; 5] = ["piece", "gram", "box", "kg", "meter"];

/// The UI unit of a stored `uom` (`pcs`, the model default, and anything unknown read as `piece`).
pub fn ui_unit(uom: Option<&str>) -> &'static str {
    match uom {
        Some(u) => UNITS.iter().copied().find(|x| *x == u).unwrap_or("piece"),
        None => "piece",
    }
}

/// Whether moves of this item change stock (goods with `track_stock`).
pub fn tracked(r: &Record) -> bool {
    st::str_of(r, "kind") != Some("service") && st::bool_of(r, "track_stock")
}

/// Stock on hand per item: posted moves in minus out.
pub async fn on_hand_all(ctx: &Ctx) -> Result<HashMap<Uuid, Decimal>> {
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let q = format!(
        "select item, coalesce(sum(case when direction = 'in' then qty else -qty end), 0)::text \
         from {sm} where state = 'posted' and archived_at is null group by item"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|(id, n)| (id, n.parse().unwrap_or(Decimal::ZERO)))
        .collect())
}

/// Stock on hand of one item.
pub async fn on_hand(ctx: &Ctx, item: Uuid) -> Result<Decimal> {
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let q = format!(
        "select coalesce(sum(case when direction = 'in' then qty else -qty end), 0)::text \
         from {sm} where state = 'posted' and archived_at is null and item = $1"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let (n,): (String,) = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(item)
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(n.parse().unwrap_or(Decimal::ZERO))
}

/// Stock on hand of one item in one warehouse.
pub async fn on_hand_in(ctx: &Ctx, item: Uuid, warehouse: Uuid) -> Result<Decimal> {
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let q = format!(
        "select coalesce(sum(case when direction = 'in' then qty else -qty end), 0)::text \
         from {sm} where state = 'posted' and archived_at is null and item = $1 and warehouse = $2"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let (n,): (String,) = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(item)
        .bind(warehouse)
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(n.parse().unwrap_or(Decimal::ZERO))
}

/// Stock on hand by `(item, warehouse)`, zero left out.
pub async fn levels_all(ctx: &Ctx) -> Result<Vec<(Uuid, Uuid, Decimal)>> {
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let sum = "sum(case when direction = 'in' then qty else -qty end)";
    let q = format!(
        "select item, warehouse, {sum}::text from {sm} \
         where state = 'posted' and archived_at is null group by item, warehouse having {sum} <> 0"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, Uuid, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|(i, w, n)| (i, w, n.parse().unwrap_or(Decimal::ZERO)))
        .collect())
}

/// `sb_stock.stock.levels` -> `[{item_id, warehouse_id, on_hand}]`.
pub async fn levels(ctx: &Ctx, _input: Value) -> Result<Value> {
    Ok(levels_all(ctx)
        .await?
        .into_iter()
        .map(|(i, w, q)| {
            json!({ "item_id": i.to_string(), "warehouse_id": w.to_string(), "on_hand": dec_str(q) })
        })
        .collect())
}

/// A decimal field as text, or null when it is empty.
fn opt_dec(r: &Record, k: &str) -> Value {
    match r.get(k) {
        None | Some(Value::Null) => Value::Null,
        Some(_) => json!(dec_str(dec_of(r, k))),
    }
}

fn opt_money(r: &Record, k: &str, unit: &str) -> Value {
    match r.get(k) {
        None | Some(Value::Null) => Value::Null,
        Some(_) => money(unit, st::minor_of(r, k)),
    }
}

/// The bigger unit an item is also sold in (a carton of 12), or null.
fn pack_of(r: &Record, unit: &str) -> Value {
    let size = dec_of(r, "pack_size");
    if size <= Decimal::ZERO {
        return Value::Null;
    }
    json!({
        "label": st::str_of(r, "pack_label").unwrap_or(""),
        "size": dec_str(size),
        "price": opt_money(r, "pack_price_minor", unit),
        "barcode": st::str_of(r, "pack_barcode").unwrap_or(""),
    })
}

/// One item record as the UI `Item`.
/// The buy price as it was typed, when that was in another currency than the books.
fn buy_of(r: &Record) -> Value {
    match st::str_of(r, "buy_unit") {
        Some(unit) if !unit.is_empty() => json!({
            "price": money(unit, st::minor_of(r, "buy_minor")),
            "rate": st::str_of(r, "buy_rate").unwrap_or(""),
        }),
        _ => Value::Null,
    }
}

pub fn to_ui(r: &Record, unit: &str, on_hand: Decimal) -> Value {
    let own = |k: &str| {
        st::str_of(r, k)
            .filter(|s| !s.is_empty())
            .unwrap_or(unit)
            .to_string()
    };
    let (price_unit, cost_unit) = (own("price_unit"), own("cost_unit"));
    json!({
        "id": st::id_of(r).map(|i| i.to_string()).unwrap_or_default(),
        "code": st::str_of(r, "code").unwrap_or(""),
        "name": st::str_of(r, "name").unwrap_or(""),
        "category": st::str_of(r, "category").unwrap_or(""),
        "unit": ui_unit(st::str_of(r, "uom")),
        "price": money(&price_unit, st::minor_of(r, "sale_price_minor")),
        "cost": money(&cost_unit, st::minor_of(r, "cost_minor")),
        "on_hand": dec_str(on_hand),
        "reorder_level": dec_str(dec_of(r, "reorder_level")),
        "barcode": st::str_of(r, "barcode").unwrap_or(""),
        "active": st::bool_of(r, "active"),
        "tracked": tracked(r),
        "service": st::str_of(r, "kind") == Some("service"),
        "description": st::str_of(r, "description").unwrap_or(""),
        "tax_rate": opt_dec(r, "tax_rate"),
        "unit_label": st::str_of(r, "unit_label").unwrap_or(""),
        "wholesale_price": opt_money(r, "wholesale_price_minor", &price_unit),
        "pack": pack_of(r, &price_unit),
        "buy": buy_of(r),
        "colleague_price": opt_money(r, "colleague_price_minor", &price_unit),
        "has_picture": st::str_of(r, "picture").is_some_and(|p| !p.is_empty()),
    })
}

/// Whether an item answer may carry its cost (outside the shop: all but the restricted roles).
async fn may_see_cost(ctx: &Ctx) -> Result<bool> {
    let open = !sarbast_posting::shop_roles::restricted(ctx);
    sarbast_posting::shop_roles::sees_cost(ctx, open).await
}

fn hide_cost(see: bool, mut item: Value) -> Value {
    if !see {
        drop_cost(&mut item);
    }
    item
}

/// Takes every trace of the buy price out of an item of [`to_ui`].
pub(crate) fn drop_cost(item: &mut Value) {
    item["cost"]["minor"] = json!("0");
    item["buy"] = Value::Null;
}

/// `sb_stock.item.list` -> `Item[]`, by code.
pub async fn list(ctx: &Ctx, _input: Value) -> Result<Value> {
    let unit = base_unit_code(ctx).await?;
    let stock = on_hand_all(ctx).await?;
    let items = sql::all_in_order(ctx, "stock", "item", "true", "code").await?;
    let see = may_see_cost(ctx).await?;
    let out: Vec<Value> = items
        .iter()
        .map(|r| {
            let q = st::id_of(r)
                .ok()
                .and_then(|id| stock.get(&id).copied())
                .unwrap_or(Decimal::ZERO);
            hide_cost(see, to_ui(r, &unit, q))
        })
        .collect();
    Ok(Value::Array(out))
}

/// The checked fields of an `ItemInput`.
#[derive(Debug, Clone)]
pub struct NewItem {
    pub name: String,
    pub code: Option<String>,
    pub category: Option<String>,
    pub unit: String,
    pub price_minor: i128,
    pub cost_minor: i128,
    /// Currency of the price / cost; `None` = the base currency (the stored field stays empty).
    pub price_unit: Option<String>,
    pub cost_unit: Option<String>,
    pub reorder_level: Decimal,
    pub barcode: Option<String>,
    /// The fields only the shop edition shows. An input without the key leaves the field alone, so a
    /// screen that does not know it never clears it.
    pub extra: Record,
}

const EXTRA_TEXT: [(&str, usize); 5] = [
    ("description", 5000),
    ("picture", 60_000),
    ("unit_label", 40),
    ("pack_label", 40),
    ("pack_barcode", 60),
];

/// The optional fields present in the input, checked; blank or null clears the field.
fn extra_fields(input: &Value) -> Result<Record> {
    let mut out = json!({});
    for (k, max) in EXTRA_TEXT {
        if input.get(k).is_some() {
            let v = text(input, k);
            if v.as_ref().is_some_and(|v| v.chars().count() > max) {
                let msg = format!("at most {max} characters");
                return Err(field_err(k, "validation", &msg));
            }
            out[k] = json!(v);
        }
    }
    if let Some(p) = out.get("picture").and_then(Value::as_str)
        && !p.starts_with("data:image/")
    {
        return Err(field_err("picture", "validation", "this is not a picture"));
    }
    for k in [
        "wholesale_price_minor",
        "colleague_price_minor",
        "pack_price_minor",
    ] {
        if input.get(k).is_some() {
            let v = int_str(input, k, k)?;
            if v.is_some_and(|v| v < 0) {
                let msg = format!("`{k}` cannot be negative");
                return Err(field_err(k, "validation", &msg));
            }
            out[k] = json!(v.map(|v| v.to_string()));
        }
    }
    for (k, max) in [("tax_rate", 100), ("pack_size", 1_000_000)] {
        if input.get(k).is_some() {
            let v = dec_input(input, k, k)?;
            if v.is_some_and(|v| v < Decimal::ZERO || v > Decimal::from(max)) {
                let msg = format!("`{k}` must be between 0 and {max}");
                return Err(field_err(k, "validation", &msg));
            }
            out[k] = json!(v.map(dec_str));
        }
    }
    let service = input.get("service").and_then(Value::as_bool);
    let track = input.get("tracked").and_then(Value::as_bool);
    if let Some(s) = service {
        out["kind"] = json!(if s { "service" } else { "goods" });
    }
    if service == Some(true) || track == Some(false) {
        out["track_stock"] = json!(false);
    } else if service.is_some() || track.is_some() {
        out["track_stock"] = json!(true);
    }
    Ok(st::rec(out))
}

/// A currency code read from the input: blank = base; otherwise 2-10 letters/digits, upper-cased.
fn unit_field(input: &Value, k: &str) -> Result<Option<String>> {
    match text(input, k) {
        None => Ok(None),
        Some(u) => {
            let u = u.trim().to_uppercase();
            if u.len() < 2 || u.len() > 10 || !u.chars().all(|c| c.is_ascii_alphanumeric()) {
                return Err(field_err(
                    k,
                    "validation",
                    &format!("`{k}` is not a currency code"),
                ));
            }
            Ok(Some(u))
        }
    }
}

/// `Some(unit)` only when it differs from the base currency (so old rows and base rows look alike).
fn non_base(u: &Option<String>, base: &str) -> Option<String> {
    u.clone().filter(|u| !u.eq_ignore_ascii_case(base))
}

impl NewItem {
    pub fn parse(input: &Value) -> Result<Self> {
        let name = text(input, "name")
            .ok_or_else(|| field_err("name", "item.name_required", "the item name is required"))?;
        let unit = text(input, "unit").unwrap_or_else(|| "piece".into());
        if !UNITS.contains(&unit.as_str()) {
            return Err(field_err(
                "unit",
                "validation",
                "`unit` must be piece, gram, box, kg or meter",
            ));
        }
        let money_field = |k: &str| -> Result<i128> {
            let v = int_str(input, k, k)?.unwrap_or(0);
            if v < 0 {
                return Err(field_err(
                    k,
                    "validation",
                    &format!("`{k}` cannot be negative"),
                ));
            }
            Ok(v)
        };
        let price_minor = money_field("price_minor")?;
        let cost_minor = money_field("cost_minor")?;
        let reorder_level = dec_input(input, "reorder_level", "reorder_level")?.unwrap_or_default();
        if reorder_level.is_sign_negative() && !reorder_level.is_zero() {
            return Err(field_err(
                "reorder_level",
                "validation",
                "`reorder_level` cannot be negative",
            ));
        }
        Ok(Self {
            name,
            code: text(input, "code"),
            category: text(input, "category"),
            unit,
            price_minor,
            cost_minor,
            price_unit: unit_field(input, "price_unit")?,
            cost_unit: unit_field(input, "cost_unit")?,
            reorder_level,
            barcode: text(input, "barcode"),
            extra: extra_fields(input)?,
        })
    }

    fn record(&self, code: &str, base: &str) -> Record {
        let mut v = json!({
            "code": code,
            "name": self.name,
            "kind": "goods",
            "uom": self.unit,
            "sale_price_minor": self.price_minor.to_string(),
            "cost_minor": self.cost_minor.to_string(),
            "track_stock": true,
            "active": true,
            "reorder_level": dec_str(self.reorder_level),
        });
        if let Some(u) = non_base(&self.price_unit, base) {
            v["price_unit"] = json!(u);
        }
        if let Some(u) = non_base(&self.cost_unit, base) {
            v["cost_unit"] = json!(u);
        }
        if let Some(c) = &self.category {
            v["category"] = json!(c);
        }
        if let Some(b) = &self.barcode {
            v["barcode"] = json!(b);
        }
        let mut r = st::rec(v);
        r.extend(self.extra.clone());
        r
    }
}

fn code_taken() -> sotun_types::Error {
    field_err(
        "code",
        "item.code_taken",
        "another item already uses this code",
    )
}

fn barcode_taken() -> sotun_types::Error {
    field_err(
        "barcode",
        "item.barcode_taken",
        "another item already uses this barcode",
    )
}

/// A barcode, of the unit or of the pack, is unique within the tenant (empty = none); `me` is the
/// item being edited.
async fn check_barcode(ctx: &Ctx, it: &NewItem, me: Option<Uuid>) -> Result<()> {
    let pack = it.extra.get("pack_barcode").and_then(Value::as_str);
    let codes: Vec<&str> = [it.barcode.as_deref(), pack]
        .into_iter()
        .flatten()
        .filter(|b| !b.is_empty())
        .collect();
    if let [a, b] = codes[..]
        && a == b
    {
        return Err(barcode_taken());
    }
    for b in codes {
        for field in ["barcode", "pack_barcode"] {
            let other = st::find_one(ctx, "stock", "item", json!({ field: b })).await?;
            if other.is_some_and(|r| st::id_of(&r).ok() != me) {
                return Err(barcode_taken());
            }
        }
    }
    Ok(())
}

/// Create an item; an empty code gets the next `IT-nnn`.
pub async fn insert(ctx: &Ctx, it: &NewItem) -> Result<Record> {
    check_barcode(ctx, it, None).await?;
    let base = base_unit_code(ctx).await?;
    if let Some(code) = &it.code {
        if st::find_one(ctx, "stock", "item", json!({ "code": code }))
            .await?
            .is_some()
        {
            return Err(code_taken());
        }
        return match st::create(
            ctx,
            "stock",
            "item",
            &it.record(code, &base),
            &["cost_minor"],
        )
        .await
        {
            Ok(r) => Ok(r),
            Err(e) if st::is_duplicate(&e) => Err(code_taken()),
            Err(e) => Err(map_store(e)),
        };
    }
    for _ in 0..5 {
        let code = sql::next_code(ctx, "stock", "item", "IT-", 3).await?;
        match st::create(
            ctx,
            "stock",
            "item",
            &it.record(&code, &base),
            &["cost_minor"],
        )
        .await
        {
            Ok(r) => return Ok(r),
            Err(e) if st::is_duplicate(&e) => continue,
            Err(e) => return Err(map_store(e)),
        }
    }
    Err(code_taken())
}

/// `sb_stock.item.create` `ItemInput` -> `Item`. `opening_qty` (with `cost_minor`, `warehouse_id`)
/// books the stock the shop already has: inventory against the opening balance.
pub async fn create(ctx: &Ctx, input: Value) -> Result<Value> {
    sotun_engine::unit(ctx, Box::pin(create_in_unit(ctx, input))).await
}

async fn create_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    let mut it = NewItem::parse(&input)?;
    let opening = dec_input(&input, "opening_qty", "opening_qty")?.unwrap_or_default();
    if !may_see_cost(ctx).await? {
        it.cost_minor = 0;
        it.cost_unit = None;
        // stock booked at no cost would overstate later profit: whoever knows the cost enters it
        if opening > Decimal::ZERO {
            return Err(
                Code::Forbidden.with("a manager enters the opening stock with its cost", &[])
            );
        }
    }
    cost_in_base(ctx, &mut it, &input).await?;
    let r = insert(ctx, &it).await?;
    crate::prices::record(ctx, None, &r, "").await?;
    let unit = base_unit_code(ctx).await?;
    if opening < Decimal::ZERO {
        return Err(field_err(
            "opening_qty",
            "validation",
            "`opening_qty` cannot be negative",
        ));
    }
    if opening.is_zero() || !tracked(&r) {
        return Ok(to_ui(&r, &unit, Decimal::ZERO));
    }
    crate::count::opening(ctx, &r, opening, &input).await?;
    Ok(to_ui(&r, &unit, opening))
}

/// A shop's books value stock in the base currency only (the other editions keep the currency the
/// cost was typed in). A buy price typed in another one is converted
/// at `cost_rate` (else the company's rate of the day) and kept beside it, for display.
async fn cost_in_base(ctx: &Ctx, it: &mut NewItem, input: &Value) -> Result<()> {
    if sarbast_posting::modules::edition_profile(ctx).await? != "inventory" {
        return Ok(());
    }
    let base = base_unit_code(ctx).await?;
    let Some(code) = non_base(&it.cost_unit, &base) else {
        return Ok(());
    };
    it.cost_unit = None;
    if it.cost_minor == 0 {
        return Ok(());
    }
    let bad = || field_err("cost_unit", "validation", "unknown currency");
    let unit = st::find_one(ctx, "ledger", "unit", json!({ "code": code }))
        .await?
        .ok_or_else(bad)?;
    let base_id = st::find_one(ctx, "ledger", "unit", json!({ "code": base }))
        .await?
        .and_then(|r| st::id_of(&r).ok());
    let ask = json!({ "rate": input.get("cost_rate"), "date": date_input(ctx, input).await? });
    let frozen =
        sarbast_money::rates::resolve(ctx, &ask, st::id_of(&unit)?, &code, base_id, it.cost_minor)
            .await?;
    it.extra.insert("buy_unit".into(), json!(code));
    it.extra
        .insert("buy_minor".into(), json!(it.cost_minor.to_string()));
    if let Some(rate) = frozen.rate {
        it.extra
            .insert("buy_rate".into(), json!(rate.normalize().to_string()));
    }
    it.cost_minor = frozen.base_minor;
    Ok(())
}

/// `sb_stock.item.update` `ItemInput & { id, active? }` -> `Item`.
///
/// The cost of a counted item is kept by posting, so an edit never sets it. A service or an item
/// that is not counted has no books behind its cost: `buy_price_minor` (base currency) sets the
/// default for its next sale. The unit is locked once the item has a stock move: the booked
/// quantities are in that unit.
pub async fn update(ctx: &Ctx, input: Value) -> Result<Value> {
    sotun_engine::unit(ctx, Box::pin(update_in_unit(ctx, input))).await
}

async fn update_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = text(&input, "id")
        .and_then(|s| Uuid::parse_str(&s).ok())
        .ok_or_else(|| field_err("id", "validation", "`id` must be an item id"))?;
    let it = NewItem::parse(&input)?;
    let code = it
        .code
        .clone()
        .ok_or_else(|| field_err("code", "validation", "the item code is required"))?;
    check_barcode(ctx, &it, Some(id)).await?;
    let current = st::get(ctx, "stock", "item", id).await?;
    let base = base_unit_code(ctx).await?;
    let mut patch = json!({
        "code": code,
        "name": it.name,
        "category": it.category.clone().unwrap_or_default(),
        "barcode": it.barcode.clone().unwrap_or_default(),
        "sale_price_minor": it.price_minor.to_string(),
        "reorder_level": dec_str(it.reorder_level),
    });
    if ui_unit(st::str_of(&current, "uom")) != it.unit {
        let moved = json!({ "item": id.to_string() });
        if st::find_one(ctx, "stock", "stock_move", moved)
            .await?
            .is_some()
        {
            return Err(field_err(
                "unit",
                "item.unit_locked",
                "the unit cannot change once the item has stock moves",
            ));
        }
        patch["uom"] = json!(it.unit);
    }
    if input.get("price_unit").is_some() {
        patch["price_unit"] = json!(non_base(&it.price_unit, &base).unwrap_or_default());
    }
    if let Some(active) = input.get("active").and_then(Value::as_bool) {
        patch["active"] = json!(active);
    }
    let tracks = it.extra.get("track_stock").and_then(Value::as_bool);
    if tracks == Some(false) && tracked(&current) && !on_hand(ctx, id).await?.is_zero() {
        return Err(field_err(
            "tracked",
            "item.has_stock",
            "bring the stock of this item to zero before you stop counting it",
        ));
    }
    if let Some(p) = patch.as_object_mut() {
        p.extend(it.extra.clone());
    }
    let other = st::find_one(ctx, "stock", "item", json!({ "code": code })).await?;
    if other.is_some_and(|r| st::id_of(&r).ok() != Some(id)) {
        return Err(code_taken());
    }
    let version = st::version_of(&current);
    let r = match st::update(ctx, "stock", "item", id, version, &st::rec(patch), &[]).await {
        Ok(r) => r,
        Err(e) if st::is_duplicate(&e) => return Err(code_taken()),
        Err(e) => return Err(e),
    };
    crate::prices::record(ctx, Some(&current), &r, "").await?;
    let r = match text(&input, "buy_price_minor") {
        Some(buy) if !tracked(&r) && crate::query::sees_cost(ctx).await? => {
            let buy = buy
                .parse::<i128>()
                .ok()
                .filter(|v| *v >= 0)
                .ok_or_else(|| field_err("buy_price_minor", "validation", "not an amount"))?;
            st::update(
                ctx,
                "stock",
                "item",
                id,
                st::version_of(&r),
                &st::rec(json!({ "cost_minor": buy.to_string(), "cost_unit": "" })),
                &["cost_minor"],
            )
            .await?
        }
        _ => r,
    };
    let unit = base_unit_code(ctx).await?;
    let stock = on_hand(ctx, id).await?;
    Ok(hide_cost(may_see_cost(ctx).await?, to_ui(&r, &unit, stock)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn units() {
        assert_eq!(ui_unit(Some("pcs")), "piece");
        assert_eq!(ui_unit(Some("kg")), "kg");
        assert_eq!(ui_unit(None), "piece");
    }

    #[test]
    fn parse_checks() {
        let ok = NewItem::parse(&json!({
            "name": " Ring ", "code": "", "unit": "gram", "price_minor": "1500",
            "cost_minor": "900", "reorder_level": "2.50", "category": "", "barcode": "",
        }))
        .unwrap();
        assert_eq!(ok.name, "Ring");
        assert_eq!(ok.code, None);
        assert_eq!(ok.price_minor, 1500);
        assert_eq!(dec_str(ok.reorder_level), "2.5");
        let code = |v: Value| NewItem::parse(&v).unwrap_err().errors[0].code.clone();
        assert_eq!(code(json!({"name": " "})), "item.name_required");
        assert_eq!(code(json!({"name": "x", "unit": "ton"})), "validation");
        assert_eq!(
            code(json!({"name": "x", "price_minor": "-1"})),
            "validation"
        );
        assert_eq!(
            code(json!({"name": "x", "reorder_level": "-1"})),
            "validation"
        );
    }

    #[test]
    fn price_unit_is_optional_and_base_is_not_stored() {
        let it = NewItem::parse(&json!({"name": "x", "price_unit": " usd "})).unwrap();
        assert_eq!(it.price_unit.as_deref(), Some("USD"));
        assert_eq!(non_base(&it.price_unit, "IQD").as_deref(), Some("USD"));
        assert_eq!(non_base(&it.price_unit, "usd"), None);
        let none = NewItem::parse(&json!({"name": "x"})).unwrap();
        assert_eq!(none.price_unit, None);
        assert_eq!(
            NewItem::parse(&json!({"name": "x", "cost_unit": "!"}))
                .unwrap_err()
                .errors[0]
                .code,
            "validation"
        );
        let r = st::rec(
            json!({"code": "A", "name": "n", "sale_price_minor": "500", "price_unit": "USD"}),
        );
        let ui = to_ui(&r, "IQD", Decimal::ZERO);
        assert_eq!(ui["price"]["unit"], "USD");
        assert_eq!(ui["cost"]["unit"], "IQD");
    }
}
