//! Gold reports over posted documents: profit per sold piece and the melted-gold lists.

use std::collections::HashMap;

use sarbast_posting::{Mode, div_round, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, XAG, XAU, XPT, account_id, grams, metal_value, mg_of, money, party_balances, party_names,
    purity, unit_id,
};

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
    let tags: HashMap<String, (String, String, i128)> = st::list_all(ctx, APP, "tag", None, &[])
        .await?
        .iter()
        .filter_map(|t| {
            Some((
                st::id_of(t).ok()?.to_string(),
                (
                    st::str_of(t, "tag").unwrap_or("").to_string(),
                    st::str_of(t, "name").unwrap_or("").to_string(),
                    st::minor_of(t, "cost_minor"),
                ),
            ))
        })
        .collect();
    let sales = st::list_all(ctx, APP, "sale", None, &["date", "number"]).await?;
    let mut rows = Vec::new();
    // weight, metal, wage, stone, discount, cost, profit, net
    let mut sum = [0i128; 8];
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
            let profit = num(l.get("profit_minor"));
            let (code, name, cost) = l
                .get("tag_id")
                .and_then(Value::as_str)
                .and_then(|id| tags.get(id))
                .cloned()
                .unwrap_or_default();
            // everything the customer paid for the piece, less what it cost the shop (cost is
            // the full piece cost, metal included); a piece with no cost on file shows only what
            // it earned over its metal
            let margin = wage + stone + profit - discount;
            let net = if cost > 0 {
                metal + margin - cost
            } else {
                margin
            };
            for (total, v) in sum
                .iter_mut()
                .zip([weight, metal, wage, stone, discount, cost, profit, net])
            {
                *total += v;
            }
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
                "margin": money(unit, margin),
                "cost": money(unit, cost),
                "net": money(unit, net),
            }));
        }
    }
    let [weight, metal, wage, stone, discount, cost, profit, net] = sum;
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
            col("cost", "cost", "money"),
            col("net", "net", "money"),
        ],
        "rows": rows,
        "totals": {
            "weight": grams(weight),
            "metal": money(unit, metal),
            "wage": money(unit, wage),
            "stone": money(unit, stone),
            "discount": money(unit, discount),
            "margin": money(unit, wage + stone + profit - discount),
            "cost": money(unit, cost),
            "net": money(unit, net),
        },
        "chart": null,
    }))
}

/// Which way a party balance points; positive means they owe us.
fn side(v: i128) -> &'static str {
    match v {
        0 => "settled",
        v if v > 0 => "owes_us",
        _ => "we_owe",
    }
}

/// `gold.report.party_balances`: what each party owes or is owed today, in weight and money.
/// Parties with nothing open are left out; amounts are unsigned and the side columns filter
/// weight and money claims and debts.
pub async fn balances(ctx: &Ctx, unit: &str) -> Result<Value> {
    let p = purity(ctx).await?;
    // gold (fine mg), silver, platinum, money
    let mut by_party: HashMap<Uuid, [i128; 4]> = HashMap::new();
    for (slot, key, code) in [
        (0, "gold_party", XAU),
        (1, "gold_party", XAG),
        (2, "gold_party", XPT),
        (3, "ar", unit),
        (3, "ap", unit),
    ] {
        let (Some(acc), Some(u)) = (account_id(ctx, key).await?, unit_id(ctx, code).await?) else {
            continue;
        };
        for (party, balance, _, _) in party_balances(ctx, acc, u).await? {
            by_party.entry(party).or_default()[slot] += balance;
        }
    }
    // G-B19: money held in other currencies stays in its own unit, one column pair per currency
    let mut foreign: HashMap<Uuid, HashMap<String, i128>> = HashMap::new();
    let mut units: Vec<String> = Vec::new();
    for (party, cells) in sarbast_party::party::balances_by_unit(ctx, None, None).await? {
        for (code, minor) in cells {
            if code == unit || [XAU, XAG, XPT].contains(&code.as_str()) || minor == 0 {
                continue;
            }
            if !units.contains(&code) {
                units.push(code.clone());
            }
            foreign.entry(party).or_default().insert(code, minor);
        }
    }
    units.sort();
    by_party.retain(|_, v| v.iter().any(|x| *x != 0));
    for party in foreign.keys() {
        by_party.entry(*party).or_default();
    }
    let ids: Vec<Uuid> = by_party.keys().copied().collect();
    let mut parties = crate::common::party_records(ctx, &ids).await?;
    parties.sort_by(|a, b| st::str_of(a, "name").cmp(&st::str_of(b, "name")));
    let mut rows = Vec::new();
    for r in &parties {
        let Some([gold, silver, platinum, cash]) = by_party.get(&st::id_of(r)?).copied() else {
            continue;
        };
        let gold = p.as_ref_karat(gold);
        let held = foreign.get(&st::id_of(r)?);
        let mut row = json!({
            "party": st::str_of(r, "name").unwrap_or(""),
            "group": st::str_of(r, "group_name").unwrap_or(""),
            "city": st::str_of(r, "city").unwrap_or(""),
            "gold": grams(gold.abs()),
            "gold_side": side(gold),
            "silver": grams(silver.abs()),
            "silver_side": side(silver),
            "platinum": grams(platinum.abs()),
            "platinum_side": side(platinum),
            "money": money(unit, cash.abs()),
            "money_side": side(cash),
        });
        for code in &units {
            let minor = held.and_then(|h| h.get(code)).copied().unwrap_or(0);
            row[format!("money_{code}")] = money(code, minor.abs());
            row[format!("money_{code}_side")] = json!(side(minor));
        }
        rows.push(row);
    }
    // the gold column is told in the shop's reference karat; the header text exists for 18, 21, 22, 24
    let gold_label = if p.ref_karat == 21 {
        "gold_ref".to_string()
    } else {
        format!("gold_ref_{}", p.ref_karat)
    };
    let mut columns = vec![
            col("party", "party", "text"),
            col("group", "group", "text"),
            col("city", "city", "text"),
            col("gold", &gold_label, "qty"),
            col("gold_side", "gold_side", "enum"),
            col("silver", "silver", "qty"),
            col("silver_side", "silver_side", "enum"),
            col("platinum", "platinum", "qty"),
            col("platinum_side", "platinum_side", "enum"),
            col("money", "money", "money"),
            col("money_side", "money_side", "enum"),
    ];
    for code in &units {
        columns.push(col(&format!("money_{code}"), code, "money"));
        columns.push(col(&format!("money_{code}_side"), "money_side", "enum"));
    }
    Ok(json!({
        "columns": columns,
        "rows": rows,
        "totals": {},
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
            // silver and platinum lines have no karat: listed apart as "other metal"
            let other = matches!(
                l.get("metal").and_then(Value::as_str),
                Some("silver" | "platinum")
            );
            let kind = match l.get("kind").and_then(Value::as_str) {
                Some("gold_in" | "buy") if other => "other_metal",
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
                purity_bp: if other {
                    0
                } else {
                    of_karat(num(l.get("karat")) as i64)
                },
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

/// One melted-gold voucher line: date, number, party, kind, fine, amount.
type MeltedLine = (String, String, Option<Uuid>, &'static str, i128, i128);
/// `gold.report.melted_profit`: profit on melted (raw) gold bought and sold by voucher. Each sold
/// line is costed at the average price paid per fine gram over the gold bought in the same period.
pub async fn melted_profit(ctx: &Ctx, unit: &str, from: &str, to: &str) -> Result<Value> {
    // date, number, party, kind, fine, amount
    let mut lines: Vec<MeltedLine> = Vec::new();
    for r in st::list_all(ctx, APP, "voucher", None, &[]).await? {
        let date = st::str_of(&r, "date").unwrap_or("");
        if st::str_of(&r, "state") != Some("posted") || date > to {
            continue;
        }
        let rows = r
            .get("rows")
            .and_then(|v| v.get("lines"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for l in &rows {
            if matches!(
                l.get("metal").and_then(Value::as_str),
                Some("silver" | "platinum")
            ) {
                continue;
            }
            let kind = match l.get("kind").and_then(Value::as_str) {
                Some("buy") => "bought",
                Some("sell") => "sold",
                _ => continue,
            };
            lines.push((
                date.into(),
                st::str_of(&r, "number").unwrap_or("").into(),
                st::uuid_of(&r, "party"),
                kind,
                num(l.get("fine_mg")),
                // a line priced in a foreign currency carries its frozen base value (G-B4)
                if l.get("unit").is_some_and(|u| !u.is_null()) && l.get("base_minor").is_some() {
                    num(l.get("base_minor"))
                } else {
                    num(l.get("amount_minor"))
                },
            ));
        }
    }
    lines.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
    let (bought_fine, bought_cost) = lines
        .iter()
        .filter(|l| l.3 == "bought")
        .fold((0i128, 0i128), |(f, c), l| (f + l.4, c + l.5));
    lines.retain(|l| within(&l.0, from, to));
    let ids: Vec<Uuid> = lines.iter().filter_map(|l| l.2).collect();
    let names = party_names(ctx, &ids).await?;
    let (mut cost_sum, mut profit_sum) = (0i128, 0i128);
    let (mut fine_sum, mut amount_sum) = (0i128, 0i128);
    let rows: Vec<Value> = lines
        .iter()
        .map(|(date, number, party, kind, fine, amount)| {
            if *kind == "sold" {
                fine_sum += fine;
                amount_sum += amount;
            }
            let (cost, profit) = if *kind == "sold" && bought_fine > 0 {
                let cost = div_round(bought_cost * fine, bought_fine, Mode::HalfEven);
                cost_sum += cost;
                profit_sum += amount - cost;
                (money(unit, cost), money(unit, amount - cost))
            } else {
                (Value::Null, Value::Null)
            };
            json!({
                "date": date,
                "number": number,
                "party": party.and_then(|id| names.get(&id).cloned()).unwrap_or_default(),
                "kind": kind,
                "fine": grams(*fine),
                "amount": money(unit, *amount),
                "cost": cost,
                "profit": profit,
            })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("date", "date", "date"),
            col("number", "number", "text"),
            col("party", "party", "text"),
            col("kind", "kind", "enum"),
            col("fine", "fine", "qty"),
            col("amount", "amount", "money"),
            col("cost", "cost", "money"),
            col("profit", "profit", "money"),
        ],
        "rows": rows,
        "totals": {
            "kind": "sold",
            "fine": grams(fine_sum),
            "amount": money(unit, amount_sum),
            "cost": money(unit, cost_sum),
            "profit": money(unit, profit_sum),
        },
        "chart": null,
    }))
}

/// `gold.report.made_turnover`: turnover of made (tagged) pieces per day: pieces sold, weight and
/// takings (metal + wage + stone - discount), plus the wage margin, with the pieces still in stock.
pub async fn made_turnover(ctx: &Ctx, unit: &str, from: &str, to: &str) -> Result<Value> {
    let mut days: std::collections::BTreeMap<String, [i128; 4]> = Default::default();
    for s in st::list_all(ctx, APP, "sale", None, &["date", "number"]).await? {
        let date = st::str_of(&s, "date").unwrap_or("").to_string();
        if st::str_of(&s, "state") != Some("posted") || !within(&date, from, to) {
            continue;
        }
        let lines = s
            .get("lines")
            .and_then(|v| v.get("lines"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for l in lines
            .iter()
            .filter(|l| l.get("tag_id").and_then(Value::as_str).is_some())
        {
            let weight = mg_of(l.get("weight")).unwrap_or(0);
            let wage = num(l.get("wage_minor"));
            let stone = num(l.get("stone_minor"));
            let discount = num(l.get("discount_minor"));
            let takings = metal_value(weight, num(l.get("rate_minor"))) + wage + stone - discount;
            let d = days.entry(date.clone()).or_default();
            for (t, v) in d
                .iter_mut()
                .zip([1, weight, takings, wage + stone - discount])
            {
                *t += v;
            }
        }
    }
    let mut sum = [0i128; 4];
    let rows: Vec<Value> = days
        .iter()
        .map(|(date, d)| {
            for (t, v) in sum.iter_mut().zip(d) {
                *t += v;
            }
            json!({
                "date": date,
                "pieces": d[0].to_string(),
                "weight": grams(d[1]),
                "takings": money(unit, d[2]),
                "margin": money(unit, d[3]),
            })
        })
        .collect();
    let (mut in_stock, mut stock_weight) = (0i128, 0i128);
    for t in st::list_all(ctx, APP, "tag", None, &[]).await? {
        if st::str_of(&t, "status") == Some("in_stock") {
            in_stock += 1;
            stock_weight += mg_of(t.get("weight")).unwrap_or(0);
        }
    }
    Ok(json!({
        "columns": [
            col("date", "date", "date"),
            col("pieces", "pieces", "text"),
            col("weight", "weight", "qty"),
            col("takings", "takings", "money"),
            col("margin", "margin", "money"),
        ],
        "rows": rows,
        "totals": {
            "pieces": sum[0].to_string(),
            "weight": grams(sum[1]),
            "takings": money(unit, sum[2]),
            "margin": money(unit, sum[3]),
            "in_stock": in_stock.to_string(),
            "in_stock_weight": grams(stock_weight),
        },
        "chart": null,
    }))
}

/// `gold.report.made_stones`: made goods with stones: every tagged piece that has stones set in it,
/// with its status, weight, the stone kinds and the carats set (stone columns of the report).
pub async fn made_stones(ctx: &Ctx) -> Result<Value> {
    let names: HashMap<Uuid, String> = st::list_all(ctx, APP, "stone", None, &[])
        .await?
        .iter()
        .filter_map(|r| {
            Some((
                st::uuid_of(r, "id")?,
                st::str_of(r, "name").unwrap_or("").to_string(),
            ))
        })
        .collect();
    let set = crate::stone::set_stones(ctx).await?;
    let (mut pieces, mut weight_sum, mut carat_sum) = (0i128, 0i128, 0i128);
    let mut rows = Vec::new();
    for t in st::list_all(ctx, APP, "tag", None, &["tag"]).await? {
        let Some(per) = st::uuid_of(&t, "id").and_then(|id| set.get(&id)) else {
            continue;
        };
        let carats: i128 = per.values().sum();
        if carats <= 0 {
            continue;
        }
        let mut kinds: Vec<String> = per
            .iter()
            .filter(|(_, c)| **c > 0)
            .map(|(sid, c)| {
                format!(
                    "{} {}",
                    names.get(sid).map(String::as_str).unwrap_or("?"),
                    grams(*c)
                )
            })
            .collect();
        kinds.sort();
        let weight = mg_of(t.get("weight")).unwrap_or(0);
        pieces += 1;
        weight_sum += weight;
        carat_sum += carats;
        rows.push(json!({
            "tag": st::str_of(&t, "tag").unwrap_or(""),
            "name": st::str_of(&t, "name").unwrap_or(""),
            "status": st::str_of(&t, "status").unwrap_or(""),
            "weight": grams(weight),
            "stones": kinds.join(", "),
            "carats": grams(carats),
        }));
    }
    Ok(json!({
        "columns": [
            col("tag", "tag", "text"),
            col("name", "name", "text"),
            col("status", "status", "text"),
            col("weight", "weight", "qty"),
            col("stones", "stones", "text"),
            col("carats", "carats", "qty"),
        ],
        "rows": rows,
        "totals": {
            "pieces": pieces.to_string(),
            "weight": grams(weight_sum),
            "carats": grams(carat_sum),
        },
        "chart": null,
    }))
}

/// `gold.report.conditional`: conditional gold (taken at a claimed purity until the lab grades it),
/// waiting or graded, with the claimed and graded fine weight and the difference between them.
pub async fn conditional(ctx: &Ctx, from: &str, to: &str) -> Result<Value> {
    let mut recs: Vec<_> = st::list_all(ctx, APP, "assay", None, &["date", "number"])
        .await?
        .into_iter()
        .filter(|r| {
            matches!(st::str_of(r, "state"), Some("posted" | "assayed"))
                && within(st::str_of(r, "date").unwrap_or(""), from, to)
        })
        .collect();
    recs.sort_by(|a, b| {
        (st::str_of(a, "date"), st::str_of(a, "number"))
            .cmp(&(st::str_of(b, "date"), st::str_of(b, "number")))
    });
    let ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = party_names(ctx, &ids).await?;
    let labs: HashMap<Uuid, String> = st::list_all(ctx, APP, "assay_lab", None, &["name"])
        .await?
        .iter()
        .filter_map(|r| Some((st::id_of(r).ok()?, st::str_of(r, "name")?.to_string())))
        .collect();
    let (mut weight, mut claimed_fine, mut fine, mut change) = (0i128, 0i128, 0i128, 0i128);
    let rows: Vec<Value> = recs
        .iter()
        .map(|r| {
            let graded = st::str_of(r, "state") == Some("assayed");
            let w = st::minor_of(r, "weight_mg");
            let cf = st::minor_of(r, "claimed_fine_mg");
            weight += w;
            claimed_fine += cf;
            let (purity, f, ch) = if graded {
                let f = st::minor_of(r, "fine_mg");
                fine += f;
                change += f - cf;
                (
                    per_mille(i128::from(st::int_of(r, "result_bp").unwrap_or(0))),
                    grams(f),
                    grams(f - cf),
                )
            } else {
                (String::new(), String::new(), String::new())
            };
            json!({
                "date": st::str_of(r, "date").unwrap_or(""),
                "number": st::str_of(r, "number").unwrap_or(""),
                "party": st::uuid_of(r, "party").and_then(|id| names.get(&id).cloned()).unwrap_or_default(),
                "lab": st::uuid_of(r, "lab").and_then(|id| labs.get(&id).cloned()).unwrap_or_default(),
                "kind": if graded { "assayed" } else { "assay_waiting" },
                "weight": grams(w),
                "claimed": per_mille(i128::from(st::int_of(r, "claimed_bp").unwrap_or(0))),
                "claimed_fine": grams(cf),
                "purity": purity,
                "fine": f,
                "change": ch,
            })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("date", "date", "date"),
            col("number", "number", "text"),
            col("party", "party", "text"),
            col("lab", "lab", "text"),
            col("kind", "kind", "enum"),
            col("weight", "weight", "qty"),
            col("claimed", "claimed", "qty"),
            col("claimed_fine", "claimed_fine", "qty"),
            col("purity", "purity", "qty"),
            col("fine", "fine", "qty"),
            col("change", "change", "qty"),
        ],
        "rows": rows,
        "totals": {
            "weight": grams(weight),
            "claimed_fine": grams(claimed_fine),
            "fine": grams(fine),
            "change": grams(change),
        },
        "chart": null,
    }))
}
