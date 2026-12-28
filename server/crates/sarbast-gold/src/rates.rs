//! Daily buy/sell rates per karat and the 21k sell history.

use rust_decimal::Decimal;
use sarbast_posting::errors::map_store;
use sarbast_posting::{Mode, div_round, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;

use crate::common::{APP, base_code, field_err, in_date, in_int, in_minor, money, purity, today};
use crate::convert;

/// All rate rows, highest karat first.
pub async fn all(ctx: &Ctx) -> Result<Vec<Record>> {
    st::list_all(ctx, APP, "rate", None, &["-karat"]).await
}

/// Sell rate of a karat per gram (zero when not set).
pub fn buy_of(rates: &[Record], karat: i64) -> i128 {
    rates
        .iter()
        .find(|r| st::int_of(r, "karat") == Some(karat))
        .map(|r| st::minor_of(r, "buy_minor"))
        .unwrap_or(0)
}

pub fn sell_of(rates: &[Record], karat: i64) -> i128 {
    rates
        .iter()
        .find(|r| st::int_of(r, "karat") == Some(karat))
        .map(|r| st::minor_of(r, "sell_minor"))
        .unwrap_or(0)
}

/// `(new - old) / old` in percent with two decimals (`"1.25"`, `"-0.50"`).
pub fn change_pct(old: i128, new: i128) -> String {
    if old <= 0 {
        return "0.00".into();
    }
    let bp = div_round((new - old) * 10_000, old, Mode::HalfUp);
    Decimal::try_from_i128_with_scale(bp, 2)
        .map(|d| format!("{d:.2}"))
        .unwrap_or_else(|_| "0.00".into())
}

/// Metals with a daily rate of their own (per gram of fine metal).
pub const RATED_METALS: [&str; 2] = ["silver", "platinum"];

/// The silver and platinum rows.
pub async fn metals(ctx: &Ctx) -> Result<Vec<Record>> {
    st::list_all(ctx, APP, "metal_rate", None, &["metal"]).await
}

/// The 21k sell history, oldest first.
pub async fn history(ctx: &Ctx) -> Result<Vec<Record>> {
    st::list_all(ctx, APP, "rate_history", None, &["date"]).await
}

/// `gold.rate.today`: the rates of each karat, the 21k mithqal price and the day's change.
pub async fn rate_today(ctx: &Ctx) -> Result<Value> {
    let unit = base_code(ctx).await?;
    let rates = all(ctx).await?;
    let as_of = rates
        .iter()
        .map(|r| st::minor_of(r, "set_at_ms"))
        .max()
        .unwrap_or(0);
    let karats: Vec<Value> = rates
        .iter()
        .map(|r| {
            json!({
                "karat": st::int_of(r, "karat").unwrap_or(0),
                "buy": money(&unit, st::minor_of(r, "buy_minor")),
                "sell": money(&unit, st::minor_of(r, "sell_minor")),
            })
        })
        .collect();
    // a new shop has no rate rows yet: list every karat it trades so today's rate can be entered
    let mut karats = karats;
    if let Some(list) = crate::settings::get(ctx)
        .await?
        .get("karats")
        .and_then(Value::as_array)
    {
        for k in list.iter().filter_map(Value::as_i64) {
            if !karats.iter().any(|v| v["karat"].as_i64() == Some(k)) {
                karats.push(json!({ "karat": k, "buy": money(&unit, 0), "sell": money(&unit, 0) }));
            }
        }
    }
    let metal_rows = metals(ctx).await?;
    let metal_rates: Vec<Value> = RATED_METALS
        .iter()
        .filter_map(|m| {
            let r = metal_rows
                .iter()
                .find(|r| r.get("metal").and_then(Value::as_str) == Some(*m))?;
            Some(json!({
                "metal": m,
                "buy": money(&unit, st::minor_of(r, "buy_minor")),
                "sell": money(&unit, st::minor_of(r, "sell_minor")),
            }))
        })
        .collect();
    let pur = purity(ctx).await?;
    let ref_karat = pur.ref_karat;
    let sell21 = sell_of(&rates, ref_karat);
    let hist = history(ctx).await?;
    let n = hist.len();
    let pct = if n >= 2 {
        change_pct(
            st::minor_of(&hist[n - 2], "sell_21_minor"),
            st::minor_of(&hist[n - 1], "sell_21_minor"),
        )
    } else {
        "0.00".into()
    };
    Ok(json!({
        "date": today(ctx).await?,
        "karats": karats,
        "metals": metal_rates,
        "as_of_ms": as_of.to_string(),
        "mithqal_21": money(&unit, convert::mithqal_value(sell21, pur.mithqal_mg)),
        "change_pct": pct,
    }))
}

/// `gold.rate.set`: upsert the rate of each karat and today's 21k history row.
pub async fn rate_set(ctx: &Ctx, input: &Value) -> Result<Value> {
    let empty = Vec::new();
    let rows = input
        .get("karats")
        .and_then(Value::as_array)
        .unwrap_or(&empty);
    let metal_in = input
        .get("metals")
        .and_then(Value::as_array)
        .unwrap_or(&empty);
    if rows.is_empty() && metal_in.is_empty() {
        return Err(field_err("karats", "required", "give at least one karat"));
    }
    let mut parsed_metals = Vec::with_capacity(metal_in.len());
    for (i, row) in metal_in.iter().enumerate() {
        let metal = row
            .get("metal")
            .and_then(Value::as_str)
            .filter(|m| RATED_METALS.contains(m))
            .ok_or_else(|| {
                field_err(
                    &format!("metals.{i}.metal"),
                    "validation",
                    "metal is silver or platinum",
                )
            })?;
        let path = format!("metals.{metal}");
        let buy = in_minor(row, "buy_minor")
            .filter(|v| *v >= 0)
            .ok_or_else(|| field_err(&path, "validation", "bad buy rate"))?;
        let sell = in_minor(row, "sell_minor")
            .filter(|v| *v >= 0)
            .ok_or_else(|| field_err(&path, "validation", "bad sell rate"))?;
        if buy > sell {
            return Err(field_err(
                &path,
                "gold.rate.buy_above_sell",
                "the buy rate is above the sell rate",
            ));
        }
        parsed_metals.push((metal, buy, sell));
    }
    let mut parsed = Vec::with_capacity(rows.len());
    for (i, row) in rows.iter().enumerate() {
        let karat = in_int(row, "karat")
            .filter(|k| (1..=24).contains(k))
            .ok_or_else(|| {
                field_err(
                    &format!("karats.{i}.karat"),
                    "validation",
                    "karat is 1 to 24",
                )
            })?;
        let path = format!("karats.{karat}");
        let buy = in_minor(row, "buy_minor")
            .filter(|v| *v >= 0)
            .ok_or_else(|| field_err(&path, "validation", "bad buy rate"))?;
        let sell = in_minor(row, "sell_minor")
            .filter(|v| *v >= 0)
            .ok_or_else(|| field_err(&path, "validation", "bad sell rate"))?;
        if buy > sell {
            return Err(field_err(
                &path,
                "gold.rate.buy_above_sell",
                "the buy rate is above the sell rate",
            ));
        }
        parsed.push((karat, buy, sell));
    }
    // An optional `date` (exam row 54): a past date writes only that day's history row and leaves
    // the live rates alone; a future date is refused.
    let d = in_date(ctx, input, "date").await?;
    let day = today(ctx).await?;
    let backdated = d < day;
    if d > day {
        return Err(field_err(
            "date",
            "validation",
            "the rate date is in the future",
        ));
    }
    let now_ms = time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000;
    for (metal, buy, sell) in parsed_metals.iter().filter(|_| !backdated) {
        let patch = json!({
            "metal": metal,
            "buy_minor": st::minor_json(*buy),
            "sell_minor": st::minor_json(*sell),
            "set_at_ms": st::minor_json(now_ms),
        });
        upsert(ctx, "metal_rate", json!({ "metal": metal }), patch).await?;
    }
    for (karat, buy, sell) in parsed.iter().filter(|_| !backdated) {
        let patch = json!({
            "karat": karat,
            "buy_minor": st::minor_json(*buy),
            "sell_minor": st::minor_json(*sell),
            "set_at_ms": st::minor_json(now_ms),
        });
        upsert(ctx, "rate", json!({ "karat": karat }), patch).await?;
    }
    let pur = purity(ctx).await?;
    let ref_karat = pur.ref_karat;
    let sell21 = match parsed.iter().find(|p| p.0 == ref_karat) {
        Some(p) => p.2,
        None if backdated => 0,
        None => sell_of(&all(ctx).await?, ref_karat),
    };
    let buy21 = match parsed.iter().find(|p| p.0 == ref_karat) {
        Some(p) => p.1,
        None if backdated => 0,
        None => buy_of(&all(ctx).await?, ref_karat),
    };
    // world ounce price in USD cents (optional); an absent value keeps the day's earlier one
    let ounce_in = match input.get("ounce_minor") {
        None | Some(Value::Null) => None,
        Some(_) => Some(
            in_minor(input, "ounce_minor")
                .filter(|v| *v >= 0)
                .ok_or_else(|| field_err("ounce_minor", "validation", "bad ounce price"))?,
        ),
    };
    let prior = st::find_one(ctx, APP, "rate_history", json!({ "date": d })).await?;
    let ounce =
        ounce_in.unwrap_or_else(|| prior.as_ref().map_or(0, |r| st::minor_of(r, "ounce_minor")));
    if sell21 > 0 || ounce > 0 {
        let sell = if sell21 > 0 {
            sell21
        } else {
            prior
                .as_ref()
                .map_or(0, |r| st::minor_of(r, "sell_21_minor"))
        };
        upsert(
            ctx,
            "rate_history",
            json!({ "date": d }),
            json!({
                "date": d,
                "sell_21_minor": st::minor_json(sell),
                "buy_21_minor": st::minor_json(if buy21 > 0 {
                    buy21
                } else {
                    prior.as_ref().map_or(0, |r| st::minor_of(r, "buy_21_minor"))
                }),
                "ounce_minor": st::minor_json(ounce),
            }),
        )
        .await?;
    }
    Ok(json!({ "ok": true }))
}

/// Update the record matching `filter`, else create it (a concurrent duplicate is updated).
async fn upsert(ctx: &Ctx, m: &str, filter: Value, rec: Value) -> Result<()> {
    for _ in 0..3 {
        if let Some(r) = st::find_one(ctx, APP, m, filter.clone()).await? {
            match st::update(
                ctx,
                APP,
                m,
                st::id_of(&r)?,
                st::version_of(&r),
                &st::rec(rec.clone()),
                &[],
            )
            .await
            {
                Err(e) if st::is_stale(&e) => continue,
                other => return other.map(|_| ()),
            }
        }
        match st::create(ctx, APP, m, &st::rec(rec.clone()), &[]).await {
            Ok(_) => return Ok(()),
            Err(e) if st::is_duplicate(&e) => continue,
            Err(e) => return Err(map_store(e)),
        }
    }
    Err(sotun_types::Error::internal())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn change_is_percent_with_two_places() {
        assert_eq!(change_pct(100_000, 101_250), "1.25");
        assert_eq!(change_pct(100_000, 99_500), "-0.50");
        assert_eq!(change_pct(0, 5), "0.00");
        assert_eq!(change_pct(100_000, 100_000), "0.00");
    }
}
