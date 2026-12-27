//! Position cost: the moving-average cost of the gold on hand, replayed from the posted vouchers
//! and counter sales (a tag sold is a relief, old gold taken in part payment is a priced receipt).
//!
//! One position per purity group. A line's purity is read from its fine/weight (parts of ten thousand,
//! never a fixed karat); a purity within `band_bp` (default 500, input `band_bp`) of an existing group's
//! anchor joins that group, so scrap of 735 and 750 are one pool while a 995 bar is its own position. A position holds fine milligrams F, the base cost B and the cost in the company's document
//! currency U. A receipt adds its document value; a relief takes `round_half_even(B x f / F)` and a
//! relief of the whole position takes B and U exactly (D2). The cost currency value is the typed amount
//! of the document when it was typed in that currency, else the base value converted at the company
//! rate table of the document date, so the report never reads today's rate (D3).

use std::collections::BTreeMap;

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_posting::{Code, Mode, div_round, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::{
    APP, Purity, SALE, base_code, company, dec_of, grams, in_str, mg_of, purity, unit_id,
};

#[derive(Default, Clone)]
struct Pos {
    /// Fine milligrams on hand.
    f: i128,
    /// Cost in base minor units.
    b: i128,
    /// Cost in cost-currency minor units.
    u: i128,
}

/// One gold line of a posted voucher or counter sale, in replay order.
struct Move {
    receive: bool,
    bp: i128,
    fine: i128,
    unit: String,
    amount: i128,
    base: i128,
    /// the books' own valuation of the receipt in `cost_unit` (0 = none)
    cost_unit: String,
    cost_minor: i128,
    date: String,
}

fn int_of(v: Option<&Value>) -> i128 {
    dec_of(v).and_then(|d| d.trunc().to_i128()).unwrap_or(0)
}

/// Default width of a purity group, in parts of ten thousand (5 points of fineness).
const BAND_BP: i128 = 500;

/// The anchor of the group a purity belongs to; a purity outside every band starts a new group.
fn anchor_of(book: &mut BTreeMap<i128, Pos>, bp: i128, band: i128) -> i128 {
    let near = book
        .keys()
        .filter(|a| (**a - bp).abs() <= band)
        .min_by_key(|a| ((**a - bp).abs(), **a))
        .copied();
    let a = near.unwrap_or(bp);
    book.entry(a).or_default();
    a
}

/// The moves of one counter sale: the pieces sold go out, the old gold taken comes in at the value
/// the customer was given for it (in the base unit).
fn sale_moves(rec: &sotun_store::Record, pur: &Purity, date: &str, out: &mut Vec<Move>) {
    let part = |key: &str| {
        let v = rec.get("lines").and_then(|v| v.get(key));
        v.and_then(Value::as_array).cloned().unwrap_or_default()
    };
    let mut push = |l: &Value, receive: bool, base: i128| {
        let weight = mg_of(l.get("weight")).unwrap_or(0);
        let fine = pur.fine(weight, l.get("karat").and_then(Value::as_i64).unwrap_or(0));
        if weight <= 0 || fine <= 0 {
            return;
        }
        out.push(Move {
            receive,
            bp: div_round(fine * 10_000, weight, Mode::HalfEven),
            fine,
            unit: String::new(),
            amount: base,
            base,
            cost_unit: String::new(),
            cost_minor: 0,
            date: date.to_string(),
        });
    };
    for l in part("lines") {
        if l.get("metal").and_then(Value::as_str).unwrap_or("gold") == "gold" {
            push(&l, false, 0);
        }
    }
    for t in part("trade_ins") {
        push(&t, true, int_of(t.get("value_minor")));
    }
}

/// The position moves of every posted voucher and counter sale, by date; on one date the vouchers
/// come first (in number order), so gold bought that day is there to be sold at the counter.
async fn moves(ctx: &Ctx) -> Result<Vec<Move>> {
    let mut docs: Vec<(String, String, Vec<Value>)> = Vec::new();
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
        docs.push((
            st::str_of(&r, "date").unwrap_or("").to_string(),
            st::str_of(&r, "number").unwrap_or("").to_string(),
            lines,
        ));
    }
    docs.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
    let mut out = Vec::new();
    for (date, _, lines) in docs {
        for l in &lines {
            let receive = match l.get("kind").and_then(Value::as_str) {
                Some("gold_in" | "buy") => true,
                Some("gold_out" | "sell") => false,
                _ => continue,
            };
            if let Some(m) = l.get("metal").and_then(Value::as_str)
                && m != "gold"
            {
                continue;
            }
            let weight = int_of(l.get("weight_mg"));
            let fine = int_of(l.get("fine_mg"));
            if weight <= 0 || fine <= 0 {
                continue;
            }
            out.push(Move {
                receive,
                bp: div_round(fine * 10_000, weight, Mode::HalfEven),
                fine,
                unit: l
                    .get("unit")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                amount: int_of(l.get("amount_minor")),
                base: int_of(l.get("base_minor")),
                cost_unit: l
                    .get("cost_unit")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                cost_minor: int_of(l.get("cost_minor")),
                date: date.clone(),
            });
        }
    }
    let pur = purity(ctx).await?;
    let mut sales = st::list_all(ctx, APP, SALE.model, None, &["date", "number"]).await?;
    sales.retain(|r| st::str_of(r, "state") == Some("posted"));
    for r in &sales {
        let date = st::str_of(r, "date").unwrap_or("").to_string();
        sale_moves(r, &pur, &date, &mut out);
    }
    // stable: the order within a date is kept
    out.sort_by(|a, b| a.date.cmp(&b.date));
    Ok(out)
}

/// `amount` of the cost-currency minor units for a base value, at the table rate of `date`.
async fn base_to_cost(
    ctx: &Ctx,
    cost: &str,
    cost_scale: u32,
    base_scale: u32,
    date: &str,
    base_minor: i128,
) -> Result<Option<i128>> {
    let Some(rate) = sarbast_money::rates::table_rate(ctx, cost, date, None).await? else {
        return Ok(None);
    };
    if rate.is_zero() {
        return Ok(None);
    }
    let base_major = Decimal::from_i128_with_scale(base_minor, base_scale);
    let minor = (base_major / rate) * Decimal::from(10_i64.pow(cost_scale));
    Ok(sarbast_posting::num::round_decimal(minor, 0, Mode::HalfEven).to_i128())
}

/// Take `f` fine milligrams from a position at its running average.
fn relieve(p: &mut Pos, f: i128) -> (i128, i128, i128) {
    let take = f.min(p.f);
    if take <= 0 {
        return (0, 0, 0);
    }
    let (b, u) = if take == p.f {
        (p.b, p.u)
    } else {
        (
            div_round(p.b * take, p.f, Mode::HalfEven),
            div_round(p.u * take, p.f, Mode::HalfEven),
        )
    };
    p.f -= take;
    p.b -= b;
    p.u -= u;
    (take, b, u)
}

/// `sb_gold.report.position_cost`: the moving-average cost of the gold on hand per purity.
pub async fn report(ctx: &Ctx, input: &Value) -> Result<Value> {
    let base = base_code(ctx).await?;
    let cost = match in_str(input, "unit") {
        Some(u) => u.to_string(),
        None => company(ctx)
            .await?
            .and_then(|c| st::str_of(&c, "default_doc_currency").map(str::to_string))
            .filter(|c| !c.is_empty())
            .unwrap_or_else(|| base.clone()),
    };
    let scale = |code: String| async move {
        match unit_id(ctx, &code).await? {
            Some(id) => sarbast_money::rates::scale_of(ctx, id).await,
            None => Err(Code::Validation.with("unknown unit", &[("unit", code)])),
        }
    };
    let cost_scale = scale(cost.clone()).await?;
    let base_scale = scale(base.clone()).await?;

    let band = dec_of(input.get("band_bp"))
        .and_then(|d| d.trunc().to_i128())
        .filter(|b| *b >= 0)
        .unwrap_or(BAND_BP);
    let (book, unpriced) = replay(
        ctx,
        (&base, &cost),
        (cost_scale, base_scale),
        band,
        in_str(input, "as_of"),
    )
    .await?;
    finish(book, unpriced, &cost, &base, cost_scale)
}

/// Replay every posted gold voucher and counter sale dated up to `as_of` (all when `None`) into the position book.
async fn replay(
    ctx: &Ctx,
    (base, cost): (&str, &str),
    (cost_scale, base_scale): (u32, u32),
    band: i128,
    as_of: Option<&str>,
) -> Result<(BTreeMap<i128, Pos>, i64)> {
    let mut book: BTreeMap<i128, Pos> = BTreeMap::new();
    let mut unpriced = 0_i64;
    for m in moves(ctx).await? {
        if as_of.is_some_and(|d| m.date.as_str() > d) {
            continue;
        }
        let bp = anchor_of(&mut book, m.bp, band);
        if m.receive {
            let pos = book.get_mut(&bp).expect("anchor exists");
            let base_v = if m.base > 0 {
                m.base
            } else if m.unit.is_empty() || m.unit == base {
                m.amount
            } else {
                0
            };
            let cost_v = if m.cost_unit == cost && m.cost_minor > 0 {
                Some(m.cost_minor)
            } else if m.unit == cost && m.amount > 0 {
                Some(m.amount)
            } else if cost == base {
                Some(base_v).filter(|v| *v > 0)
            } else if base_v > 0 {
                base_to_cost(ctx, cost, cost_scale, base_scale, &m.date, base_v).await?
            } else {
                None
            };
            match cost_v {
                Some(u) => {
                    pos.f += m.fine;
                    pos.b += base_v;
                    pos.u += u;
                }
                None => {
                    // not priced: valued at the running average, so the average stays put
                    unpriced += 1;
                    let (b, u) = if pos.f > 0 {
                        (
                            div_round(pos.b * m.fine, pos.f, Mode::HalfEven),
                            div_round(pos.u * m.fine, pos.f, Mode::HalfEven),
                        )
                    } else {
                        (0, 0)
                    };
                    pos.f += m.fine;
                    pos.b += b;
                    pos.u += u;
                }
            }
        } else {
            let mut left = m.fine;
            if let Some(p) = book.get_mut(&bp) {
                left -= relieve(p, left).0;
            }
            for (a, p) in book.iter_mut() {
                if left <= 0 {
                    break;
                }
                if *a != bp {
                    left -= relieve(p, left).0;
                }
            }
        }
    }

    Ok((book, unpriced))
}

/// The provider the gold area registers with the ledger reports.
pub fn provider<'a>(
    ctx: &'a Ctx,
    as_of: Option<&'a str>,
) -> sarbast_posting::inventory::Valuation<'a> {
    Box::pin(inventory_base(ctx, as_of))
}

/// Total base cost of the gold on hand after every voucher dated up to `as_of`: the gold
/// inventory asset (D16), the same moving average as the position cost report.
pub async fn inventory_base(ctx: &Ctx, as_of: Option<&str>) -> Result<i128> {
    let base = base_code(ctx).await?;
    let Some(id) = unit_id(ctx, &base).await? else {
        return Ok(0);
    };
    let scale = sarbast_money::rates::scale_of(ctx, id).await?;
    let (book, _) = replay(ctx, (&base, &base), (scale, scale), BAND_BP, as_of).await?;
    Ok(book.values().filter(|p| p.f > 0).map(|p| p.b).sum())
}

fn finish(
    book: BTreeMap<i128, Pos>,
    unpriced: i64,
    cost: &str,
    base: &str,
    cost_scale: u32,
) -> Result<Value> {
    let mut rows = Vec::new();
    let (mut tf, mut tb, mut tu) = (0_i128, 0_i128, 0_i128);
    for (bp, p) in &book {
        if p.f <= 0 {
            continue;
        }
        tf += p.f;
        tb += p.b;
        tu += p.u;
        let usd = Decimal::from_i128_with_scale(p.u, cost_scale);
        let fine_g = Decimal::from_i128_with_scale(p.f, 3);
        let at = Decimal::from_i128_with_scale(*bp, 4);
        let avg = (usd / fine_g * at).round_dp(4);
        rows.push(json!({
            "item": format!("{}", bp / 10),
            "purity_bp": bp,
            "on_hand": grams(div_round(p.f * 10_000, *bp, Mode::HalfEven)),
            "fine": grams(p.f),
            "avg_cost": avg.normalize().to_string(),
            "cost": usd.round_dp(cost_scale).to_string(),
            "cost_base": p.b.to_string(),
        }));
    }
    Ok(json!({
        "columns": [
            { "key": "item", "label": "Purity", "kind": "text" },
            { "key": "on_hand", "label": "Weight (g)", "kind": "qty" },
            { "key": "avg_cost", "label": format!("Average cost ({cost}/g)"), "kind": "text" },
            { "key": "cost", "label": format!("Cost ({cost})"), "kind": "text" },
        ],
        "rows": rows,
        "cost_unit": cost,
        "base_unit": base,
        "unpriced_receipts": unpriced,
        "totals": {
            "fine": grams(tf),
            "cost": Decimal::from_i128_with_scale(tu, cost_scale).to_string(),
            "cost_base": tb.to_string(),
        },
        "chart": null,
    }))
}
