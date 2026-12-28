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
//!
//! The replay follows the metal lines of the posted entries, so every document is in: tag intakes,
//! wholesale, workshop losses, opening metal. Metal that moves on account (no price) is valued at
//! the gold rate of its day, on both sides: the stock and the party's metal balance. A fixing takes
//! that balance off at the value it was booked at; the difference to the fixed price is the result.

use std::collections::BTreeMap;

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_posting::inventory::Holding;
use sarbast_posting::{Code, Mode, div_round, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, Purity, SALE, XAU, base_code, company, dec_of, grams, in_str, mg_of, parse_minor, purity,
    unit_id,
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

/// One gold line of a posted document, in replay order.
struct Move {
    receive: bool,
    /// Moved on account: the other side is a party's metal balance, not money.
    open: bool,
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
            open: false,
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

/// The gold lines of one voucher that go through the stock.
fn voucher_moves(rec: &Record, date: &str, out: &mut Vec<Move>) {
    let lines = rec
        .get("rows")
        .and_then(|v| v.get("lines"))
        .and_then(Value::as_array);
    for l in lines.into_iter().flatten() {
        let (receive, open) = match l.get("kind").and_then(Value::as_str) {
            Some("gold_in") => (true, true),
            Some("buy") => (true, false),
            Some("gold_out") => (false, true),
            Some("sell") => (false, false),
            _ => continue,
        };
        let text = |k: &str| l.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        // handed straight to a third party: it never enters the stock
        if (open && !text("third").is_empty()) || !matches!(text("metal").as_str(), "" | "gold") {
            continue;
        }
        let weight = int_of(l.get("weight_mg"));
        let fine = int_of(l.get("fine_mg"));
        if weight <= 0 || fine <= 0 {
            continue;
        }
        out.push(Move {
            receive,
            open,
            bp: div_round(fine * 10_000, weight, Mode::HalfEven),
            fine,
            unit: text("unit"),
            amount: int_of(l.get("amount_minor")),
            base: int_of(l.get("base_minor")),
            cost_unit: text("cost_unit"),
            cost_minor: int_of(l.get("cost_minor")),
            date: date.to_string(),
        });
    }
}

/// The metal side of one posted entry, in fine milligrams (debit positive).
#[derive(Default)]
struct Entry {
    date: String,
    /// Order within a date: metal coming in, vouchers, other documents, counter sales.
    class: u8,
    number: String,
    moves: Vec<Move>,
    /// Each party's metal balance.
    parties: Vec<(Uuid, i128)>,
    /// The opening metal capital.
    opening: i128,
}

/// The metal lines of every posted entry dated up to `as_of`: (entry, date, number, source kind,
/// source id, account key, party, net). Reversed entries, their mirrors and the carry-over pairs of
/// a closing leave the positions as they were, so they are left out.
async fn metal_lines(ctx: &Ctx, as_of: Option<&str>) -> Result<Vec<[String; 8]>> {
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select e.id::text, e.\"date\"::text, coalesce(e.\"number\"::text, ''), \
                coalesce(e.source_kind::text, ''), coalesce(e.source_id::text, ''), \
                a.system_key::text, coalesce(l.party::text, ''), \
                sum(l.debit_minor - l.credit_minor)::text \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         join {u} u on u.id = l.unit \
         where u.code = $1 and e.state::text = 'posted' and e.reverses is null \
           and coalesce(e.purpose, '') not in ('closing_out', 'closing_in') \
           and e.archived_at is null and l.archived_at is null \
           and a.system_key in \
               ('gold_stock', 'gold_workshop', 'gold_conversion', 'gold_party', 'gold_opening') \
           and ($2::text is null or e.\"date\" <= $2::text::date) \
         group by e.id, e.\"date\", e.\"number\", e.source_kind, e.source_id, a.system_key, l.party \
         order by e.\"date\", e.id"
    )))
    .bind(XAU)
    .bind(as_of)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    rows.iter()
        .map(|r| {
            let mut out: [String; 8] = Default::default();
            for (i, v) in out.iter_mut().enumerate() {
                *v = sqlx::Row::try_get(r, i)?;
            }
            Ok(out)
        })
        .collect()
}

/// Every posted entry that moves gold, in replay order.
async fn entries(ctx: &Ctx, as_of: Option<&str>) -> Result<Vec<Entry>> {
    let by_entry = |recs: Vec<Record>| -> BTreeMap<String, Record> {
        recs.into_iter()
            .filter_map(|r| Some((st::uuid_of(&r, "journal_entry")?.to_string(), r)))
            .collect()
    };
    let vouchers = by_entry(st::list_all(ctx, APP, "voucher", None, &[]).await?);
    let sales = by_entry(st::list_all(ctx, APP, SALE.model, None, &[]).await?);
    let mut weighed = by_entry(st::list_all(ctx, APP, "wholesale_tx", None, &[]).await?);
    weighed.extend(by_entry(st::list_all(ctx, APP, "intake", None, &[]).await?));
    let karats: BTreeMap<String, i64> = st::list_all(ctx, APP, "tag", None, &[])
        .await?
        .iter()
        .filter_map(|t| Some((st::id_of(t).ok()?.to_string(), st::int_of(t, "karat")?)))
        .collect();
    let pur = purity(ctx).await?;

    let mut out: Vec<Entry> = Vec::new();
    let mut last = String::new();
    // net change of the metal the company holds itself, per entry of `out`
    let mut own: Vec<(i128, String, String, String)> = Vec::new();
    for [id, date, number, kind, source, account, party, net] in metal_lines(ctx, as_of).await? {
        if id != last {
            out.push(Entry {
                date,
                number,
                ..Default::default()
            });
            own.push((0, id.clone(), kind, source));
            last = id;
        }
        let net = parse_minor(&net)?;
        let e = out.last_mut().expect("just pushed");
        match (account.as_str(), party.parse::<Uuid>()) {
            ("gold_party", Ok(p)) => e.parties.push((p, net)),
            ("gold_opening", _) => e.opening += net,
            _ => own.last_mut().expect("just pushed").0 += net,
        }
    }
    for (e, (net, id, kind, source)) in out.iter_mut().zip(own) {
        if let Some(v) = vouchers.get(&id) {
            e.class = 1;
            voucher_moves(v, &e.date, &mut e.moves);
        } else if let Some(s) = sales.get(&id) {
            e.class = 3;
            sale_moves(s, &pur, &e.date, &mut e.moves);
        } else {
            e.class = if net > 0 { 0 } else { 2 };
            if net == 0 {
                continue;
            }
            // the purity comes from the document or the tag; else the reference karat
            let bp = weighed
                .get(&id)
                .map(|r| (int_of(r.get("fine_mg")), int_of(r.get("weight_mg"))))
                .filter(|(f, w)| *f > 0 && *w > 0)
                .map(|(f, w)| div_round(f * 10_000, w, Mode::HalfEven))
                .unwrap_or_else(|| {
                    let karat = (kind == "gold.tag")
                        .then(|| karats.get(&source).copied())
                        .flatten();
                    pur.fine(10_000, karat.unwrap_or(pur.ref_karat))
                });
            e.moves.push(Move {
                receive: net > 0,
                open: true,
                bp,
                fine: net.abs(),
                unit: String::new(),
                amount: 0,
                base: 0,
                cost_unit: String::new(),
                cost_minor: 0,
                date: e.date.clone(),
            });
        }
    }
    out.sort_by(|a, b| (&a.date, a.class, &a.number).cmp(&(&b.date, b.class, &b.number)));
    Ok(out)
}

/// The gold rate of the day: money per gram of the reference karat on the last day with a rate.
struct DayRates {
    pur: Purity,
    rates: Vec<(String, i128)>,
}

impl DayRates {
    async fn load(ctx: &Ctx) -> Result<Self> {
        let rates = crate::rates::history(ctx)
            .await?
            .iter()
            .filter_map(|h| {
                let rate = [
                    st::minor_of(h, "buy_21_minor"),
                    st::minor_of(h, "sell_21_minor"),
                ]
                .into_iter()
                .find(|r| *r > 0)?;
                Some((st::str_of(h, "date")?.to_string(), rate))
            })
            .collect();
        Ok(Self {
            pur: purity(ctx).await?,
            rates,
        })
    }

    /// The value of `fine` milligrams on `date`; None before the first rate.
    fn value(&self, date: &str, fine: i128) -> Option<i128> {
        let (_, rate) = self.rates.iter().rfind(|(d, _)| d.as_str() <= date)?;
        // in micrograms, so the karat conversion does not round away money
        let ref_ug = self.pur.as_ref_karat(fine * 1000);
        Some(div_round(ref_ug * *rate, 1_000_000, Mode::HalfUp)).filter(|v| *v > 0)
    }
}

/// A metal balance and the money value riding on it (debit positive).
#[derive(Default)]
struct Account {
    f: i128,
    v: i128,
}

impl Account {
    /// Move `d` fine milligrams. What brings the balance towards zero leaves at the value it was
    /// booked at; the rest comes in at `value(fine)`.
    fn shift(&mut self, d: i128, value: impl Fn(i128) -> i128) {
        let mut left = d;
        if self.f != 0 && (self.f > 0) != (d > 0) {
            let take = d.abs().min(self.f.abs());
            let v = if take == self.f.abs() {
                self.v
            } else {
                div_round(self.v * take, self.f.abs(), Mode::HalfEven)
            };
            self.v -= v;
            self.f += take * d.signum();
            left -= take * d.signum();
        }
        if left != 0 {
            self.f += left;
            self.v += value(left.abs()) * left.signum();
        }
    }
}

/// The result of a replay.
#[derive(Default)]
struct Book {
    stock: BTreeMap<i128, Pos>,
    parties: BTreeMap<Uuid, Account>,
    capital: i128,
    /// Receipts with no price and no rate of their day.
    unpriced: i64,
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
    let book = replay(
        ctx,
        (&base, &cost),
        (cost_scale, base_scale),
        band,
        in_str(input, "as_of"),
    )
    .await?;
    finish(book.stock, book.unpriced, &cost, &base, cost_scale)
}

/// Replay every posted entry that moves gold, dated up to `as_of` (all when `None`).
async fn replay(
    ctx: &Ctx,
    (base, cost): (&str, &str),
    (cost_scale, base_scale): (u32, u32),
    band: i128,
    as_of: Option<&str>,
) -> Result<Book> {
    let day = DayRates::load(ctx).await?;
    let mut book = Book::default();
    for e in entries(ctx, as_of).await? {
        // fine weight and base value of what moved on account in this entry
        let (mut came, mut went) = ((0_i128, 0_i128), (0_i128, 0_i128));
        for m in &e.moves {
            let bp = anchor_of(&mut book.stock, m.bp, band);
            if !m.receive {
                let mut left = m.fine;
                let mut b = 0;
                if let Some(p) = book.stock.get_mut(&bp) {
                    let r = relieve(p, left);
                    left -= r.0;
                    b += r.1;
                }
                for (a, p) in book.stock.iter_mut() {
                    if left <= 0 {
                        break;
                    }
                    if *a != bp {
                        let r = relieve(p, left);
                        left -= r.0;
                        b += r.1;
                    }
                }
                if m.open {
                    went = (went.0 + m.fine, went.1 + b);
                }
                continue;
            }
            let pos = book.stock.get_mut(&bp).expect("anchor exists");
            let priced = if m.base > 0 {
                m.base
            } else if m.unit.is_empty() || m.unit == base {
                m.amount
            } else {
                0
            };
            let base_v = if priced == 0 && m.open {
                day.value(&m.date, m.fine).unwrap_or(0)
            } else {
                priced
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
            let (b, u) = match cost_v {
                Some(u) => (base_v, u),
                None => {
                    // not priced: valued at the running average, so the average stays put
                    book.unpriced += 1;
                    if pos.f > 0 {
                        (
                            div_round(pos.b * m.fine, pos.f, Mode::HalfEven),
                            div_round(pos.u * m.fine, pos.f, Mode::HalfEven),
                        )
                    } else {
                        (0, 0)
                    }
                }
            };
            pos.f += m.fine;
            pos.b += b;
            pos.u += u;
            if m.open {
                came = (came.0 + m.fine, came.1 + b);
            }
        }
        // the other side takes the value the stock moved at; with no stock move, the day's rate
        let (hand_f, hand_b) = book
            .stock
            .values()
            .fold((0, 0), |(f, b), p| (f + p.f, b + p.b));
        let at = |(f, b): (i128, i128), x: i128| {
            if f > 0 {
                div_round(b * x, f, Mode::HalfEven)
            } else if let Some(v) = day.value(&e.date, x) {
                v
            } else if hand_f > 0 {
                div_round(hand_b * x, hand_f, Mode::HalfEven)
            } else {
                0
            }
        };
        let mut change = came.1 - went.1;
        for (p, d) in &e.parties {
            let side = if *d > 0 { went } else { came };
            let acc = book.parties.entry(*p).or_default();
            let before = acc.v;
            acc.shift(*d, |x| at(side, x));
            change += acc.v - before;
        }
        // opening metal is capital: all of what the entry brought, so it never shows a result
        if e.opening != 0 {
            book.capital += change;
        }
    }
    Ok(book)
}

/// The provider the gold area registers with the ledger reports.
pub fn provider<'a>(
    ctx: &'a Ctx,
    as_of: Option<&'a str>,
) -> sarbast_posting::inventory::Valuation<'a> {
    Box::pin(holding(ctx, as_of))
}

/// The gold positions in base money after every entry dated up to `as_of`: the gold on hand (D16,
/// the same moving average as the position cost report), owed by and to parties, and opening capital.
pub async fn holding(ctx: &Ctx, as_of: Option<&str>) -> Result<Holding> {
    let base = base_code(ctx).await?;
    let Some(id) = unit_id(ctx, &base).await? else {
        return Ok(Holding::default());
    };
    let scale = sarbast_money::rates::scale_of(ctx, id).await?;
    let book = replay(ctx, (&base, &base), (scale, scale), BAND_BP, as_of).await?;
    let due = |sign: i128| -> i128 { book.parties.values().map(|a| (a.v * sign).max(0)).sum() };
    Ok(Holding {
        stock: book.stock.values().filter(|p| p.f > 0).map(|p| p.b).sum(),
        due_from: due(1),
        due_to: due(-1),
        capital: book.capital,
    })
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
