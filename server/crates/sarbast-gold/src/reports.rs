//! Gold reports over posted documents: profit per sold piece and the melted-gold lists.

use std::collections::HashMap;

use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{APP, grams, metal_value, mg_of, money, party_names, purity};

fn col(key: &str, label: &str, kind: &str) -> Value {
    json!({ "key": key, "label": label, "kind": kind })
}

fn within(date: &str, from: &str, to: &str) -> bool {
    date >= from && date <= to
}

/// A whole number stored as a number or a string.
fn num(v: Option<&Value>) -> i128 {
    match v {
        Some(Value::String(s)) => s.parse().unwrap_or(0),
        Some(v) => v.as_i64().map_or(0, i128::from),
        None => 0,
    }
}

/// Basis points as parts per thousand (`7412` -> `"741.2"`).
fn per_mille(bp: i128) -> String {
    format!("{}.{}", bp / 10, bp % 10)
}

/// `gold.report.tag_profit`: every piece sold in the range, with what it earned over its metal
/// value (making charge and stones, less the discount).
pub async fn tag_profit(ctx: &Ctx, unit: &str, from: &str, to: &str) -> Result<Value> {
    let tags: HashMap<String, (String, String)> = st::list_all(ctx, APP, "tag", None, &[])
        .await?
        .iter()
        .filter_map(|t| {
            Some((
                st::id_of(t).ok()?.to_string(),
                (
                    st::str_of(t, "tag").unwrap_or("").to_string(),
                    st::str_of(t, "name").unwrap_or("").to_string(),
                ),
            ))
        })
        .collect();
    let sales = st::list_all(ctx, APP, "sale", None, &["date", "number"]).await?;
    let mut rows = Vec::new();
    // weight, metal, wage, stone, discount
    let mut sum = [0i128; 5];
    for s in &sales {
        let date = st::str_of(s, "date").unwrap_or("");
        if st::str_of(s, "state") != Some("posted") || !within(date, from, to) {
            continue;
        }
        let lines = s
            .get("lines")
            .and_then(|v| v.get("lines"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for l in &lines {
            let weight = mg_of(l.get("weight")).unwrap_or(0);
            let metal = metal_value(weight, num(l.get("rate_minor")));
            let wage = num(l.get("wage_minor"));
            let stone = num(l.get("stone_minor"));
            let discount = num(l.get("discount_minor"));
            for (total, v) in sum.iter_mut().zip([weight, metal, wage, stone, discount]) {
                *total += v;
            }
            let (code, name) = l
                .get("tag_id")
                .and_then(Value::as_str)
                .and_then(|id| tags.get(id))
                .cloned()
                .unwrap_or_default();
            rows.push(json!({
                "date": date,
                "number": st::str_of(s, "number").unwrap_or(""),
                "tag": code,
                "name": name,
                "weight": grams(weight),
                "metal": money(unit, metal),
                "wage": money(unit, wage),
                "stone": money(unit, stone),
                "discount": money(unit, discount),
                "margin": money(unit, wage + stone - discount),
            }));
        }
    }
    let [weight, metal, wage, stone, discount] = sum;
    Ok(json!({
        "columns": [
            col("date", "date", "date"),
            col("number", "number", "text"),
            col("tag", "tag", "text"),
            col("name", "name", "text"),
            col("weight", "weight", "qty"),
            col("metal", "metal", "money"),
            col("wage", "wage", "money"),
            col("stone", "stone", "money"),
            col("discount", "discount", "money"),
            col("margin", "margin", "money"),
        ],
        "rows": rows,
        "totals": {
            "weight": grams(weight),
            "metal": money(unit, metal),
            "wage": money(unit, wage),
            "stone": money(unit, stone),
            "discount": money(unit, discount),
            "margin": money(unit, wage + stone - discount),
        },
        "chart": null,
    }))
}

struct Melted {
    date: String,
    number: String,
    party: Option<Uuid>,
    kind: &'static str,
    weight: i128,
    purity_bp: i128,
    fine: i128,
}

/// `gold.report.melted`: melted and scrap gold taken in, with an assay (waiting or graded) and
/// without one (taken in or bought by voucher, or traded in on a sale).
pub async fn melted(ctx: &Ctx, from: &str, to: &str) -> Result<Value> {
    let p = purity(ctx).await?;
    // `bp` of a karat is in parts of the basis; per mille keeps one decimal, as assays do
    let basis = p.bp(24).max(1);
    let of_karat = |karat: i64| p.bp(karat) * 10_000 / basis;
    let mut out: Vec<Melted> = Vec::new();

    for r in st::list_all(ctx, APP, "assay", None, &[]).await? {
        let (kind, weight, purity_bp, fine) = match st::str_of(&r, "state") {
            Some("posted") => (
                "assay_waiting",
                st::minor_of(&r, "weight_mg"),
                i128::from(st::int_of(&r, "claimed_bp").unwrap_or(0)),
                st::minor_of(&r, "claimed_fine_mg"),
            ),
            Some("assayed") => (
                "assayed",
                st::minor_of(&r, "weight_after_mg"),
                i128::from(st::int_of(&r, "result_bp").unwrap_or(0)),
                st::minor_of(&r, "fine_mg"),
            ),
            _ => continue,
        };
        out.push(Melted {
            date: st::str_of(&r, "date").unwrap_or("").into(),
            number: st::str_of(&r, "number").unwrap_or("").into(),
            party: st::uuid_of(&r, "party"),
            kind,
            weight,
            purity_bp,
            fine,
        });
    }

    for r in st::list_all(ctx, APP, "voucher", None, &[]).await? {
        if st::str_of(&r, "state") != Some("posted") {
            continue;
        }
        let lines = r
            .get("rows")
            .and_then(|v| v.get("lines"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for l in &lines {
            // melted gold only: silver and platinum lines have no karat
            if matches!(
                l.get("metal").and_then(Value::as_str),
                Some("silver" | "platinum")
            ) {
                continue;
            }
            let kind = match l.get("kind").and_then(Value::as_str) {
                Some("gold_in") => "gold_in",
                Some("buy") => "bought",
                _ => continue,
            };
            out.push(Melted {
                date: st::str_of(&r, "date").unwrap_or("").into(),
                number: st::str_of(&r, "number").unwrap_or("").into(),
                party: st::uuid_of(&r, "party"),
                kind,
                weight: num(l.get("weight_mg")),
                purity_bp: of_karat(num(l.get("karat")) as i64),
                fine: num(l.get("fine_mg")),
            });
        }
    }

    for s in st::list_all(ctx, APP, "sale", None, &[]).await? {
        if st::str_of(&s, "state") != Some("posted") {
            continue;
        }
        let ins = s
            .get("lines")
            .and_then(|v| v.get("trade_ins"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for t in &ins {
            let weight = mg_of(t.get("weight")).unwrap_or(0);
            let karat = num(t.get("karat")) as i64;
            out.push(Melted {
                date: st::str_of(&s, "date").unwrap_or("").into(),
                number: st::str_of(&s, "number").unwrap_or("").into(),
                party: st::uuid_of(&s, "party"),
                kind: "trade_in",
                weight,
                purity_bp: of_karat(karat),
                fine: p.fine(weight, karat),
            });
        }
    }

    out.retain(|m| within(&m.date, from, to));
    out.sort_by(|a, b| (&a.date, &a.number).cmp(&(&b.date, &b.number)));
    let ids: Vec<Uuid> = out.iter().filter_map(|m| m.party).collect();
    let names = party_names(ctx, &ids).await?;
    let (mut weight, mut fine) = (0i128, 0i128);
    let rows: Vec<Value> = out
        .iter()
        .map(|m| {
            weight += m.weight;
            fine += m.fine;
            json!({
                "date": m.date,
                "number": m.number,
                "party": m.party.and_then(|id| names.get(&id).cloned()).unwrap_or_default(),
                "kind": m.kind,
                "weight": grams(m.weight),
                "purity": per_mille(m.purity_bp),
                "fine": grams(m.fine),
            })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("date", "date", "date"),
            col("number", "number", "text"),
            col("party", "party", "text"),
            col("kind", "kind", "enum"),
            col("weight", "weight", "qty"),
            col("purity", "purity", "qty"),
            col("fine", "fine", "qty"),
        ],
        "rows": rows,
        "totals": { "weight": grams(weight), "fine": grams(fine) },
        "chart": null,
    }))
}
