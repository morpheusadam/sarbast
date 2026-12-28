//! The one gold voucher: any mix of weight and money lines with one party, posted as a single
//! journal entry. Metal in/out, money in/out, buy, sell, transfer to a third party, our claim / our
//! debt, weight gain or loss, money turned into weight and plain description lines; voiding reverses the entry.

use rust_decimal::Decimal;
use sarbast_posting::posting::reverse;
use sarbast_posting::tax::line_tax_checked;
use sarbast_posting::{AccountRef, EntryDraft, LineDraft, modules, post, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::rate_unless_exempt;
use crate::common::{
    APP, Books, Metal, Purity, VOUCHER, base_code, discard, ensure_books, field_err,
    fine_per_mille, grams, in_date, in_int, in_minor, in_str, in_uuid, key_balance, metal_value,
    mg_of, money, next_number, party, party_names, purity, replay, today,
};

/// What a voucher changes: the entry lines and the party's own balances (positive = they owe).
#[derive(Default)]
struct Effect {
    lines: Vec<LineDraft>,
    /// fine mg per metal, indexed by [`Metal`]
    metal: [i128; 3],
    money: i128,
    /// the part of `money` that sits in another currency's balance, not the base one
    foreign: i128,
    /// VAT rate on the wage we bill
    rate: Decimal,
    /// the voucher date, for the rate of a foreign-currency money line
    date: String,
    /// the header rate of the first foreign-currency money line (listed with the document)
    doc_rate: Option<sarbast_posting::DocRate>,
    /// cheques to file once the voucher is posted: (row index, input of the money cheque flow)
    cheques: Vec<(usize, Value)>,
    /// cheques to move along their life once the voucher is posted: (cheque id, new status)
    cheque_moves: Vec<(Uuid, &'static str)>,
}

fn dr(account: &str, base: &str, amount: i128) -> LineDraft {
    LineDraft::dr(AccountRef::key(account), base, amount)
}

fn cr(account: &str, base: &str, amount: i128) -> LineDraft {
    LineDraft::cr(AccountRef::key(account), base, amount)
}

fn metal_dr(account: &str, metal: Metal, fine: i128) -> LineDraft {
    dr(account, metal.unit(), fine).with_base(0)
}

fn metal_cr(account: &str, metal: Metal, fine: i128) -> LineDraft {
    cr(account, metal.unit(), fine).with_base(0)
}

/// The ledger account of a cash box or bank in the base unit.
pub(crate) async fn cash_account(
    ctx: &Ctx,
    id: Option<Uuid>,
    books: &Books,
    path: &str,
) -> Result<Uuid> {
    let (account, unit) = cash_box(ctx, id, path).await?;
    if unit.is_some_and(|u| u != books.base_id) {
        return Err(field_err(
            path,
            "gold.voucher.account_currency",
            "only accounts in the base currency",
        ));
    }
    Ok(account)
}

/// The ledger account and unit of a cash box or bank in any currency.
pub(crate) async fn cash_box(
    ctx: &Ctx,
    id: Option<Uuid>,
    path: &str,
) -> Result<(Uuid, Option<Uuid>)> {
    let required = || {
        field_err(
            path,
            "gold.voucher.account_required",
            "choose a cash account",
        )
    };
    let id = id.ok_or_else(required)?;
    let rec = st::get(ctx, "money", "cash_account", id)
        .await
        .map_err(|_| required())?;
    let account = st::uuid_of(&rec, "account").ok_or_else(required)?;
    Ok((account, st::uuid_of(&rec, "unit")))
}

/// The party's cheque a `cheque_return` line names (by `cheque_id`, else by `cheque_number`) and
/// the status it moves to: a cheque still in hand goes back (`returned`), one already out in the
/// bank's or someone else's hands is `bounced`, a bounced one is handed back. `(id, status, number)`.
async fn cheque_to_return(
    ctx: &Ctx,
    v: &Value,
    pid: Uuid,
    path: &str,
) -> Result<(Uuid, &'static str, String)> {
    let missing = || {
        field_err(
            path,
            "gold.voucher.cheque_not_found",
            "this party has no such cheque",
        )
    };
    let found = match (in_uuid(v, "cheque_id"), in_str(v, "cheque_number")) {
        (Some(id), _) => st::get(ctx, "money", "cheque", id).await.ok(),
        (None, Some(n)) => {
            st::find_one(
                ctx,
                "money",
                "cheque",
                json!({ "number": n.trim(), "party": pid.to_string() }),
            )
            .await?
        }
        _ => None,
    };
    let rec = found
        .filter(|r| st::uuid_of(r, "party") == Some(pid))
        .ok_or_else(missing)?;
    let to = match st::str_of(&rec, "status").unwrap_or("") {
        "on_hand" | "bounced" => "returned",
        "deposited" | "endorsed" | "issued" => "bounced",
        _ => {
            return Err(field_err(
                path,
                "gold.voucher.cheque_final",
                "this cheque is already settled or returned",
            ));
        }
    };
    Ok((
        st::id_of(&rec)?,
        to,
        st::str_of(&rec, "number").unwrap_or("").to_string(),
    ))
}

/// Read one input line into `fx`; returns the row stored on the voucher.
/// The linked triple of a priced line (F18): the typed amount is authoritative and the rate
/// shown is derived from it; with no amount the rate gives the amount.
fn triple(v: &Value, at: &dyn Fn(&str) -> String, weight_mg: i128) -> Result<(i128, i128)> {
    let amount_given = match v.get("amount_minor").filter(|a| !a.is_null()) {
        None => None,
        Some(_) => Some(
            in_minor(v, "amount_minor")
                .filter(|a| *a > 0)
                .ok_or_else(|| {
                    field_err(
                        &at("amount_minor"),
                        "validation",
                        "the amount must be above zero",
                    )
                })?,
        ),
    };
    let rate_given = in_minor(v, "rate_minor").filter(|r| *r > 0);
    match (amount_given, rate_given) {
        (Some(a), _) => {
            let g = weight_mg.max(1);
            Ok((
                sarbast_posting::div_round(a * 1000, g, sarbast_posting::Mode::HalfUp),
                a,
            ))
        }
        (None, Some(r)) => Ok((r, metal_value(weight_mg, r))),
        (None, None) => Err(field_err(
            &at("rate_minor"),
            "validation",
            "the rate must be above zero",
        )),
    }
}

async fn line(
    ctx: &Ctx,
    v: &Value,
    i: usize,
    pid: Uuid,
    books: &Books,
    pur: &Purity,
    fx: &mut Effect,
) -> Result<Value> {
    let at = |k: &str| format!("lines.{i}.{k}");
    let base = books.base.as_str();
    let kind = in_str(v, "kind").unwrap_or("");
    let note = in_str(v, "note");
    let third = match in_uuid(v, "third_party_id") {
        Some(id) if matches!(kind, "gold_in" | "gold_out" | "money_in" | "money_out") => {
            if id == pid {
                return Err(field_err(
                    &at("third_party_id"),
                    "gold.voucher.third_same",
                    "the other party must be someone else",
                ));
            }
            let path = at("third_party_id");
            party(ctx, Some(id), &path, "gold.voucher.party_required").await?;
            Some(id)
        }
        _ => None,
    };
    match kind {
        "gold_in" | "gold_out" | "buy" | "sell" | "claim" | "debt" | "weight_gain"
        | "weight_loss" | "to_weight" => {
            let gross = mg_of(v.get("weight")).filter(|w| *w > 0).ok_or_else(|| {
                field_err(
                    &at("weight"),
                    "gold.voucher.weight_positive",
                    "the weight must be above zero",
                )
            })?;
            // plastic, thread or stones weighed together with the metal
            let tare = match v.get("tare").filter(|t| !t.is_null()) {
                Some(t) => mg_of(Some(t))
                    .filter(|t| (0..gross).contains(t))
                    .ok_or_else(|| {
                        field_err(
                            &at("tare"),
                            "gold.voucher.tare",
                            "the tare must be less than the weight",
                        )
                    })?,
                None => 0,
            };
            let weight = gross - tare;
            let metal = Metal::read(v, &at("metal"))?;
            let mut karat = None;
            let mut fineness = None;
            // an assayed fineness (per mille) replaces the karat of gold
            let assayed = v.get("fineness").is_some_and(|f| !f.is_null());
            let fine = if metal == Metal::Gold && !assayed {
                let k = in_int(v, "karat")
                    .filter(|k| (1..=24).contains(k))
                    .ok_or_else(|| field_err(&at("karat"), "validation", "karat is 1 to 24"))?;
                karat = Some(k);
                pur.fine(weight, k)
            } else {
                if metal != Metal::Gold {
                    metal.ensure_unit(ctx).await?;
                }
                let (f, fine) = fine_per_mille(v, &at("fineness"), weight)?;
                fineness = Some(f);
                fine
            };
            if fine <= 0 {
                return Err(field_err(
                    &at("weight"),
                    "gold.voucher.weight_positive",
                    "the weight is too small",
                ));
            }
            let mut row = json!({
                "kind": kind,
                "metal": metal.name(),
                "karat": karat,
                "fineness": fineness,
                "weight_mg": st::minor_json(weight),
                "fine_mg": st::minor_json(fine),
                "third": third,
                "note": note,
            });
            if tare > 0 {
                row["tare_mg"] = st::minor_json(tare);
            }
            let from_scale = v.get("from_scale").and_then(Value::as_bool) == Some(true);
            if from_scale {
                row["from_scale"] = json!(true);
            }
            if !matches!(kind, "claim" | "debt" | "weight_gain" | "weight_loss") {
                sarbast_posting::limits::check_scale(ctx, from_scale).await?;
            }
            if let Some(r) = in_str(v, "assay_ref")
                .map(str::trim)
                .filter(|r| !r.is_empty())
            {
                if r.chars().count() > 40 {
                    return Err(field_err(
                        &at("assay_ref"),
                        "validation",
                        "at most 40 characters",
                    ));
                }
                row["assay_ref"] = json!(r);
            }
            // the made-goods item this line is about (SB-61); the code must exist in the item master
            if let Some(code) = in_str(v, "item_code")
                .map(str::trim)
                .filter(|c| !c.is_empty())
            {
                if crate::item::by_code(ctx, code).await?.is_none() {
                    return Err(field_err(
                        &at("item_code"),
                        "gold.item.unknown",
                        "no item has this code",
                    ));
                }
                row["item_code"] = json!(code);
            }
            // balance lines move no stock and no cash: only what the party owes
            if matches!(kind, "claim" | "debt" | "weight_gain" | "weight_loss") {
                let against = if matches!(kind, "claim" | "debt") {
                    "gold_opening"
                } else {
                    "gold_weight_diff"
                };
                let party_owes_more = matches!(kind, "claim" | "weight_gain");
                if party_owes_more {
                    fx.lines.extend([
                        metal_dr("gold_party", metal, fine).party(pid),
                        metal_cr(against, metal, fine),
                    ]);
                    fx.metal[metal as usize] += fine;
                } else {
                    fx.lines.extend([
                        metal_dr(against, metal, fine),
                        metal_cr("gold_party", metal, fine).party(pid),
                    ]);
                    fx.metal[metal as usize] -= fine;
                }
                return Ok(row);
            }
            // the party's money balance becomes a weight balance at the given rate
            if kind == "to_weight" {
                let (rate, amount) = triple(v, &at, weight)?;
                // lines above in this voucher count too, but not what they left in another currency
                let balance = key_balance(ctx, "ar", base, Some(pid)).await?
                    + key_balance(ctx, "ap", base, Some(pid)).await?
                    + fx.money
                    - fx.foreign;
                if amount <= 0 || amount > balance.abs() {
                    return Err(field_err(
                        &at("weight"),
                        "gold.voucher.above_money",
                        "the value is above the party's money balance",
                    ));
                }
                if balance > 0 {
                    fx.lines.extend([
                        metal_dr("gold_party", metal, fine).party(pid),
                        metal_cr("gold_cost_of_sales", metal, fine),
                        dr("gold_sales", base, amount),
                        cr("ar", base, amount).party(pid),
                    ]);
                    fx.money -= amount;
                    fx.metal[metal as usize] += fine;
                } else {
                    fx.lines.extend([
                        metal_dr("gold_cost_of_sales", metal, fine),
                        metal_cr("gold_party", metal, fine).party(pid),
                        dr("ap", base, amount).party(pid),
                        cr("gold_purchases", base, amount),
                    ]);
                    fx.money += amount;
                    fx.metal[metal as usize] -= fine;
                }
                row["rate_minor"] = st::minor_json(rate);
                row["amount_minor"] = st::minor_json(amount);
                return Ok(row);
            }
            if matches!(kind, "buy" | "sell") {
                // weight given as a discount moves with the metal but is not charged
                let off = match v.get("discount_weight").filter(|d| !d.is_null()) {
                    Some(d) => mg_of(Some(d))
                        .filter(|d| (0..weight).contains(d))
                        .ok_or_else(|| {
                            field_err(
                                &at("discount_weight"),
                                "gold.voucher.discount_weight",
                                "the discount must be less than the weight",
                            )
                        })?,
                    None => 0,
                };
                if off > 0 {
                    row["discount_mg"] = st::minor_json(off);
                }
                // a price told in another currency (`unit` / `unit_id`, amount in that unit): the
                // party owes or is owed in that unit, the base value rides on the line (FAM-1)
                let priced_in = match (in_uuid(v, "unit_id"), in_str(v, "unit")) {
                    (Some(u), _) => Some(u),
                    (None, Some(code)) => crate::common::unit_id(ctx, code).await?,
                    _ => None,
                }
                .filter(|u| *u != books.base_id);
                if let Some(u) = priced_in {
                    let typed =
                        in_minor(v, "amount_minor")
                            .filter(|a| *a > 0)
                            .ok_or_else(|| {
                                field_err(
                                    &at("amount_minor"),
                                    "validation",
                                    "the price in this currency must be above zero",
                                )
                            })?;
                    let rec = st::get(ctx, "ledger", "unit", u).await?;
                    let code = st::str_of(&rec, "code").unwrap_or("").to_string();
                    let q = json!({ "date": fx.date, "base_minor": v.get("base_minor"),
                        "rate": v.get("rate"), "rate_source": v.get("rate_source"),
                        "accept_stale": v.get("accept_stale") });
                    let fz = sarbast_money::rates::resolve(
                        ctx,
                        &q,
                        u,
                        &code,
                        Some(books.base_id),
                        typed,
                    )
                    .await?;
                    if fx.doc_rate.is_none() {
                        fx.doc_rate = fz.doc_rate(&code);
                    }
                    let value = fz.base_minor;
                    if value <= 0 {
                        return Err(field_err(
                            &at("amount_minor"),
                            "validation",
                            "the amount is zero",
                        ));
                    }
                    if kind == "buy" {
                        fx.lines.extend([
                            metal_dr("gold_stock", metal, fine),
                            metal_cr("gold_cost_of_sales", metal, fine),
                            dr("gold_purchases", &code, typed).with_base(value),
                            cr("ap", &code, typed).with_base(value).party(pid),
                        ]);
                        fx.money -= value;
                        fx.foreign -= value;
                    } else {
                        fx.lines.extend([
                            metal_dr("gold_cost_of_sales", metal, fine),
                            metal_cr("gold_stock", metal, fine),
                            dr("ar", &code, typed).with_base(value).party(pid),
                            cr("gold_sales", &code, typed).with_base(value),
                        ]);
                        fx.money += value;
                        fx.foreign += value;
                    }
                    let g = (weight - off).max(1);
                    row["rate_minor"] = st::minor_json(sarbast_posting::div_round(
                        value * 1000,
                        g,
                        sarbast_posting::Mode::HalfUp,
                    ));
                    row["amount_minor"] = st::minor_json(typed);
                    row["unit"] = json!(code);
                    row["base_minor"] = st::minor_json(value);
                    return Ok(row);
                }
                let (rate, amount) = triple(v, &at, weight - off)?;
                if amount <= 0 {
                    return Err(field_err(
                        &at("rate_minor"),
                        "validation",
                        "the amount is zero",
                    ));
                }
                if kind == "buy" {
                    fx.lines.extend([
                        metal_dr("gold_stock", metal, fine),
                        metal_cr("gold_cost_of_sales", metal, fine),
                        dr("gold_purchases", base, amount),
                        cr("ap", base, amount).party(pid),
                    ]);
                    fx.money -= amount;
                } else {
                    fx.lines.extend([
                        metal_dr("gold_cost_of_sales", metal, fine),
                        metal_cr("gold_stock", metal, fine),
                        dr("ar", base, amount).party(pid),
                        cr("gold_sales", base, amount),
                    ]);
                    fx.money += amount;
                }
                row["rate_minor"] = st::minor_json(rate);
                row["amount_minor"] = st::minor_json(amount);
                return Ok(row);
            }
            let wage = in_minor(v, "wage_minor")
                .filter(|w| *w >= 0)
                .ok_or_else(|| field_err(&at("wage_minor"), "validation", "bad amount"))?;
            if kind == "gold_in" {
                // from the party into our stock, or handed to the third party on our behalf
                fx.lines.push(match third {
                    Some(t) => metal_dr("gold_party", metal, fine).party(t),
                    None => metal_dr("gold_stock", metal, fine),
                });
                fx.lines
                    .push(metal_cr("gold_party", metal, fine).party(pid));
                fx.metal[metal as usize] -= fine;
                if wage > 0 {
                    fx.lines.push(dr("gold_making_cost", base, wage));
                    fx.lines.push(cr("ap", base, wage).party(pid));
                    fx.money -= wage;
                }
            } else {
                fx.lines
                    .push(metal_dr("gold_party", metal, fine).party(pid));
                fx.lines.push(match third {
                    Some(t) => metal_cr("gold_party", metal, fine).party(t),
                    None => metal_cr("gold_stock", metal, fine),
                });
                fx.metal[metal as usize] += fine;
                if wage > 0 {
                    fx.lines.push(dr("ar", base, wage).party(pid));
                    fx.lines.push(cr("gold_wage", base, wage));
                    fx.money += wage;
                    let tax = line_tax_checked(wage, fx.rate)?;
                    if tax > 0 {
                        fx.lines.push(dr("ar", base, tax).party(pid));
                        fx.lines.push(cr("tax_payable", base, tax));
                        fx.money += tax;
                        row["tax_minor"] = st::minor_json(tax);
                    }
                }
            }
            row["wage_minor"] = st::minor_json(wage);
            Ok(row)
        }
        "money_in" | "money_out" => {
            let amount = in_minor(v, "amount_minor")
                .filter(|a| *a > 0)
                .ok_or_else(|| {
                    field_err(
                        &at("amount_minor"),
                        "validation",
                        "the amount must be above zero",
                    )
                })?;
            // with a third party no cash box moves: their balance takes the opposite side
            let account = in_uuid(v, "account_id");
            let cash = match third {
                Some(_) => None,
                None => Some(cash_box(ctx, account, &at("account_id")).await?),
            };
            // a box in another currency: its own amount, valued in base at the rate of the
            // voucher date, crossing through the exchange clearing account
            // a hawale to a third party can be told in a foreign unit (`unit_id`): both parties'
            // balances then move in that unit, valued in base at the voucher date's rate
            // the unit is told by id (`unit_id`) or by code (`unit`, what the screens hold)
            let asked_unit = match (in_uuid(v, "unit_id"), in_str(v, "unit")) {
                (Some(u), _) => Some(u),
                (None, Some(code)) if third.is_some() => crate::common::unit_id(ctx, code).await?,
                _ => None,
            };
            let third_unit = match (third, asked_unit) {
                (Some(_), Some(u)) if u != books.base_id => Some(u),
                _ => None,
            };
            let foreign = match cash {
                Some((_, Some(u))) if u != books.base_id => Some(u),
                Some(_) => None,
                None => third_unit,
            };
            let (unit, value) = match foreign {
                None => (base.to_string(), amount),
                Some(u) => {
                    let rec = st::get(ctx, "ledger", "unit", u).await?;
                    let code = st::str_of(&rec, "code").unwrap_or("").to_string();
                    let q = json!({ "date": fx.date, "base_minor": v.get("base_minor"),
                        "rate": v.get("rate"), "rate_source": v.get("rate_source"),
                        "accept_stale": v.get("accept_stale") });
                    let fz = sarbast_money::rates::resolve(
                        ctx,
                        &q,
                        u,
                        &code,
                        Some(books.base_id),
                        amount,
                    )
                    .await?;
                    if fx.doc_rate.is_none() {
                        fx.doc_rate = fz.doc_rate(&code);
                    }
                    (code, fz.base_minor)
                }
            };
            // The party leg is in the unit the money moves in (FAM-1, invariant 3): a dollar box
            // settles the party's dollar balance, one entry per unit, the base value riding on the
            // legs. No clearing detour is needed when the box and the party share the unit; paying
            // a debt in another unit is the explicit conversion line of chunk 2.6.
            // paying a debt in another unit: the party leg moves in the settled unit through the
            // exchange clearing account, at the document rate (D7)
            let settle = sarbast_money::exchange::settle_target(
                ctx,
                v,
                &fx.date,
                &unit,
                value,
                Some(books.base_id),
            )
            .await?;
            fn cross_of<'a>(
                receipt: bool,
                t: &'a (Uuid, String, i128),
                pid: Uuid,
                unit: &'a str,
                amount: i128,
                value: i128,
                base: &'a str,
            ) -> sarbast_money::exchange::Cross<'a> {
                let (su, sc, s) = t;
                sarbast_money::exchange::Cross {
                    receipt,
                    party: pid,
                    counter: if receipt { "ar" } else { "ap" },
                    box_code: unit,
                    amount,
                    value,
                    s_unit: *su,
                    s_code: sc,
                    s: *s,
                    base_code: base,
                    value_date: None,
                }
            }
            // what stays out of the base balance: the whole value, less what is settled in base
            let in_foreign = value
                - match &settle {
                    Some((u, _, s)) if *u == books.base_id => *s,
                    None if foreign.is_none() => value,
                    _ => 0,
                };
            if kind == "money_in" {
                match (cash, third) {
                    (Some((a, _)), _) => fx
                        .lines
                        .push(LineDraft::dr(AccountRef::Id(a), &unit, amount).with_base(value)),
                    (None, Some(t)) => fx
                        .lines
                        .push(dr("ar", &unit, amount).with_base(value).party(t)),
                    (None, None) => {
                        unreachable!("a line has a cash account or a third party")
                    }
                }
                match &settle {
                    Some(t) => fx.lines.extend(
                        sarbast_money::exchange::settle_across(
                            ctx,
                            cross_of(true, t, pid, &unit, amount, value, base),
                        )
                        .await?,
                    ),
                    None => fx
                        .lines
                        .push(cr("ar", &unit, amount).with_base(value).party(pid)),
                }
                fx.money -= value;
                fx.foreign -= in_foreign;
            } else {
                if settle.is_none() {
                    fx.lines
                        .push(dr("ap", &unit, amount).with_base(value).party(pid));
                }
                match (cash, third) {
                    // a foreign box gives the money up at its average cost; the difference to
                    // the document value is the realised exchange gain or loss (FAM-4)
                    (Some((a, _)), _) => match foreign {
                        Some(u) => fx.lines.extend(
                            sarbast_money::exchange::relieve(
                                ctx,
                                a,
                                u,
                                &unit,
                                amount,
                                value,
                                Some(books.base_id),
                                base,
                            )
                            .await?,
                        ),
                        None => fx
                            .lines
                            .push(LineDraft::cr(AccountRef::Id(a), &unit, amount).with_base(value)),
                    },
                    (None, Some(t)) => fx
                        .lines
                        .push(cr("ap", &unit, amount).with_base(value).party(t)),
                    (None, None) => {
                        unreachable!("a line has a cash account or a third party")
                    }
                }
                if let Some(t) = &settle {
                    fx.lines.extend(
                        sarbast_money::exchange::settle_across(
                            ctx,
                            cross_of(false, t, pid, &unit, amount, value, base),
                        )
                        .await?,
                    );
                }
                fx.money += value;
                fx.foreign += in_foreign;
            }
            let mut row = json!({
                "kind": kind,
                "amount_minor": st::minor_json(amount),
                "account": if third.is_none() { account } else { None },
                "third": third,
                "note": note,
            });
            if foreign.is_some() {
                row["unit"] = json!(unit);
                row["base_minor"] = st::minor_json(value);
            }
            if let Some((_, c, s)) = &settle {
                row["settle_unit"] = json!(c);
                row["settle_minor"] = st::minor_json(*s);
            }
            Ok(row)
        }
        // A cheque taken from the party (`cheque_in`) or written to them (`cheque_out`) is filed
        // through the one money cheque flow once the voucher is posted (D19): the register,
        // the holding account and the later bounce all come from there. No line of its own here.
        "cheque_in" | "cheque_out" => {
            let amount = in_minor(v, "amount_minor")
                .filter(|a| *a > 0)
                .ok_or_else(|| {
                    field_err(
                        &at("amount_minor"),
                        "validation",
                        "the amount must be above zero",
                    )
                })?;
            let number = in_str(v, "cheque_number")
                .map(str::trim)
                .filter(|n| !n.is_empty())
                .ok_or_else(|| {
                    field_err(
                        &at("cheque_number"),
                        "gold.voucher.cheque_number",
                        "write the cheque number",
                    )
                })?;
            let account = in_uuid(v, "account_id");
            if account.is_some() {
                cash_account(ctx, account, books, &at("account_id")).await?;
            }
            let incoming = kind == "cheque_in";
            let mut pay = json!({
                "kind": if incoming { "receipt" } else { "payment" },
                "party_id": pid,
                "amount_minor": st::minor_json(amount),
                "date": fx.date,
                "method": "cheque",
                "memo": note,
                "cheque_number": number,
                "cheque_bank": in_str(v, "cheque_bank"),
                "cheque_due_date": in_str(v, "cheque_due_date"),
                "cheque_date": in_str(v, "cheque_date"),
            });
            if let Some(a) = account {
                pay["account_id"] = json!(a);
            }
            fx.cheques.push((i, pay));
            if incoming {
                fx.money -= amount;
            } else {
                fx.money += amount;
            }
            Ok(json!({
                "kind": kind,
                "amount_minor": st::minor_json(amount),
                "cheque_number": number,
                "cheque_bank": in_str(v, "cheque_bank"),
                "cheque_due_date": in_str(v, "cheque_due_date"),
                "account": account,
                "note": note,
            }))
        }
        // An existing cheque handed back (`returned`, from our hands) or found bad (`bounced`):
        // the money it recorded is taken back by the cheque flow when the voucher is posted.
        "cheque_return" => {
            let found = cheque_to_return(ctx, v, pid, &at("cheque_number")).await?;
            fx.cheque_moves.push((found.0, found.1));
            Ok(json!({
                "kind": kind,
                "cheque_id": found.0,
                "cheque_number": found.2,
                "to_status": found.1,
                "note": note,
            }))
        }
        // a carried-forward money balance: our claim on the party, or our debt to them
        "claim_money" | "debt_money" => {
            let amount = in_minor(v, "amount_minor")
                .filter(|a| *a > 0)
                .ok_or_else(|| {
                    field_err(
                        &at("amount_minor"),
                        "validation",
                        "the amount must be above zero",
                    )
                })?;
            if kind == "claim_money" {
                fx.lines.extend([
                    dr("ar", base, amount).party(pid),
                    cr("opening_balance", base, amount),
                ]);
                fx.money += amount;
            } else {
                fx.lines.extend([
                    dr("opening_balance", base, amount),
                    cr("ap", base, amount).party(pid),
                ]);
                fx.money -= amount;
            }
            Ok(json!({ "kind": kind, "amount_minor": st::minor_json(amount), "note": note }))
        }
        "note" => match note.map(str::trim).filter(|n| !n.is_empty()) {
            Some(n) => Ok(json!({ "kind": "note", "note": n })),
            None => Err(field_err(
                &at("note"),
                "gold.voucher.note_required",
                "write the description",
            )),
        },
        _ => Err(field_err(&at("kind"), "validation", "unknown line kind")),
    }
}

/// `gold.voucher.save`: post one voucher; `{id, number, voucher}` where `voucher` is the saved
/// document in the `gold.voucher.list` row shape (RD-6).
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    save_with(ctx, input, Mode::Post).await
}

/// How `save_with` treats the voucher: post it now, keep it as a draft, or post a kept draft.
enum Mode {
    Post,
    Keep,
    Resume(sotun_store::Record),
}

/// `gold.voucher.save_draft`: checks the lines like `save` but posts nothing; the input is kept on
/// the voucher (state `draft`) so it can be posted or dropped later. `{id}`.
pub async fn save_draft(ctx: &Ctx, input: &Value) -> Result<Value> {
    save_with(ctx, input, Mode::Keep).await
}

/// The voucher lines that touch a cheque: they post through the money cheque flow, so the whole
/// save is one unit and a refused cheque leaves nothing behind.
fn has_cheque(input: &Value) -> bool {
    input
        .get("lines")
        .and_then(Value::as_array)
        .is_some_and(|l| {
            l.iter().any(|x| {
                matches!(
                    in_str(x, "kind"),
                    Some("cheque_in" | "cheque_out" | "cheque_return")
                )
            })
        })
}

async fn save_with(ctx: &Ctx, input: &Value, mode: Mode) -> Result<Value> {
    if has_cheque(input) && !matches!(mode, Mode::Keep) {
        sotun_engine::unit(ctx, Box::pin(save_in(ctx, input, mode))).await
    } else {
        save_in(ctx, input, mode).await
    }
}

async fn save_in(ctx: &Ctx, input: &Value, mode: Mode) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let keep = matches!(mode, Mode::Keep);
    if keep {
        // a draft has no number and no entry, so there is nothing to replay
    } else if let Some(r) = replay(ctx, "voucher").await? {
        let id = st::id_of(&r)?;
        return Ok(json!({
            "ok": true,
            "id": id,
            "number": st::str_of(&r, "number").unwrap_or(""),
            "voucher": saved_doc(ctx, id).await?,
        }));
    }
    let pid = st::id_of(
        &party(
            ctx,
            in_uuid(input, "party_id"),
            "party_id",
            "gold.voucher.party_required",
        )
        .await?,
    )?;
    let items = input
        .get("lines")
        .and_then(Value::as_array)
        .filter(|l| !l.is_empty() && l.len() <= 50)
        .ok_or_else(|| field_err("lines", "gold.voucher.no_lines", "1 to 50 lines"))?;
    let date = in_date(ctx, input, "date").await?;
    let books = ensure_books(ctx).await?;
    let pur = purity(ctx).await?;
    let mut fx = Effect {
        rate: rate_unless_exempt(ctx, input).await?,
        date: date.to_string(),
        ..Effect::default()
    };
    let mut rows: Vec<Value> = Vec::with_capacity(items.len());
    for (i, v) in items.iter().enumerate() {
        let mut row = line(ctx, v, i, pid, &books, &pur, &mut fx).await?;
        tag_row(&mut row, v);
        rows.push(row);
    }

    if !keep {
        crate::credit::check(ctx, input, pid, fx.metal[0], fx.money).await?;
        crate::common::check_stock_out(ctx, "lines", &fx.lines).await?;
    }

    let mut rec = json!({
        "date": date,
        "party": pid.to_string(),
        "metal_mg": st::minor_json(fx.metal[Metal::Gold as usize]),
        "silver_mg": st::minor_json(fx.metal[Metal::Silver as usize]),
        "platinum_mg": st::minor_json(fx.metal[Metal::Platinum as usize]),
        "money_minor": st::minor_json(fx.money),
        "rows": { "lines": rows, "header": clean_header(input) },
        "note": in_str(input, "note"),
        "state": "draft",
    });
    if keep {
        rec["draft_input"] = input.clone();
    } else if let Some(k) = ctx.idempotency_key.as_deref() {
        rec["idem_key"] = json!(k);
    }
    crate::formula::stamp(&mut rec);
    let resumed = matches!(mode, Mode::Resume(_));
    let mut done = if resumed { rec.clone() } else { json!({}) };
    done["state"] = json!("posted");
    let draft = match mode {
        Mode::Resume(r) => r,
        _ => records::create(ctx, &VOUCHER, st::rec(rec))
            .await
            .map_err(sarbast_posting::errors::map_store)?,
    };
    let id = st::id_of(&draft)?;
    if keep {
        return Ok(json!({ "ok": true, "id": id, "draft": true }));
    }
    let posted: Result<String> = async {
        let number = next_number(ctx, "gold_voucher", "journal").await?;
        // a voucher of description lines only has no accounting effect
        if !fx.lines.is_empty() {
            let entry = post(
                ctx,
                EntryDraft {
                    date: date.clone(),
                    memo: format!("Gold voucher {number}"),
                    source_kind: "gold.voucher".into(),
                    source_id: id.to_string(),
                    purpose: "voucher".into(),
                    number: Some(number.clone()),
                    lines: std::mem::take(&mut fx.lines),
                    rate: fx.doc_rate.take(),
                },
            )
            .await?;
            done["journal_entry"] = json!(entry.id.to_string());
        }
        // cheques go through the one money cheque flow; the key is dropped so a second cheque
        // line is not taken for a replay of the first
        if !fx.cheques.is_empty() {
            let mut money_ctx = ctx.clone();
            money_ctx.idempotency_key = None;
            for (i, pay) in std::mem::take(&mut fx.cheques) {
                let out = Box::pin(sarbast_money::payments::save(&money_ctx, &pay)).await?;
                rows[i]["payment_id"] = out.get("id").cloned().unwrap_or(Value::Null);
            }
            done["rows"] = json!({ "lines": rows, "header": clean_header(input) });
        }
        for (cheque, to) in std::mem::take(&mut fx.cheque_moves) {
            Box::pin(sarbast_money::cheques::set_status(
                ctx,
                &json!({ "id": cheque, "status": to, "date": date }),
            ))
            .await?;
        }
        Ok(number)
    }
    .await;
    let number = match posted {
        Ok(n) => n,
        Err(e) => {
            // a kept draft stays for the user to fix; a fresh one is dropped
            if !resumed {
                discard(ctx, "voucher", &draft).await;
            }
            return Err(e);
        }
    };
    done["number"] = json!(number);
    records::update(ctx, &VOUCHER, id, st::version_of(&draft), st::rec(done))
        .await
        .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true, "id": id, "number": number, "voucher": saved_doc(ctx, id).await? }))
}

/// `gold.voucher.post_draft {id}`: posts a kept draft from its saved input; the draft stays if the
/// posting is refused.
pub async fn post_draft(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let rec = draft_of(ctx, input).await?;
    let saved = rec
        .get("draft_input")
        .cloned()
        .ok_or_else(|| field_err("id", "gold.voucher.not_draft", "this is not a kept draft"))?;
    save_with(ctx, &saved, Mode::Resume(rec)).await
}

/// `gold.voucher.discard_draft {id}`: drops a kept draft. It is marked void, never deleted.
pub async fn discard_draft(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let rec = draft_of(ctx, input).await?;
    records::update(
        ctx,
        &VOUCHER,
        st::id_of(&rec)?,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

async fn draft_of(ctx: &Ctx, input: &Value) -> Result<sotun_store::Record> {
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which draft"))?;
    let rec = st::get(ctx, APP, "voucher", id).await?;
    ensure_open(&rec)?;
    if st::str_of(&rec, "state") != Some("draft") || rec.get("draft_input").is_none() {
        return Err(field_err(
            "id",
            "gold.voucher.not_draft",
            "this is not a kept draft",
        ));
    }
    Ok(rec)
}

/// `gold.voucher.drafts`: the kept drafts, newest first, with the party and the kind of each line.
pub async fn drafts(ctx: &Ctx) -> Result<Value> {
    let draft = json!({ "state": "draft" });
    let recs = st::list_all(ctx, APP, "voucher", Some(draft), &["-date", "-number"]).await?;
    let kept: Vec<&sotun_store::Record> = recs
        .iter()
        .filter(|r| st::str_of(r, "state") == Some("draft") && r.get("draft_input").is_some())
        .collect();
    let ids: Vec<Uuid> = kept
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = party_names(ctx, &ids).await?;
    let mut out = Vec::new();
    for r in kept.into_iter().take(100) {
        let kinds: Vec<&str> = r
            .get("rows")
            .and_then(|v| v.get("lines"))
            .and_then(Value::as_array)
            .map(|l| {
                l.iter()
                    .filter_map(|x| x.get("kind").and_then(Value::as_str))
                    .collect()
            })
            .unwrap_or_default();
        out.push(json!({
            "id": st::id_of(r)?,
            "date": st::str_of(r, "date").unwrap_or(""),
            "party_id": st::uuid_of(r, "party"),
            "party": st::uuid_of(r, "party").and_then(|p| names.get(&p)),
            "kinds": kinds,
            "amounts": r
                .get("rows")
                .and_then(|v| v.get("lines"))
                .and_then(Value::as_array)
                .map(|l| {
                    l.iter()
                        .filter(|x| x.get("kind").and_then(Value::as_str).is_some())
                        .map(|x| st::minor_json(draft_effect(x)))
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default(),
            "note": st::str_of(r, "note"),
        }));
    }
    Ok(Value::Array(out))
}

/// A voucher sealed by a closing (data cleanup) stays in the books but takes no more writes.
fn ensure_open(rec: &sotun_store::Record) -> Result<()> {
    if st::bool_of(rec, "archived") {
        return Err(field_err(
            "id",
            "gold.closing.archived_readonly",
            "this voucher was archived by a closing and is read-only",
        ));
    }
    Ok(())
}

/// The money effect of one kept-draft line on the party's balance (positive = they owe more); a
/// line with no money effect is 0.
fn draft_effect(line: &Value) -> i128 {
    let amount = match line.get("amount_minor") {
        Some(Value::String(t)) => t.trim().parse::<i128>().unwrap_or(0),
        Some(Value::Number(n)) => n.as_i64().map_or(0, i128::from),
        _ => 0,
    };
    match line.get("kind").and_then(Value::as_str).unwrap_or("") {
        "sell" | "claim_money" | "money_out" | "cheque_out" => amount,
        "buy" | "debt_money" | "money_in" | "cheque_in" => -amount,
        _ => 0,
    }
}

/// `gold.voucher.describe`: change the description of a posted voucher. The text has no accounting
/// effect, so the entry stays as it is; an empty text clears it.
pub async fn describe(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which voucher"))?;
    let note = in_str(input, "note")
        .map(str::trim)
        .filter(|n| !n.is_empty());
    let rec = st::get(ctx, APP, "voucher", id).await?;
    ensure_open(&rec)?;
    records::update(
        ctx,
        &VOUCHER,
        id,
        st::version_of(&rec),
        st::rec(json!({ "note": note })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

/// `gold.voucher.void`: reverse the voucher's entry (today) and mark it void. A cheque the
/// voucher filed goes back to the party through the cheque flow (returned), as long as it is
/// still where the voucher left it; a voucher that moved a cheque cannot be voided.
pub async fn void(ctx: &Ctx, input: &Value) -> Result<Value> {
    sotun_engine::unit(ctx, Box::pin(void_in(ctx, input))).await
}

async fn void_in(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which voucher"))?;
    let rec = st::get(ctx, APP, "voucher", id).await?;
    ensure_open(&rec)?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    let lines = rec
        .get("rows")
        .and_then(|v| v.get("lines"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for l in &lines {
        match in_str(l, "kind") {
            Some("cheque_return") => {
                return Err(field_err(
                    "id",
                    "gold.voucher.cheque_return_final",
                    "a voucher that handed a cheque back cannot be voided",
                ));
            }
            Some("cheque_in" | "cheque_out") => {
                let Some(pay) = in_uuid(l, "payment_id") else {
                    continue;
                };
                let Some(ch) = st::find_one(
                    ctx,
                    "money",
                    "cheque",
                    json!({ "payment": pay.to_string() }),
                )
                .await?
                else {
                    continue;
                };
                match st::str_of(&ch, "status").unwrap_or("") {
                    // already handed back or bounced: the cheque flow took its money back
                    "returned" | "bounced" => {}
                    // a cheque we wrote has no "returned": cancelling it is the bounce path
                    s @ ("on_hand" | "issued") => {
                        let to = if s == "on_hand" {
                            "returned"
                        } else {
                            "bounced"
                        };
                        Box::pin(sarbast_money::cheques::set_status(
                            ctx,
                            &json!({ "id": st::id_of(&ch)?, "status": to }),
                        ))
                        .await?;
                    }
                    _ => {
                        return Err(field_err(
                            "id",
                            "gold.voucher.cheque_moved",
                            "a cheque of this voucher has moved on; settle it as a cheque first",
                        ));
                    }
                }
            }
            _ => {}
        }
    }
    if let Some(entry) = st::uuid_of(&rec, "journal_entry") {
        let memo =
            sarbast_posting::strict::void_memo("gold voucher", st::str_of(&rec, "number"), input);
        reverse(ctx, entry, &today(ctx).await?, Some(&memo)).await?;
    }
    records::update(
        ctx,
        &VOUCHER,
        id,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

fn row_minor(v: &Value, k: &str) -> i128 {
    match v.get(k) {
        Some(Value::String(s)) => s.parse::<i128>().unwrap_or(0),
        Some(Value::Number(n)) => n.as_i64().map(i128::from).unwrap_or(0),
        _ => 0,
    }
}

/// What a voucher moved, read from its stored lines (F40): the metal weight taken in and given out
/// by weighed lines (milligrams, as typed, not karat-converted) and the money of foreign-currency
/// lines per unit code (positive = they owe more, in that unit).
fn traded_of(r: &sotun_store::Record) -> (i128, i128, Vec<(String, i128)>) {
    let (mut w_in, mut w_out) = (0i128, 0i128);
    let mut units: Vec<(String, i128)> = Vec::new();
    let lines = r
        .get("rows")
        .and_then(|v| v.get("lines"))
        .and_then(Value::as_array);
    for l in lines.into_iter().flatten() {
        let kind = l.get("kind").and_then(Value::as_str).unwrap_or("");
        let weight = row_minor(l, "weight_mg");
        match kind {
            "buy" | "gold_in" => w_in += weight,
            "sell" | "gold_out" => w_out += weight,
            _ => {}
        }
        let (Some(unit), amount) = (
            l.get("unit").and_then(Value::as_str),
            row_minor(l, "amount_minor"),
        ) else {
            continue;
        };
        let signed = match kind {
            "sell" | "claim_money" | "money_out" | "cheque_out" => amount,
            "buy" | "debt_money" | "money_in" | "cheque_in" => -amount,
            _ => continue,
        };
        match units.iter_mut().find(|(u, _)| u == unit) {
            Some((_, n)) => *n += signed,
            None => units.push((unit.to_string(), signed)),
        }
    }
    (w_in, w_out, units)
}

/// One voucher as `gold.voucher.list` shows it; `gold.voucher.save` returns the same shape as
/// `voucher`, so a screen can put the new document in its list without asking again (RD-6).
fn list_row(
    r: &sotun_store::Record,
    names: &std::collections::HashMap<Uuid, String>,
    base: &str,
    pur: &crate::common::Purity,
) -> Result<Value> {
    let (w_in, w_out, by_unit) = traded_of(r);
    Ok(json!({
        "id": st::id_of(r)?,
        "weight_in": grams(w_in),
        "weight_out": grams(w_out),
        "by_unit": by_unit
            .iter()
            .filter(|(_, n)| *n != 0)
            .map(|(u, n)| money(u, *n))
            .collect::<Vec<_>>(),
        "number": st::str_of(r, "number").unwrap_or(""),
        "date": st::str_of(r, "date").unwrap_or(""),
        "party": st::uuid_of(r, "party").and_then(|p| names.get(&p)),
        "metal": grams(pur.as_ref_karat(st::minor_of(r, "metal_mg"))),
        "silver": grams(st::minor_of(r, "silver_mg")),
        "platinum": grams(st::minor_of(r, "platinum_mg")),
        "money": money(base, st::minor_of(r, "money_minor")),
        "lines": r.get("rows").and_then(|v| v.get("lines")).and_then(Value::as_array).map_or(0, Vec::len),
        "void": st::str_of(r, "state") == Some("void"),
        "note": st::str_of(r, "note"),
        "details": details_of(r),
    }))
}

/// The saved voucher read back, in the list shape.
async fn saved_doc(ctx: &Ctx, id: Uuid) -> Result<Value> {
    let r = st::get(ctx, APP, "voucher", id).await?;
    let ids: Vec<Uuid> = st::uuid_of(&r, "party").into_iter().collect();
    let names = party_names(ctx, &ids).await?;
    let base = base_code(ctx).await?;
    let pur = purity(ctx).await?;
    list_row(&r, &names, &base, &pur)
}

/// `gold.voucher.list`: the latest vouchers with party names; `metal` and `money` are the effect on
/// the party's balance (positive = they owe more). `weight_in` / `weight_out` are the grams the
/// weighed lines took in and gave out; `by_unit` the money of foreign-currency lines per currency.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let wanted = in_str(input, "number").unwrap_or("").trim().to_lowercase();
    let with_archived = input
        .get("include_archived")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    // the newest page holds the hundred rows asked for, unless a number is looked up or most of
    // the page is hidden
    let shown = |r: &&sotun_store::Record| {
        st::str_of(r, "state") != Some("draft") && (with_archived || !st::bool_of(r, "archived"))
    };
    let order = ["-date", "-number"];
    let page = sotun_store::MAX_LIMIT;
    let mut recs = st::list(ctx, APP, "voucher", None, &order, page).await?;
    if recs.len() >= page as usize
        && (!wanted.is_empty() || recs.iter().filter(shown).count() < 100)
    {
        recs = st::list_all(ctx, APP, "voucher", None, &order).await?;
    }
    let ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = party_names(ctx, &ids).await?;
    let base = base_code(ctx).await?;
    let pur = purity(ctx).await?;
    let mut out = Vec::new();
    for r in recs
        .iter()
        .filter(|r| st::str_of(r, "state") != Some("draft"))
        // documents sealed by a closing are hidden unless asked for
        .filter(|r| with_archived || !st::bool_of(r, "archived"))
        // a dropped draft was never numbered
        .filter(|r| {
            st::str_of(r, "state") != Some("void")
                || !st::str_of(r, "number").unwrap_or("").is_empty()
        })
        .filter(|r| {
            let number = st::str_of(r, "number").unwrap_or("");
            number.to_lowercase().contains(&wanted)
        })
        .take(100)
    {
        out.push(list_row(r, &names, &base, &pur)?);
    }
    Ok(Value::Array(out))
}

/// Short text only: trimmed, no control characters, at most `max` characters; empty = None.
fn clean_text(v: &Value, max: usize) -> Option<String> {
    let t: String = v
        .as_str()?
        .chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect();
    let t = t.trim().to_string();
    (!t.is_empty()).then_some(t)
}

/// Keep the Tahesab sub-type (`op`) and the extra text inputs (`extra`, at most 16 short texts) of a
/// voucher line next to the posted row. They describe the entry; they never change an amount.
fn tag_row(row: &mut Value, input: &Value) {
    let Some(o) = row.as_object_mut() else { return };
    if let Some(op) = input.get("op").and_then(|v| clean_text(v, 40)) {
        o.insert("op".into(), json!(op));
    }
    // the books' own valuation of a received gold line in another currency (position cost report):
    // `cost_unit` + `cost_minor`, e.g. a toman purchase valued at the day's dollar rate
    if let (Some(u), Some(m)) = (
        input.get("cost_unit").and_then(|v| clean_text(v, 20)),
        crate::common::in_minor(input, "cost_minor").filter(|m| *m > 0),
    ) {
        o.insert("cost_unit".into(), json!(u.to_uppercase()));
        o.insert("cost_minor".into(), json!(m.to_string()));
    }
    if let Some(m) = input.get("extra").and_then(Value::as_object) {
        let extra: serde_json::Map<String, Value> = m
            .iter()
            .filter_map(|(k, v)| {
                let key = clean_text(&json!(k), 40)?;
                Some((key, json!(clean_text(v, 200)?)))
            })
            .take(16)
            .collect();
        if !extra.is_empty() {
            o.insert("extra".into(), Value::Object(extra));
        }
    }
}

/// The Tahesab header block of a voucher (direction, receiver, deliverer, currency, metal, cash box,
/// tracking code), as short texts; null when nothing was filled in.
fn clean_header(input: &Value) -> Value {
    let Some(h) = input.get("header").and_then(Value::as_object) else {
        return Value::Null;
    };
    let out: serde_json::Map<String, Value> = [
        "direction",
        "receiver",
        "deliverer",
        "currency",
        "metal",
        "cashbox",
        "tracking",
        "rate_source",
    ]
    .iter()
    .filter_map(|k| Some(((*k).to_string(), json!(clean_text(h.get(*k)?, 120)?))))
    .filter(|(k, v)| k.as_str() != "rate_source" || matches!(v.as_str(), Some("market" | "manual")))
    .collect();
    if out.is_empty() {
        Value::Null
    } else {
        Value::Object(out)
    }
}

/// `{header, lines: [{op, extra}]}` of a stored voucher, or null for one entered without them.
fn details_of(r: &serde_json::Map<String, Value>) -> Value {
    let rows = r.get("rows");
    let header = rows
        .and_then(|v| v.get("header"))
        .cloned()
        .unwrap_or(Value::Null);
    let lines: Vec<Value> = rows
        .and_then(|v| v.get("lines"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .map(|l| json!({ "op": l.get("op"), "extra": l.get("extra") }))
                .collect()
        })
        .unwrap_or_default();
    let tagged = lines
        .iter()
        .any(|l| !l["op"].is_null() || !l["extra"].is_null());
    if header.is_null() && !tagged {
        Value::Null
    } else {
        json!({ "header": header, "lines": lines })
    }
}

/// `gold.party.account`: what the party owes right now, in gold (21k grams), fine silver and
/// platinum grams, and money.
pub async fn party_account(ctx: &Ctx, input: &Value) -> Result<Value> {
    let pid = st::id_of(&party(ctx, in_uuid(input, "party_id"), "party_id", "required").await?)?;
    let base = base_code(ctx).await?;
    let metal = |m: Metal| key_balance(ctx, "gold_party", m.unit(), Some(pid));
    let cash = key_balance(ctx, "ar", &base, Some(pid)).await?
        + key_balance(ctx, "ap", &base, Some(pid)).await?;
    let pur = purity(ctx).await?;
    Ok(json!({
        "metal": grams(pur.as_ref_karat(metal(Metal::Gold).await?)),
        "silver": grams(metal(Metal::Silver).await?),
        "platinum": grams(metal(Metal::Platinum).await?),
        "money": money(&base, cash),
    }))
}

/// `gold.metal.stock`: fine silver and platinum on hand.
pub async fn metal_stock(ctx: &Ctx) -> Result<Value> {
    Ok(json!({
        "silver": grams(key_balance(ctx, "gold_stock", Metal::Silver.unit(), None).await?),
        "platinum": grams(key_balance(ctx, "gold_stock", Metal::Platinum.unit(), None).await?),
    }))
}

#[cfg(test)]
mod header_tests {
    use super::*;

    #[test]
    fn the_header_keeps_a_known_rate_source_and_drops_a_made_up_one() {
        let kept =
            clean_header(&json!({ "header": { "direction": "in", "rate_source": "market" } }));
        assert_eq!(kept["rate_source"], "market");
        let dropped =
            clean_header(&json!({ "header": { "direction": "in", "rate_source": "guess" } }));
        assert!(dropped.get("rate_source").is_none());
        assert_eq!(dropped["direction"], "in");
    }
}
