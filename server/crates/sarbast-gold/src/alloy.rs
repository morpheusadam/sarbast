//! Alloy sheets (آلیاژ): a saved calculation of what to add to melted gold to reach a target purity.
//! A working paper with a number; no metal moves and nothing is posted.

use sarbast_posting::{modules, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::assay::purity_bp;
use crate::common::{APP, field_err, grams, in_date, in_str, mg_of, purity};

/// `gold.alloy.save {date?, doc_number?, lines: [{weight, purity}], base, ingot, silver_share}`;
/// `{id, number}`.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(key) = ctx.idempotency_key.as_deref()
        && let Some(r) = st::find_one(ctx, APP, "alloy", json!({ "idem_key": key })).await?
    {
        return Ok(json!({ "id": st::id_of(&r)?, "number": st::str_of(&r, "number") }));
    }
    let lines = input
        .get("lines")
        .and_then(Value::as_array)
        .filter(|l| !l.is_empty())
        .ok_or_else(|| field_err("lines", "gold.error.alloy.no_lines", "add a line first"))?;
    let basis = purity(ctx).await?.basis;
    let mut total = 0;
    for l in lines {
        total += mg_of(l.get("weight")).filter(|w| *w > 0).ok_or_else(|| {
            field_err(
                "lines",
                "gold.conversion.weight_positive",
                "the weight must be above zero",
            )
        })?;
        purity_bp(l, "purity", basis)?;
    }
    purity_bp(input, "base", basis)?;
    purity_bp(input, "ingot", basis)?;
    let silver = in_str(input, "silver_share")
        .filter(|s| mg_of(Some(&json!(s))).is_some_and(|v| (0..=100_000).contains(&v)))
        .ok_or_else(|| field_err("silver_share", "validation", "a share from 0 to 100"))?;

    let taken: std::collections::HashSet<String> = st::list_all(ctx, APP, "alloy", None, &[])
        .await?
        .iter()
        .filter_map(|r| st::str_of(r, "number").map(str::to_string))
        .collect();
    let number = match in_str(input, "doc_number") {
        Some(n) if taken.contains(n) => {
            return Err(field_err(
                "doc_number",
                "gold.error.conversion.number_taken",
                "another document has this number",
            ));
        }
        Some(n) => n.to_string(),
        None => (taken.len() + 1..)
            .map(|n| format!("AL-{n:04}"))
            .find(|n| !taken.contains(n))
            .unwrap_or_default(),
    };
    let mut rec = json!({
        "number": number,
        "date": in_date(ctx, input, "date").await?,
        "lines": lines,
        "base": in_str(input, "base"),
        "ingot": in_str(input, "ingot"),
        "silver_share": silver,
        "total_mg": st::minor_json(total),
    });
    if let Some(k) = ctx.idempotency_key.as_deref() {
        rec["idem_key"] = json!(k);
    }
    let made = st::create(ctx, APP, "alloy", &st::rec(rec), &[]).await?;
    Ok(json!({ "id": st::id_of(&made)?, "number": number }))
}

/// `gold.alloy.list`: the latest sheets.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let recs = st::list_all(ctx, APP, "alloy", None, &["-date", "-number"]).await?;
    let mut out = Vec::new();
    for r in recs.iter().take(200) {
        out.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or("").chars().take(10).collect::<String>(),
            "lines": r.get("lines"),
            "base": st::str_of(r, "base").unwrap_or(""),
            "ingot": st::str_of(r, "ingot").unwrap_or(""),
            "silver_share": st::str_of(r, "silver_share").unwrap_or(""),
            "total_weight": grams(st::minor_of(r, "total_mg")),
        }));
    }
    Ok(Value::Array(out))
}
