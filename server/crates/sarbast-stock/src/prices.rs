//! The three price lists of a shop (retail, wholesale, colleague), who pays which, changing many
//! prices at once with a way back, and the shop's own barcodes.

use std::str::FromStr;

use rust_decimal::{Decimal, RoundingStrategy};
use sarbast_party::util::{base_unit_code, field_err, money, text};
use sarbast_posting::{sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::moves::id_input;
use crate::query::{haystack, words};

/// Each price list and the item field that holds it.
const LISTS: [(&str, &str); 3] = [
    ("retail", "sale_price_minor"),
    ("wholesale", "wholesale_price_minor"),
    ("colleague", "colleague_price_minor"),
];

fn field_of(list: &str) -> Result<&'static str> {
    LISTS
        .iter()
        .find(|(l, _)| *l == list)
        .map(|(_, f)| *f)
        .ok_or_else(|| field_err("list", "validation", "choose a price list"))
}

fn price(r: &Record, field: &str) -> Option<i128> {
    r.get(field)
        .filter(|v| !v.is_null())
        .map(|_| st::minor_of(r, field))
}

async fn log(
    ctx: &Ctx,
    item: Uuid,
    list: &str,
    old: Option<i128>,
    new: Option<i128>,
    batch: &str,
) -> Result<()> {
    let v = json!({
        "item": item.to_string(),
        "list": list,
        "old_minor": old.map(|v| v.to_string()),
        "new_minor": new.map(|v| v.to_string()),
        "batch": batch,
    });
    st::create(ctx, "stock", "price_change", &st::rec(v), &[])
        .await
        .map_err(sarbast_posting::errors::map_store)?;
    Ok(())
}

/// Keep the history of the prices of one item as it is created or edited.
pub(crate) async fn record(
    ctx: &Ctx,
    before: Option<&Record>,
    after: &Record,
    batch: &str,
) -> Result<()> {
    let id = st::id_of(after)?;
    for (list, field) in LISTS {
        let old = before.and_then(|r| price(r, field));
        let new = price(after, field);
        // a new item without a price has no history yet
        if old != new && !(old.is_none() && new == Some(0)) {
            log(ctx, id, list, old, new, batch).await?;
        }
    }
    Ok(())
}

async fn setting(ctx: &Ctx) -> Result<Option<Record>> {
    Ok(st::list(ctx, "stock", "price_setting", None, &[], 1)
        .await?
        .into_iter()
        .next())
}

/// `(delivery days, days an order should last)`.
pub(crate) async fn order_days(ctx: &Ctx) -> Result<(i64, i64)> {
    let s = setting(ctx).await?;
    let of = |k: &str, d: i64| s.as_ref().and_then(|r| st::int_of(r, k)).unwrap_or(d);
    Ok((of("delivery_days", 7), of("cover_days", 14)))
}

/// `sb_stock.price.settings_get` -> `{second_name, third_name, delivery_days, cover_days}`.
pub async fn settings(ctx: &Ctx, _input: Value) -> Result<Value> {
    let s = setting(ctx).await?;
    let name = |k: &str| {
        s.as_ref()
            .and_then(|r| st::str_of(r, k))
            .unwrap_or("")
            .to_string()
    };
    let (delivery, cover) = order_days(ctx).await?;
    Ok(json!({
        "second_name": name("second_name"),
        "third_name": name("third_name"),
        "delivery_days": delivery,
        "cover_days": cover,
    }))
}

pub async fn save_settings(ctx: &Ctx, input: Value) -> Result<Value> {
    let mut patch = json!({});
    for k in ["second_name", "third_name"] {
        if input.get(k).is_some() {
            let v = text(&input, k).unwrap_or_default();
            if v.chars().count() > 40 {
                return Err(field_err(k, "validation", "at most 40 characters"));
            }
            patch[k] = json!(v);
        }
    }
    for k in ["delivery_days", "cover_days"] {
        if let Some(v) = input.get(k).and_then(Value::as_i64) {
            if !(0..=365).contains(&v) {
                return Err(field_err(k, "validation", "between 0 and 365 days"));
            }
            patch[k] = json!(v);
        }
    }
    let patch = st::rec(patch);
    match setting(ctx).await? {
        Some(r) => {
            st::update(
                ctx,
                "stock",
                "price_setting",
                st::id_of(&r)?,
                st::version_of(&r),
                &patch,
                &[],
            )
            .await?;
        }
        None => {
            st::create(ctx, "stock", "price_setting", &patch, &[])
                .await
                .map_err(sarbast_posting::errors::map_store)?;
        }
    }
    settings(ctx, json!({})).await
}

/// The price list of a customer; retail unless set otherwise.
pub(crate) async fn level_of(ctx: &Ctx, party: Uuid) -> Result<String> {
    let found = st::find_one(
        ctx,
        "stock",
        "customer_price",
        json!({ "party": party.to_string() }),
    )
    .await?;
    Ok(found
        .as_ref()
        .and_then(|r| st::str_of(r, "level"))
        .unwrap_or("retail")
        .to_string())
}

/// The price of a UI item for a level; an item without that price is sold at retail.
pub(crate) fn price_of(item: &Value, level: &str) -> Value {
    let own = match level {
        "wholesale" => &item["wholesale_price"],
        "colleague" => &item["colleague_price"],
        _ => &item["price"],
    };
    if own.is_null() {
        item["price"].clone()
    } else {
        own.clone()
    }
}

/// `sb_stock.price.levels` -> `[{party_id, level}]` of the customers that do not pay retail.
pub async fn levels(ctx: &Ctx, _input: Value) -> Result<Value> {
    Ok(st::list_all(ctx, "stock", "customer_price", None, &[])
        .await?
        .iter()
        .filter(|r| st::str_of(r, "level") != Some("retail"))
        .map(|r| json!({ "party_id": st::str_of(r, "party"), "level": st::str_of(r, "level") }))
        .collect())
}

pub async fn set_level(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_input(&input, "party_id")?
        .ok_or_else(|| field_err("party_id", "validation", "choose a customer"))?;
    let level = text(&input, "level").unwrap_or_default();
    field_of(&level).map_err(|_| field_err("level", "validation", "choose a price list"))?;
    st::get(ctx, "party", "party", party).await?;
    let v = st::rec(json!({ "party": party.to_string(), "level": level }));
    match st::find_one(
        ctx,
        "stock",
        "customer_price",
        json!({ "party": party.to_string() }),
    )
    .await?
    {
        Some(r) => {
            st::update(
                ctx,
                "stock",
                "customer_price",
                st::id_of(&r)?,
                st::version_of(&r),
                &v,
                &[],
            )
            .await?;
        }
        None => {
            st::create(ctx, "stock", "customer_price", &v, &[])
                .await
                .map_err(sarbast_posting::errors::map_store)?;
        }
    }
    Ok(json!({ "ok": true }))
}

/// `value` percent or minor units on top of `old`, to the nearest `step`, never below zero.
fn changed(old: i128, percent: bool, value: Decimal, step: Decimal) -> Option<i128> {
    let old = Decimal::from_i128_with_scale(old, 0);
    let new = if percent {
        old.checked_mul(Decimal::from(100).checked_add(value)?)?
            .checked_div(Decimal::from(100))?
    } else {
        old.checked_add(value)?
    };
    let new = new
        .checked_div(step)?
        .round_dp_with_strategy(0, RoundingStrategy::MidpointAwayFromZero)
        .checked_mul(step)?;
    i128::try_from(new.max(Decimal::ZERO)).ok()
}

/// id, code, name, price unit, cost unit, source price, target price, version.
type Priced = (
    Uuid,
    String,
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    i64,
);

/// `sb_stock.price.bulk` -> `{rows: [{id, code, name, old, new}], changed, skipped, batch}`.
/// Without `apply` nothing is written.
pub async fn bulk(ctx: &Ctx, input: Value) -> Result<Value> {
    let list = text(&input, "list").unwrap_or_default();
    let target = field_of(&list)?;
    let from = text(&input, "from").unwrap_or_else(|| list.clone());
    let source = if from == "cost" {
        "cost_minor"
    } else {
        field_of(&from)?
    };
    let percent = match text(&input, "mode").as_deref() {
        Some("percent") => true,
        Some("amount") => false,
        _ => return Err(field_err("mode", "validation", "percent or amount")),
    };
    let number = |k: &str, d: &str| {
        Decimal::from_str(&text(&input, k).unwrap_or_else(|| d.into()))
            .map_err(|_| field_err(k, "validation", "enter a number"))
    };
    let value = number("value", "")?;
    let step = number("round", "1")?;
    if step < Decimal::ONE || !step.fract().is_zero() {
        return Err(field_err("round", "validation", "a whole number from 1"));
    }
    let apply = input.get("apply").and_then(Value::as_bool).unwrap_or(false);

    let it = sql::table(ctx, "stock", "item")?;
    let hay = haystack();
    // only the columns the sum needs: a catalogue of pictures stays in the database
    let q = format!(
        "select i.id, i.code, i.name, coalesce(i.price_unit, ''), coalesce(i.cost_unit, ''), \
                i.{source}::text, i.{target}::text, i.version::bigint from {it} i \
         where i.archived_at is null and i.active \
           and ($1::text is null or i.category = $1) \
           and not exists (select 1 from unnest($2::text[]) w where {hay} not like w) \
         order by i.name, i.id"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let found: Vec<Priced> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(text(&input, "category"))
        .bind(words(&input, "search"))
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let unit = base_unit_code(ctx).await?;
    let batch = if apply {
        Uuid::now_v7().to_string()
    } else {
        String::new()
    };
    let minor = |v: &Option<String>| v.as_deref().and_then(|v| v.parse::<i128>().ok());
    let (mut rows, mut count, mut skipped) = (Vec::new(), 0usize, 0usize);
    for (id, code, name, price_unit, cost_unit, from_minor, old_minor, version) in found {
        let own = |u: String| if u.is_empty() { unit.clone() } else { u };
        let price_unit = own(price_unit);
        let source_unit = if source == "cost_minor" {
            own(cost_unit)
        } else {
            price_unit.clone()
        };
        // an amount is in the shop's own money, and a cost in one currency gives no price in another
        let other = price_unit != unit;
        let foreign = (!percent && other) || source_unit != price_unit;
        // the step is typed in the shop's money: it says nothing about another currency
        let step = if other { Decimal::ONE } else { step };
        let new = match minor(&from_minor).filter(|v| *v > 0) {
            Some(b) if !foreign => changed(b, percent, value, step),
            _ => None,
        };
        let Some(new) = new else {
            skipped += 1;
            continue;
        };
        let old = minor(&old_minor);
        if old == Some(new) {
            continue;
        }
        count += 1;
        if rows.len() < 200 {
            rows.push(json!({
                "id": id.to_string(),
                "code": code,
                "name": name,
                "old": old.map(|v| money(&price_unit, v)),
                "new": money(&price_unit, new),
            }));
        }
        if apply {
            let patch = st::rec(json!({ target: new.to_string() }));
            st::update(ctx, "stock", "item", id, version, &patch, &[]).await?;
            log(ctx, id, &list, old, Some(new), &batch).await?;
        }
    }
    Ok(json!({ "rows": rows, "changed": count, "skipped": skipped, "batch": batch }))
}

/// `sb_stock.price.batches` -> the last changes of many items that can still be taken back.
pub async fn batches(ctx: &Ctx, _input: Value) -> Result<Value> {
    let t = sql::table(ctx, "stock", "price_change")?;
    let q = format!(
        "select batch, min(list::text), count(*), min(created_at)::date::text from {t} \
         where archived_at is null and not coalesce(undone, false) and coalesce(batch, '') <> '' \
         group by batch order by min(created_at) desc, batch desc limit 10"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(String, String, i64, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|(batch, list, count, date)| json!({ "batch": batch, "list": list, "count": count, "date": date }))
        .collect())
}

/// `sb_stock.price.undo` -> `{restored, kept}`: a price changed again since stays as it is.
pub async fn undo(ctx: &Ctx, input: Value) -> Result<Value> {
    let batch =
        text(&input, "batch").ok_or_else(|| field_err("batch", "validation", "choose a change"))?;
    let changes = st::list_all(
        ctx,
        "stock",
        "price_change",
        Some(json!({ "batch": batch })),
        &[],
    )
    .await?;
    let (mut restored, mut kept) = (0usize, 0usize);
    for c in changes.iter().filter(|c| !st::bool_of(c, "undone")) {
        let id = st::uuid_of(c, "item").ok_or_else(sotun_types::Error::internal)?;
        let target = field_of(st::str_of(c, "list").unwrap_or(""))?;
        let item = st::get(ctx, "stock", "item", id).await?;
        if price(&item, target) == price(c, "new_minor") {
            let patch = st::rec(json!({ target: price(c, "old_minor").map(|v| v.to_string()) }));
            st::update(ctx, "stock", "item", id, st::version_of(&item), &patch, &[]).await?;
            restored += 1;
        } else {
            kept += 1;
        }
        let done = st::rec(json!({ "undone": true }));
        st::update(
            ctx,
            "stock",
            "price_change",
            st::id_of(c)?,
            st::version_of(c),
            &done,
            &[],
        )
        .await?;
    }
    Ok(json!({ "restored": restored, "kept": kept }))
}

/// The check digit of the first 12 digits of an EAN-13.
fn ean13_check(digits: &str) -> u32 {
    let sum: u32 = digits
        .bytes()
        .enumerate()
        .map(|(i, b)| u32::from(b - b'0') * if i % 2 == 0 { 1 } else { 3 })
        .sum();
    (10 - sum % 10) % 10
}

/// Codes starting with 2 are for use inside a shop, never on a product from a factory.
const OWN_PREFIX: &str = "200";

/// `sb_stock.barcode.assign` -> `{assigned}`: every listed item without a barcode gets one.
pub async fn assign_barcodes(ctx: &Ctx, input: Value) -> Result<Value> {
    sarbast_posting::sql::hold(ctx, "barcodes", true).await?;
    let it = sql::table(ctx, "stock", "item")?;
    let q = format!(
        "select coalesce(max(substr(c, 4, 9)::bigint), 0) from ( \
           select barcode c from {it} union all select pack_barcode from {it}) x \
         where c ~ '^{OWN_PREFIX}[0-9]{{10}}$'"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let (mut last,): (i64,) = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    let mut assigned = 0usize;
    for id in input["ids"].as_array().into_iter().flatten() {
        let id = id
            .as_str()
            .and_then(|s| Uuid::parse_str(s).ok())
            .ok_or_else(|| field_err("ids", "validation", "this is not an id"))?;
        let item = st::get(ctx, "stock", "item", id).await?;
        if st::str_of(&item, "barcode").is_some_and(|b| !b.is_empty()) {
            continue;
        }
        last += 1;
        let body = format!("{OWN_PREFIX}{last:09}");
        let code = format!("{body}{}", ean13_check(&body));
        let patch = st::rec(json!({ "barcode": code }));
        st::update(ctx, "stock", "item", id, st::version_of(&item), &patch, &[]).await?;
        assigned += 1;
    }
    Ok(json!({ "assigned": assigned }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changes() {
        let d = |s: &str| Decimal::from_str(s).unwrap();
        assert_eq!(changed(1000, true, d("12.5"), d("1")), Some(1125));
        assert_eq!(changed(1130, true, d("10"), d("250")), Some(1250));
        assert_eq!(changed(500, false, d("-900"), d("1")), Some(0));
    }

    #[test]
    fn check_digit() {
        assert_eq!(ean13_check("400638133393"), 1);
    }
}
