//! Jewel pricing (قیمت‌گذاری جواهر): stone and pearl prices by size, and a worksheet that adds
//! gold at today's rate, stones, pearls, plating, other costs, making and profit, rounds the
//! total up and can put the result on tagged pieces. Nothing is posted; only prices change.

use sarbast_posting::{Mode, div_round};
use sarbast_posting::{modules, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::{
    APP, base_code, field_err, grams, in_int, in_minor, in_str, in_uuid, metal_value, mg_of, money,
    rec_mg,
};
use crate::rates;

const MAX_LINES: usize = 100;
const MAX_TAGS: usize = 200;
const MAX_QTY_MILLI: i128 = 1_000_000_000;
const MAX_AMOUNT: i128 = 1_000_000_000_000_000;

/// An optional amount that may not be negative.
fn amount(input: &Value, k: &str) -> Result<i128> {
    match input.get(k) {
        None | Some(Value::Null) => Ok(0),
        _ => in_minor(input, k)
            .filter(|p| (0..=MAX_AMOUNT).contains(p))
            .ok_or_else(|| field_err(k, "validation", "bad amount")),
    }
}

/// A percent from 0 to 1000 with two decimals, in hundredths.
fn percent(input: &Value, k: &str) -> Result<i128> {
    match input.get(k) {
        None | Some(Value::Null) => Ok(0),
        // `mg_of` reads three decimals: 12.5 % is 12500
        v => mg_of(v)
            .filter(|p| (0..=1_000_000).contains(p) && p % 10 == 0)
            .map(|p| p / 10)
            .ok_or_else(|| field_err(k, "validation", "bad percent")),
    }
}

fn share(base: i128, hundredths: i128) -> i128 {
    div_round(base * hundredths, 10_000, Mode::HalfUp)
}

/// `gold.price.save {id?, group, name, size?, unit, buy_minor?, sell_minor, hidden?}`; `{id}`.
pub async fn price_save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let name = in_str(input, "name")
        .ok_or_else(|| field_err("name", "required", "the price needs a name"))?;
    let group = in_str(input, "group").unwrap_or("stone");
    if !matches!(group, "stone" | "pearl") {
        return Err(field_err("group", "validation", "unknown group"));
    }
    let unit = in_str(input, "unit").unwrap_or("carat");
    if !matches!(unit, "carat" | "piece") {
        return Err(field_err("unit", "validation", "unknown unit"));
    }
    let rec = json!({
        "group": group,
        "name": name,
        "size": in_str(input, "size").unwrap_or(""),
        "unit": unit,
        "buy_minor": st::minor_json(amount(input, "buy_minor")?),
        "sell_minor": st::minor_json(amount(input, "sell_minor")?),
        "hidden": input.get("hidden").and_then(Value::as_bool).unwrap_or(false),
    });
    let id = match in_uuid(input, "id") {
        Some(id) => {
            let old = st::get(ctx, APP, "price_item", id).await?;
            let v = st::version_of(&old);
            st::update(ctx, APP, "price_item", id, v, &st::rec(rec), &[]).await?;
            id
        }
        None => st::id_of(&st::create(ctx, APP, "price_item", &st::rec(rec), &[]).await?)?,
    };
    Ok(json!({ "id": id }))
}

/// `gold.price.list`: stone and pearl prices by size.
pub async fn price_list(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let recs = st::list_all(ctx, APP, "price_item", None, &["name"]).await?;
    let mut out = Vec::with_capacity(recs.len());
    for r in &recs {
        out.push(json!({
            "id": st::id_of(r)?,
            "group": st::str_of(r, "group").unwrap_or("stone"),
            "name": st::str_of(r, "name").unwrap_or(""),
            "size": st::str_of(r, "size").unwrap_or(""),
            "unit": st::str_of(r, "unit").unwrap_or("carat"),
            "buy": money(&base, st::minor_of(r, "buy_minor")),
            "sell": money(&base, st::minor_of(r, "sell_minor")),
            "hidden": st::bool_of(r, "hidden"),
        }));
    }
    Ok(Value::Array(out))
}

/// Computes a worksheet from its inputs and today's rate; nothing is written.
async fn price(ctx: &Ctx, input: &Value) -> Result<(i64, i128, Value, Value)> {
    let karat = in_int(input, "karat")
        .filter(|k| (1..=24).contains(k))
        .ok_or_else(|| field_err("karat", "validation", "bad karat"))?;
    let weight = mg_of(input.get("weight"))
        .filter(|w| (0..=MAX_QTY_MILLI).contains(w))
        .ok_or_else(|| field_err("weight", "validation", "give the gold weight"))?;
    let rate = rates::sell_of(&rates::all(ctx).await?, karat);
    if weight > 0 && rate <= 0 {
        return Err(field_err(
            "karat",
            "gold.worksheet.no_rate",
            "set today's rate of this karat first",
        ));
    }
    let gold = metal_value(weight, rate);

    let empty = Vec::new();
    let lines = input
        .get("lines")
        .and_then(Value::as_array)
        .unwrap_or(&empty);
    if lines.len() > MAX_LINES {
        return Err(field_err("lines", "validation", "too many lines"));
    }
    let (mut stones, mut pearls, mut count) = (0i128, 0i128, 0i64);
    let mut kept = Vec::with_capacity(lines.len());
    for (i, line) in lines.iter().enumerate() {
        let id = in_uuid(line, "item_id").ok_or_else(|| {
            field_err(&format!("lines.{i}.item_id"), "required", "choose a price")
        })?;
        let item = st::get(ctx, APP, "price_item", id).await?;
        let qty = mg_of(line.get("qty"))
            .filter(|q| (1..=MAX_QTY_MILLI).contains(q))
            .ok_or_else(|| field_err(&format!("lines.{i}.qty"), "validation", "give a quantity"))?;
        let n = in_int(line, "count")
            .filter(|n| (0..=100_000).contains(n))
            .unwrap_or(0);
        let each = st::minor_of(&item, "sell_minor");
        let total = div_round(qty * each, 1000, Mode::HalfUp);
        let group = st::str_of(&item, "group").unwrap_or("stone");
        if group == "pearl" {
            pearls += total;
        } else {
            stones += total;
        }
        count += n;
        kept.push(json!({
            "item_id": id,
            "name": st::str_of(&item, "name").unwrap_or(""),
            "size": st::str_of(&item, "size").unwrap_or(""),
            "group": group,
            "unit": st::str_of(&item, "unit").unwrap_or("carat"),
            "count": n,
            "qty": grams(qty),
            "price_minor": each.to_string(),
            "total_minor": total.to_string(),
        }));
    }

    let (mut plating, mut plating_id) = (0i128, None);
    if let Some(id) = in_uuid(input, "plating_id") {
        let kind = st::get(ctx, APP, "plating", id).await?;
        let qty = mg_of(input.get("plating_qty"))
            .filter(|q| (1..=MAX_QTY_MILLI).contains(q))
            .ok_or_else(|| field_err("plating_qty", "validation", "give a quantity"))?;
        plating = div_round(qty * st::minor_of(&kind, "price_minor"), 1000, Mode::HalfUp);
        plating_id = Some((id, grams(qty)));
    }
    let other = amount(input, "other_minor")?;
    let mode = in_str(input, "making_mode").unwrap_or("fixed");
    if !matches!(mode, "fixed" | "per_gram") {
        return Err(field_err("making_mode", "validation", "unknown mode"));
    }
    let making_rate = amount(input, "making_minor")?;
    let making = if mode == "per_gram" {
        div_round(weight * making_rate, 1000, Mode::HalfUp)
    } else {
        making_rate
    };
    // profit on the work, and a separate (usually smaller) profit on the gold itself
    let profit_pct = percent(input, "profit_pct")?;
    let gold_pct = percent(input, "gold_profit_pct")?;
    let work = stones + pearls + plating + other + making;
    let profit = share(work, profit_pct);
    let gold_profit = share(gold, gold_pct);
    let raw = gold + work + profit + gold_profit;
    let step = amount(input, "rounding_minor")?;
    let total = if step > 1 {
        (raw + step - 1) / step * step
    } else {
        raw
    };

    let inputs = json!({
        "lines": kept.iter().map(|l| json!({
            "item_id": l["item_id"], "qty": l["qty"], "count": l["count"]
        })).collect::<Vec<_>>(),
        "plating_id": plating_id.as_ref().map(|p| p.0),
        "plating_qty": plating_id.map(|p| p.1),
        "other_minor": other.to_string(),
        "making_mode": mode,
        "making_minor": making_rate.to_string(),
        "profit_pct": format!("{}.{:02}", profit_pct / 100, profit_pct % 100),
        "gold_profit_pct": format!("{}.{:02}", gold_pct / 100, gold_pct % 100),
        "rounding_minor": step.to_string(),
    });
    let result = json!({
        "lines": kept,
        "stone_count": count,
        "rate_minor": rate.to_string(),
        "gold_minor": gold.to_string(),
        "stones_minor": stones.to_string(),
        "pearls_minor": pearls.to_string(),
        "plating_minor": plating.to_string(),
        "other_minor": other.to_string(),
        "making_minor": making.to_string(),
        "profit_minor": profit.to_string(),
        "gold_profit_minor": gold_profit.to_string(),
        "rounding_minor": (total - raw).to_string(),
        "total_minor": total.to_string(),
    });
    Ok((karat, weight, inputs, result))
}

/// `gold.worksheet.save {id?, code, name, karat, weight, lines?, plating_id?, ...}`; `{id}`.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let code = in_str(input, "code")
        .ok_or_else(|| field_err("code", "required", "the sheet needs a work code"))?;
    let name =
        in_str(input, "name").ok_or_else(|| field_err("name", "required", "name the piece"))?;
    let (karat, weight, inputs, result) = price(ctx, input).await?;
    let rec = json!({
        "code": code,
        "name": name,
        "karat": karat,
        "weight": grams(weight),
        "inputs": inputs,
        "result": result,
    });
    let id = match in_uuid(input, "id") {
        Some(id) => {
            let old = st::get(ctx, APP, "worksheet", id).await?;
            let v = st::version_of(&old);
            st::update(ctx, APP, "worksheet", id, v, &st::rec(rec), &[]).await?;
            id
        }
        None => st::id_of(&st::create(ctx, APP, "worksheet", &st::rec(rec), &[]).await?)?,
    };
    Ok(json!({ "id": id }))
}

/// `gold.worksheet.list`: the saved sheets with their inputs and results.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let recs = st::list_all(ctx, APP, "worksheet", None, &["code"]).await?;
    let mut out = Vec::with_capacity(recs.len());
    for r in &recs {
        out.push(json!({
            "id": st::id_of(r)?,
            "code": st::str_of(r, "code").unwrap_or(""),
            "name": st::str_of(r, "name").unwrap_or(""),
            "karat": st::int_of(r, "karat").unwrap_or(0),
            "weight": grams(rec_mg(r, "weight")),
            "inputs": r.get("inputs").cloned().unwrap_or(Value::Null),
            "result": r.get("result").cloned().unwrap_or(Value::Null),
            "unit": base,
        }));
    }
    Ok(Value::Array(out))
}

/// `gold.worksheet.apply {id, tag_ids}`: puts the sheet's stones and its wage (everything that is
/// neither gold nor stones) on pieces still in stock; `{count}`.
pub async fn apply(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id")
        .ok_or_else(|| field_err("id", "required", "choose a pricing sheet"))?;
    let sheet = st::get(ctx, APP, "worksheet", id).await?;
    let result = sheet.get("result").cloned().unwrap_or(Value::Null);
    let part = |k: &str| in_minor(&result, k).unwrap_or(0);
    let stones = part("stones_minor") + part("pearls_minor");
    let wage = (part("total_minor") - part("gold_minor") - stones).max(0);
    let tags = input
        .get("tag_ids")
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty() && a.len() <= MAX_TAGS)
        .ok_or_else(|| field_err("tag_ids", "required", "choose the pieces"))?;
    for (i, t) in tags.iter().enumerate() {
        let path = format!("tag_ids.{i}");
        let tid = t
            .as_str()
            .and_then(|s| s.parse().ok())
            .ok_or_else(|| field_err(&path, "validation", "bad piece"))?;
        let tag = st::get(ctx, APP, "tag", tid).await?;
        if st::str_of(&tag, "status") != Some("in_stock") {
            return Err(field_err(
                &path,
                "gold.worksheet.not_in_stock",
                "this piece is not in stock",
            ));
        }
        let patch = json!({
            "wage_mode": "fixed",
            "wage_minor": st::minor_json(wage),
            "stone_minor": st::minor_json(stones),
        });
        let v = st::version_of(&tag);
        st::update(ctx, APP, "tag", tid, v, &st::rec(patch), &[]).await?;
    }
    Ok(json!({ "count": tags.len() }))
}
