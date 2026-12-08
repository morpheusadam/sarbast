//! The gold settings singleton.

use rust_decimal::Decimal;
use sarbast_posting::errors::map_store;
use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::{APP, dec_of, field_err, in_str, settings_rec};

const DEFAULT_KARATS: &str = "24,22,21,18";

/// Karats of a comma list (`"24,21,18"`), each 1 to 24; `None` when any is bad or none given.
pub fn parse_karats(s: &str) -> Option<Vec<i64>> {
    let mut out = Vec::new();
    for part in s.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        let k = part.parse::<i64>().ok().filter(|k| (1..=24).contains(k))?;
        if !out.contains(&k) {
            out.push(k);
        }
    }
    (!out.is_empty()).then_some(out)
}

/// `gold.settings.get`.
pub async fn get(ctx: &Ctx) -> Result<Value> {
    let r = settings_rec(ctx).await?;
    let s = |k: &str, d: &str| -> String {
        r.as_ref()
            .and_then(|r| st::str_of(r, k))
            .unwrap_or(d)
            .to_string()
    };
    let karats = parse_karats(&s("karats", DEFAULT_KARATS))
        .unwrap_or_else(|| parse_karats(DEFAULT_KARATS).unwrap_or_default());
    let pct = r
        .as_ref()
        .and_then(|r| dec_of(r.get("default_deduction_pct")))
        .unwrap_or(Decimal::ZERO);
    Ok(json!({
        "karats": karats,
        "default_wage_mode": s("default_wage_mode", "per_gram"),
        "default_deduction_pct": pct.normalize().to_string(),
        "rate_source": s("rate_source", "manual"),
        "show_customer_display": r.as_ref().map(|r| st::bool_of(r, "show_customer_display")).unwrap_or(false),
    }))
}

/// `gold.settings.save`.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let karats: Vec<i64> = match input.get("karats") {
        Some(Value::Array(a)) => {
            let list: Option<Vec<i64>> = a
                .iter()
                .map(|v| dec_of(Some(v)).and_then(|d| i64::try_from(d).ok()))
                .collect();
            list.and_then(|l| {
                parse_karats(&l.iter().map(i64::to_string).collect::<Vec<_>>().join(","))
            })
        }
        Some(Value::String(s)) => parse_karats(s),
        _ => None,
    }
    .ok_or_else(|| field_err("karats", "validation", "karats are 1 to 24"))?;
    let wage_mode = in_str(input, "default_wage_mode").unwrap_or("per_gram");
    if !matches!(wage_mode, "per_gram" | "fixed") {
        return Err(field_err(
            "default_wage_mode",
            "validation",
            "per_gram or fixed",
        ));
    }
    let source = in_str(input, "rate_source").unwrap_or("manual");
    if !matches!(source, "manual" | "market") {
        return Err(field_err("rate_source", "validation", "manual or market"));
    }
    let pct = match input.get("default_deduction_pct") {
        None | Some(Value::Null) => Decimal::ZERO,
        v => dec_of(v)
            .filter(|d| *d >= Decimal::ZERO && *d <= Decimal::from(100))
            .ok_or_else(|| field_err("default_deduction_pct", "validation", "0 to 100"))?,
    };
    let patch = st::rec(json!({
        "karats": karats.iter().map(i64::to_string).collect::<Vec<_>>().join(","),
        "default_wage_mode": wage_mode,
        "default_deduction_pct": pct.round_dp(2).to_string(),
        "rate_source": source,
        "show_customer_display": input.get("show_customer_display").and_then(Value::as_bool).unwrap_or(false),
    }));
    match settings_rec(ctx).await? {
        Some(r) => {
            st::update(
                ctx,
                APP,
                "settings",
                st::id_of(&r)?,
                st::version_of(&r),
                &patch,
                &[],
            )
            .await?;
        }
        None => {
            st::create(ctx, APP, "settings", &patch, &[])
                .await
                .map_err(map_store)?;
        }
    }
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn karat_lists() {
        assert_eq!(parse_karats("24, 21,18,21"), Some(vec![24, 21, 18]));
        assert_eq!(parse_karats("25"), None);
        assert_eq!(parse_karats(""), None);
    }
}
