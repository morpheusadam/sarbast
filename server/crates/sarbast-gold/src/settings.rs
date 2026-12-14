//! The gold settings singleton.

use rust_decimal::Decimal;
use sarbast_posting::errors::map_store;
use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::{APP, REF_KARAT, dec_of, field_err, in_str, settings_rec};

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

/// Made-goods switches (TP-256), all off by default.
pub const MADE_FLAGS: [&str; 10] = [
    "add_gold_pct_to_weight",
    "charge_by_count",
    "round_amount",
    "has_stones",
    "stone_not_in_total",
    "multiply_weight_by_count",
    "has_code",
    "show_stock_under_name",
    "show_last_documents",
    "force_count",
];
/// Made-goods percents (0 to 100), default 0.
pub const MADE_PCTS: [&str; 3] = ["default_tax_pct", "default_profit_pct", "auto_discount_pct"];

/// The made-goods options with every key present; unknown keys are dropped.
pub fn made_goods_of(stored: Option<&Value>) -> Value {
    let mut out = serde_json::Map::new();
    for k in MADE_FLAGS {
        let on = stored.and_then(|m| m.get(k)).and_then(Value::as_bool);
        out.insert(k.into(), Value::Bool(on.unwrap_or(false)));
    }
    for k in MADE_PCTS {
        let d = dec_of(stored.and_then(|m| m.get(k))).unwrap_or(Decimal::ZERO);
        out.insert(k.into(), Value::String(d.normalize().to_string()));
    }
    Value::Object(out)
}

/// Checks the made-goods input: flags are booleans, percents 0 to 100.
pub fn validate_made_goods(input: Option<&Value>) -> Result<Value> {
    let Some(m) = input.filter(|v| !v.is_null()) else {
        return Ok(made_goods_of(None));
    };
    for k in MADE_FLAGS {
        if m.get(k).is_some_and(|v| !v.is_null() && !v.is_boolean()) {
            return Err(field_err(
                "made_goods",
                "validation",
                "switches are true or false",
            ));
        }
    }
    for k in MADE_PCTS {
        if let Some(v) = m.get(k).filter(|v| !v.is_null()) {
            dec_of(Some(v))
                .filter(|d| *d >= Decimal::ZERO && *d <= Decimal::from(100))
                .ok_or_else(|| field_err("made_goods", "validation", "percents are 0 to 100"))?;
        }
    }
    Ok(made_goods_of(Some(m)))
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
        "ref_karat": r.as_ref().and_then(|r| st::int_of(r, "ref_karat")).filter(|k| (1..=24).contains(k)).unwrap_or(REF_KARAT),
        "default_deduction_pct": pct.normalize().to_string(),
        "rate_source": s("rate_source", "manual"),
        "show_customer_display": r.as_ref().map(|r| st::bool_of(r, "show_customer_display")).unwrap_or(false),
        "scale_only_weight": r.as_ref().map(|r| st::bool_of(r, "scale_only_weight")).unwrap_or(false),
        "made_goods": made_goods_of(r.as_ref().and_then(|r| r.get("made_goods"))),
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
    if !matches!(wage_mode, "per_gram" | "fixed" | "percent") {
        return Err(field_err(
            "default_wage_mode",
            "validation",
            "per_gram, fixed or percent",
        ));
    }
    // the reference karat of the "balance in one karat" reports; absent keeps the stored one
    let ref_karat = match input.get("ref_karat") {
        None | Some(Value::Null) => None,
        v => Some(
            dec_of(v)
                .and_then(|d| i64::try_from(d).ok())
                .filter(|k| (1..=24).contains(k))
                .ok_or_else(|| {
                    field_err("ref_karat", "validation", "the reference karat is 1 to 24")
                })?,
        ),
    };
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
    let made_goods = validate_made_goods(input.get("made_goods"))?;
    let mut patch = st::rec(json!({
        "made_goods": made_goods,
        "karats": karats.iter().map(i64::to_string).collect::<Vec<_>>().join(","),
        "default_wage_mode": wage_mode,
        "default_deduction_pct": pct.round_dp(2).to_string(),
        "rate_source": source,
        "show_customer_display": input.get("show_customer_display").and_then(Value::as_bool).unwrap_or(false),
        "scale_only_weight": input.get("scale_only_weight").and_then(Value::as_bool).unwrap_or(false),
    }));
    if let Some(k) = ref_karat {
        patch.insert("ref_karat".into(), json!(k));
    }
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
    fn made_goods_validation() {
        let all = made_goods_of(None);
        assert_eq!(all["force_count"], false);
        assert_eq!(all["default_tax_pct"], "0");
        let ok = validate_made_goods(Some(
            &json!({"force_count": true, "auto_discount_pct": "2.5", "junk": 1}),
        ))
        .unwrap();
        assert_eq!(ok["force_count"], true);
        assert_eq!(ok["auto_discount_pct"], "2.5");
        assert!(ok.get("junk").is_none());
        assert!(validate_made_goods(Some(&json!({"has_code": "yes"}))).is_err());
        assert!(validate_made_goods(Some(&json!({"default_tax_pct": "101"}))).is_err());
    }

    #[test]
    fn karat_lists() {
        assert_eq!(parse_karats("24, 21,18,21"), Some(vec![24, 21, 18]));
        assert_eq!(parse_karats("25"), None);
        assert_eq!(parse_karats(""), None);
    }
}
