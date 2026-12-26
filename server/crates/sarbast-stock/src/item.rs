//! Items: the list with stock on hand, create and edit (UI `Item`, `ItemInput`).

use std::collections::HashMap;

use rust_decimal::Decimal;
use sarbast_party::util::{
    base_unit_code, dec_input, dec_of, dec_str, field_err, int_str, money, next_code, text,
};
use sarbast_posting::errors::map_store;
use sarbast_posting::{sql, st};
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

/// One item record as the UI `Item`.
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
    })
}

/// `sb_stock.item.list` -> `Item[]`, by code.
pub async fn list(ctx: &Ctx, _input: Value) -> Result<Value> {
    let unit = base_unit_code(ctx).await?;
    let stock = on_hand_all(ctx).await?;
    let items = st::list_all(ctx, "stock", "item", None, &["code"]).await?;
    let out: Vec<Value> = items
        .iter()
        .map(|r| {
            let q = st::id_of(r)
                .ok()
                .and_then(|id| stock.get(&id).copied())
                .unwrap_or(Decimal::ZERO);
            to_ui(r, &unit, q)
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
        st::rec(v)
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

/// A barcode is unique within the tenant (empty = none); `me` is the item being edited.
async fn check_barcode(ctx: &Ctx, barcode: Option<&str>, me: Option<Uuid>) -> Result<()> {
    let Some(b) = barcode.filter(|b| !b.is_empty()) else {
        return Ok(());
    };
    let other = st::find_one(ctx, "stock", "item", json!({ "barcode": b })).await?;
    if other.is_some_and(|r| st::id_of(&r).ok() != me) {
        return Err(barcode_taken());
    }
    Ok(())
}

/// Create an item; an empty code gets the next `IT-nnn`.
pub async fn insert(ctx: &Ctx, it: &NewItem) -> Result<Record> {
    check_barcode(ctx, it.barcode.as_deref(), None).await?;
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
        let all = st::list_all(ctx, "stock", "item", None, &[]).await?;
        let code = next_code("IT-", 3, all.iter().filter_map(|r| st::str_of(r, "code")));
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

/// `sb_stock.item.create` `ItemInput` -> `Item`.
pub async fn create(ctx: &Ctx, input: Value) -> Result<Value> {
    let it = NewItem::parse(&input)?;
    let r = insert(ctx, &it).await?;
    let unit = base_unit_code(ctx).await?;
    Ok(to_ui(&r, &unit, Decimal::ZERO))
}

/// `sb_stock.item.update` `ItemInput & { id, active? }` -> `Item`.
///
/// The cost is kept by posting, so an edit never sets it. The unit is locked once the item has a
/// stock move: the booked quantities are in that unit.
pub async fn update(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = text(&input, "id")
        .and_then(|s| Uuid::parse_str(&s).ok())
        .ok_or_else(|| field_err("id", "validation", "`id` must be an item id"))?;
    let it = NewItem::parse(&input)?;
    let code = it
        .code
        .clone()
        .ok_or_else(|| field_err("code", "validation", "the item code is required"))?;
    check_barcode(ctx, it.barcode.as_deref(), Some(id)).await?;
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
    let unit = base_unit_code(ctx).await?;
    let stock = on_hand(ctx, id).await?;
    Ok(to_ui(&r, &unit, stock))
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
