//! Tagged pieces, the dashboard and the gold reports.

use std::collections::BTreeMap;

use sarbast_posting::{Code, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::{
    APP, XAU, account_id, base_code, dec_of, grams, in_date, in_str, money, party_balances,
    party_names, purity, rec_mg, today, unit_id,
};
use crate::rates;
use crate::reports;
use crate::stone;

/// Report keys of this area (`sb_gold.report.<key>`).
pub const REPORT_KEYS: &[&str] = &[
    "stock_by_karat",
    "stock_by_purity",
    "rate_history",
    "unfixed",
    "tag_profit",
    "melted",
    "melted_profit",
    "made_turnover",
    "made_stones",
    "conditional",
    "party_balances",
    "position_cost",
    "coin_count",
];

/// Input schema of the reports.
pub fn report_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": { "type": "string" },
            "from": { "type": "string", "format": "date" },
            "to": { "type": "string", "format": "date" },
            "purities": { "type": "array", "items": {} }
        }
    })
}

pub(crate) fn on_hand(status: Option<&str>) -> bool {
    matches!(status, Some("in_stock" | "consigned_in"))
}

/// `gold.tag.list`: every tagged piece.
pub async fn tag_list(ctx: &Ctx) -> Result<Value> {
    let unit = base_code(ctx).await?;
    let tags = st::list_all(ctx, APP, "tag", None, &["tag"]).await?;
    let set = stone::set_stones(ctx).await?;
    let kinds: std::collections::HashMap<uuid::Uuid, String> =
        st::list_all(ctx, APP, "stone", None, &[])
            .await?
            .iter()
            .filter_map(|c| Some((st::id_of(c).ok()?, st::str_of(c, "name")?.to_string())))
            .collect();
    let stones_of = |t: &uuid::Uuid| -> Vec<Value> {
        let mut v: Vec<(&str, i128)> = set
            .get(t)
            .into_iter()
            .flatten()
            .filter(|(_, n)| **n > 0)
            .map(|(s, n)| (kinds.get(s).map_or("", String::as_str), *n))
            .collect();
        v.sort_unstable();
        v.into_iter()
            .map(|(s, n)| json!({ "stone": s, "carats": grams(n) }))
            .collect()
    };
    let out: Vec<Value> = tags
        .iter()
        .map(|t| {
            json!({
                "stones": st::id_of(t).map(|i| stones_of(&i)).unwrap_or_default(),
                "id": st::id_of(t).map(|i| i.to_string()).unwrap_or_default(),
                "tag": st::str_of(t, "tag").unwrap_or(""),
                "name": st::str_of(t, "name").unwrap_or(""),
                "category": st::str_of(t, "category").unwrap_or(""),
                "karat": st::int_of(t, "karat").unwrap_or(0),
                "weight": grams(rec_mg(t, "weight")),
                "wage_mode": st::str_of(t, "wage_mode").unwrap_or("fixed"),
                "wage": money(&unit, st::minor_of(t, "wage_minor")),
                "stone": money(&unit, st::minor_of(t, "stone_minor")),
                "status": st::str_of(t, "status").unwrap_or("in_stock"),
                "has_photo": t.get("photo").is_some_and(|v| !v.is_null()),
                "rfid": st::str_of(t, "rfid"),
                "kind": st::str_of(t, "kind").unwrap_or("plain"),
                "colour": st::str_of(t, "colour").unwrap_or(""),
                "size": st::str_of(t, "size").unwrap_or(""),
                "showcase": st::str_of(t, "showcase").unwrap_or(""),
                "section": st::str_of(t, "section").unwrap_or(""),
                "maker": st::str_of(t, "maker").unwrap_or(""),
                "wage_percent": grams(rec_mg(t, "wage_percent")),
                "cost": money(&unit, st::minor_of(t, "cost_minor")),
                "stone_weight": grams(rec_mg(t, "stone_weight")),
                "base_code": st::str_of(t, "base_code").unwrap_or(""),
                "item_code": st::str_of(t, "item_code").unwrap_or(""),
                "base_name": st::str_of(t, "base_name").unwrap_or(""),
                "sale_code": st::str_of(t, "sale_code").unwrap_or(""),
                "note": st::str_of(t, "note").unwrap_or(""),
                "metal": st::str_of(t, "metal").unwrap_or("gold"),
                "base_weight": grams(rec_mg(t, "base_weight")),
                "gold_pct_sale": grams(rec_mg(t, "gold_pct_sale")),
                "gold_pct_base": grams(rec_mg(t, "gold_pct_base")),
                "factor": grams(rec_mg(t, "factor")),
                "printed_price": money(&unit, st::minor_of(t, "printed_price_minor")),
                "base_wage": money(&unit, st::minor_of(t, "base_wage_minor")),
                "repair_before": t.get("repair_before").filter(|v| !v.is_null()).map(|_| grams(rec_mg(t, "repair_before"))),
                "repair_note": st::str_of(t, "repair_note").unwrap_or(""),
                "exit_date": st::str_of(t, "exit_date"),
            })
        })
        .collect();
    Ok(Value::Array(out))
}

/// Weight and pieces on hand per karat, highest karat first.
pub(crate) async fn stock_by_karat(ctx: &Ctx) -> Result<Vec<(i64, i128, i64)>> {
    let tags = st::list_all(ctx, APP, "tag", None, &[]).await?;
    let mut by: BTreeMap<i64, (i128, i64)> = BTreeMap::new();
    for t in tags.iter().filter(|t| on_hand(st::str_of(t, "status"))) {
        let e = by
            .entry(st::int_of(t, "karat").unwrap_or(0))
            .or_insert((0, 0));
        e.0 += rec_mg(t, "weight");
        e.1 += 1;
    }
    Ok(by.into_iter().rev().map(|(k, (w, n))| (k, w, n)).collect())
}

/// Gold held loose (no tag), in grams of 21k: the ledger stock minus the fine metal of tagged pieces.
pub(crate) async fn bulk_21(ctx: &Ctx) -> Result<i128> {
    let p = purity(ctx).await?;
    let ledger = crate::common::key_balance(ctx, "gold_stock", XAU, None).await?;
    let tags = st::list_all(ctx, APP, "tag", None, &[]).await?;
    let tagged: i128 = tags
        .iter()
        .filter(|t| on_hand(st::str_of(t, "status")))
        .map(|t| p.fine(rec_mg(t, "weight"), st::int_of(t, "karat").unwrap_or(0)))
        .sum();
    Ok(p.as_ref_karat((ledger - tagged).max(0)))
}
/// Open metal balances of parties: (party, fine mg, since). Positive = the party owes us gold.
pub async fn unfixed(ctx: &Ctx) -> Result<Vec<(uuid::Uuid, i128, String)>> {
    let (Some(acc), Some(xau)) = (
        account_id(ctx, "gold_party").await?,
        unit_id(ctx, XAU).await?,
    ) else {
        return Ok(Vec::new());
    };
    Ok(party_balances(ctx, acc, xau)
        .await?
        .into_iter()
        .filter(|(_, b, _, _)| *b != 0)
        .map(|(p, b, d0, _)| (p, b, d0))
        .collect())
}

/// `gold.dashboard`: stock per karat, today's sales, the net unfixed 21k weight and rate history.
pub async fn dashboard(ctx: &Ctx) -> Result<Value> {
    let unit = base_code(ctx).await?;
    let stock: Vec<Value> = stock_by_karat(ctx)
        .await?
        .into_iter()
        .map(|(k, w, n)| json!({ "karat": k, "weight": grams(w), "pieces": n }))
        .collect();
    let sales = st::list_all(
        ctx,
        APP,
        "sale",
        Some(json!({ "date": today(ctx).await?, "state": "posted" })),
        &[],
    )
    .await?;
    let sold_w: i128 = sales.iter().map(|s| st::minor_of(s, "weight_mg")).sum();
    let sold_a: i128 = sales.iter().map(|s| st::minor_of(s, "total_minor")).sum();
    let p = purity(ctx).await?;
    let net_fine: i128 = unfixed(ctx).await?.iter().map(|u| u.1).sum();
    let hist = rates::history(ctx).await?;
    let skip = hist.len().saturating_sub(30);
    let history: Vec<Value> = hist
        .iter()
        .skip(skip)
        .map(|h| {
            json!({
                "date": st::str_of(h, "date").unwrap_or(""),
                "sell_21": money(&unit, st::minor_of(h, "sell_21_minor")),
                "buy_21": money(&unit, st::minor_of(h, "buy_21_minor")),
                "sell_ref": money(&unit, st::minor_of(h, "sell_21_minor")),
                "buy_ref": money(&unit, st::minor_of(h, "buy_21_minor")),
                "ounce": money("USD", st::minor_of(h, "ounce_minor")),
            })
        })
        .collect();
    let bulk = bulk_21(ctx).await?;
    Ok(json!({
        "stock_by_karat": stock,
        "bulk_21": grams(bulk),
        "bulk_ref": grams(bulk),
        "ref_karat": p.ref_karat,
        "sold_today_weight": grams(sold_w),
        "sold_today_amount": money(&unit, sold_a),
        "unfixed_net_21": grams(p.as_ref_karat(net_fine)),
        "unfixed_net_ref": grams(p.as_ref_karat(net_fine)),
        "rate_history": history,
    }))
}

fn col(key: &str, label: &str, kind: &str) -> Value {
    json!({ "key": key, "label": label, "kind": kind })
}

/// Run report `key` (`sb_gold.report.<key>`).
pub async fn report(ctx: &Ctx, key: &str, input: &Value) -> Result<Value> {
    let from = match in_str(input, "from") {
        Some(_) => in_date(ctx, input, "from").await?,
        None => "1900-01-01".to_string(),
    };
    let to = in_date(ctx, input, "to").await?;
    if from > to {
        return Err(Code::Validation.with("`from` is after `to`", &[("field", "from".into())]));
    }
    let unit = base_code(ctx).await?;
    let body = match key {
        "stock_by_karat" => {
            let rows = stock_by_karat(ctx).await?;
            let (w, n) = rows.iter().fold((0, 0), |a, r| (a.0 + r.1, a.1 + r.2));
            let bulk = bulk_21(ctx).await?;
            let mut out_rows: Vec<Value> = rows.iter().map(|(k, w, n)| json!({ "item": format!("{k}k"), "qty": n.to_string(), "on_hand": grams(*w) })).collect();
            if bulk > 0 {
                let rk = purity(ctx).await?.ref_karat;
                out_rows.push(
                    json!({ "item": format!("Loose {rk}k"), "qty": "", "on_hand": grams(bulk) }),
                );
            }
            json!({
                "columns": [col("item", "Karat", "text"), col("qty", "Pieces", "qty"), col("on_hand", "Weight (g)", "qty")],
                "rows": out_rows,
                "totals": { "item": "", "qty": n.to_string(), "on_hand": grams(w + bulk) },
                "chart": { "kind": "bar", "label_key": "item", "value_key": "on_hand" },
            })
        }
        "stock_by_purity" => {
            // The ledger's fine gold told as weight at each asked purity: per mille (`750`) or karat (`"21k"`).
            let p = purity(ctx).await?;
            let fine = crate::common::key_balance(ctx, "gold_stock", XAU, None).await?;
            let asked: Vec<Value> = match input.get("purities") {
                Some(Value::Array(a)) if !a.is_empty() => a.clone(),
                _ => vec![json!(750), json!(995), json!(format!("{}k", p.ref_karat))],
            };
            let mut rows = Vec::new();
            for a in &asked {
                let (label, bp) = match a {
                    Value::String(s) if s.trim().ends_with('k') => {
                        let k: i64 =
                            s.trim().trim_end_matches('k').trim().parse().map_err(|_| {
                                Code::Validation.with(
                                    "purity is a per mille or a karat",
                                    &[("field", "purities".into())],
                                )
                            })?;
                        (format!("{k}k"), p.bp(k))
                    }
                    other => {
                        let d = dec_of(Some(other)).filter(|d| {
                            *d > rust_decimal::Decimal::ZERO
                                && *d <= rust_decimal::Decimal::from(1000)
                        });
                        let bp = d.and_then(crate::convert::bp_of_per_mille).ok_or_else(|| {
                            Code::Validation.with(
                                "purity is a per mille or a karat",
                                &[("field", "purities".into())],
                            )
                        })?;
                        (
                            d.map(|d| d.normalize().to_string()).unwrap_or_default(),
                            crate::convert::div_to_basis(bp, p.basis),
                        )
                    }
                };
                rows.push(json!({
                    "item": label,
                    "on_hand": grams(crate::convert::weight_of_fine(fine.max(0), bp, p.basis)),
                }));
            }
            json!({
                "columns": [col("item", "Purity", "text"), col("on_hand", "Weight (g)", "qty")],
                "rows": rows,
                "totals": { "item": "fine", "on_hand": grams(fine.max(0)) },
                "ref_karat": p.ref_karat,
                "chart": null,
            })
        }
        "rate_history" => {
            let rows: Vec<Value> = rates::history(ctx)
                .await?
                .iter()
                .filter(|h| {
                    let d = st::str_of(h, "date").unwrap_or("");
                    d >= from.as_str() && d <= to.as_str()
                })
                .map(|h| {
                    json!({
                        "date": st::str_of(h, "date").unwrap_or(""),
                        "amount": money(&unit, st::minor_of(h, "sell_21_minor")),
                        "buy": money(&unit, st::minor_of(h, "buy_21_minor")),
                    })
                })
                .collect();
            json!({
                "columns": [col("date", "Date", "date"), col("amount", "21k sell per gram", "money"), col("buy", "21k buy per gram", "money")],
                "rows": rows,
                "totals": {},
                "chart": { "kind": "line", "label_key": "date", "value_key": "amount" },
            })
        }
        "unfixed" => {
            let p = purity(ctx).await?;
            let open = unfixed(ctx).await?;
            let ids: Vec<uuid::Uuid> = open.iter().map(|u| u.0).collect();
            let names = party_names(ctx, &ids).await?;
            let mut net = 0;
            let rows: Vec<Value> = open
                .iter()
                .map(|(id, fine, since)| {
                    net += fine;
                    json!({
                        "customer": names.get(id).cloned().unwrap_or_default(),
                        "qty": grams(p.as_ref_karat(*fine)),
                        "date": since,
                    })
                })
                .collect();
            json!({
                "columns": [col("customer", "Party", "text"), col("qty", format!("{}k weight (g)", p.ref_karat).as_str(), "qty"), col("date", "Since", "date")],
                "rows": rows,
                "totals": { "customer": "", "qty": grams(p.as_ref_karat(net)), "date": "" },
                "chart": null,
            })
        }
        "tag_profit" => reports::tag_profit(ctx, &unit, &from, &to).await?,
        "melted" => reports::melted(ctx, &from, &to).await?,
        "melted_profit" => reports::melted_profit(ctx, &unit, &from, &to).await?,
        "made_turnover" => reports::made_turnover(ctx, &unit, &from, &to).await?,
        "made_stones" => reports::made_stones(ctx).await?,
        "conditional" => reports::conditional(ctx, &from, &to).await?,
        "party_balances" => reports::balances(ctx, &unit).await?,
        "position_cost" => crate::position::report(ctx, input).await?,
        "coin_count" => crate::coin::count_report(ctx).await?,
        _ => return Err(Code::NotFound.with("no such report", &[("id", key.into())])),
    };
    let mut out = json!({
        "id": input.get("id").and_then(Value::as_str).unwrap_or(key),
        "from": from,
        "to": to,
    });
    if let (Some(o), Value::Object(b)) = (out.as_object_mut(), body) {
        o.extend(b);
    }
    Ok(out)
}
