//! Instalments: a posted sale's open amount split into dated lines. Interest, the late fee and
//! the early bonus are booked when a line is received (cash basis), so creating or cancelling a
//! plan posts nothing.

use sarbast_posting::errors::map_store;
use sarbast_posting::jalali::{from_jalali, to_jalali};
use sarbast_posting::records::{self, INVOICE};
use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post, reverse, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, Result};
use time::{Date, Duration, Month};
use uuid::Uuid;

use crate::common::*;
use crate::payments;

const BAD: &str = "validation";

fn bad(path: &str, issue: &str, msg: &str) -> Error {
    field_err(Code::Validation, path, issue, msg)
}

/// `YYYY-MM-DD` to a date (inputs are already checked, stored dates are well formed).
fn date_of(s: &str) -> Result<Date> {
    let mut it = s.splitn(3, '-').map(str::parse::<i32>);
    let (Some(Ok(y)), Some(Ok(m)), Some(Ok(d))) = (it.next(), it.next(), it.next()) else {
        return Err(Error::internal());
    };
    let month = u8::try_from(m).ok().and_then(|m| Month::try_from(m).ok());
    month
        .and_then(|m| Date::from_calendar_date(y, m, u8::try_from(d).ok()?).ok())
        .ok_or_else(Error::internal)
}

/// `first` moved `n` whole months on, clamping the day to the month's length.
fn add_months(first: Date, n: i64, jalali: bool) -> Date {
    if jalali {
        let (y, m, d) = to_jalali(first);
        let idx = y * 12 + (m - 1) + n;
        let (ny, nm) = (idx.div_euclid(12), idx.rem_euclid(12) + 1);
        for day in (1..=d).rev() {
            if let Some(g) = from_jalali(ny, nm, day)
                && to_jalali(g) == (ny, nm, day)
            {
                return g;
            }
        }
        return first;
    }
    let idx = i64::from(first.year()) * 12 + i64::from(u8::from(first.month())) - 1 + n;
    let (y, m) = (idx.div_euclid(12), idx.rem_euclid(12) + 1);
    let month = u8::try_from(m).ok().and_then(|m| Month::try_from(m).ok());
    let (Some(month), Ok(y)) = (month, i32::try_from(y)) else {
        return first;
    };
    (1..=first.day())
        .rev()
        .find_map(|d| Date::from_calendar_date(y, month, d).ok())
        .unwrap_or(first)
}

/// The due date of the `i`th regular line (0-based) counted from the first due date.
fn due_of(first: Date, i: i64, period: &str, every: i64) -> Date {
    match period {
        "weekly" => first.saturating_add(Duration::days(7 * i)),
        "monthly" => add_months(first, i, false),
        "jalali_monthly" => add_months(first, i, true),
        _ => first.saturating_add(Duration::days(every * i)),
    }
}

/// A whole number input in `0..=max`, `default` when absent.
fn in_count(v: &Value, k: &str, default: i128, max: i128) -> Result<i128> {
    let n = match v.get(k) {
        None | Some(Value::Null) => default,
        _ => in_minor(v, k).ok_or_else(|| bad(k, BAD, "give a whole number"))?,
    };
    if (0..=max).contains(&n) {
        Ok(n)
    } else {
        Err(bad(k, BAD, "the number is out of range"))
    }
}

/// `total` in `n` equal parts; the last takes the remainder.
fn split(total: i128, n: i128) -> Vec<i128> {
    let part = total / n;
    (1..=n)
        .map(|i| if i == n { total - part * (n - 1) } else { part })
        .collect()
}

/// The principal of a line not yet received (partial receipts take from it).
fn left_of(line: &Record) -> i128 {
    st::minor_of(line, "principal_minor")
        - st::minor_of(line, "paid_part_minor")
        - st::minor_of(line, "returned_minor")
}

/// What the posted returns of a sale took off the customer's debt: their total less what was
/// paid back for them. Sales & Inventory only; elsewhere a plan does not follow returns.
async fn returned(ctx: &Ctx, invoice: Uuid) -> Result<i128> {
    if !sarbast_posting::shop_roles::shop_edition(ctx).await? {
        return Ok(0);
    }
    let filter = json!({ "return_of": invoice.to_string(), "state": "posted" });
    Ok(st::list_all(ctx, "trade", "invoice", Some(filter), &[])
        .await?
        .iter()
        .map(|r| (st::minor_of(r, "total_minor") - st::minor_of(r, "paid_minor")).max(0))
        .sum())
}

/// Make the plan of a sale follow its returns: what came back is taken off the unpaid lines,
/// latest due date first. A line with nothing left is void, a plan with no open line is closed.
/// Worked out from scratch each time, so a voided return or receipt puts the lines back.
pub async fn rebalance(ctx: &Ctx, invoice: Uuid) -> Result<()> {
    if !sarbast_posting::shop_roles::shop_edition(ctx).await? {
        return Ok(());
    }
    // two returns of one sale must see each other
    sarbast_posting::sql::hold(ctx, &format!("plan:{invoice}"), true).await?;
    let mut plans = standing_plans(ctx, invoice).await?;
    plans.sort_by_key(|p| st::id_of(p).ok());
    let Some(plan) = plans.pop() else {
        return Ok(());
    };
    let plan_id = st::id_of(&plan)?;
    let mut lines = lines_of(ctx, plan_id).await?;
    lines.sort_by_key(|l| {
        let due = st::str_of(l, "due_date").unwrap_or("").to_string();
        std::cmp::Reverse((due, st::minor_of(l, "seq")))
    });
    let paid = |l: &Record| st::str_of(l, "state") == Some("paid");
    let used: i128 = lines
        .iter()
        .filter(|l| paid(l))
        .map(|l| st::minor_of(l, "returned_minor"))
        .sum();
    let since = returned(ctx, invoice).await? - st::minor_of(&plan, "returned_before_minor");
    let mut credit = (since - used).max(0);
    let mut open = false;
    for l in lines.iter().filter(|l| !paid(l)) {
        let room = st::minor_of(l, "principal_minor") - st::minor_of(l, "paid_part_minor");
        let take = credit.min(room);
        credit -= take;
        let state = if take == room { "void" } else { "open" };
        open |= take < room;
        if take != st::minor_of(l, "returned_minor") || st::str_of(l, "state") != Some(state) {
            let patch = json!({ "returned_minor": st::minor_json(take), "state": state });
            set_state(ctx, &INSTALMENT, st::id_of(l)?, patch).await?;
        }
    }
    let state = if open { "active" } else { "closed" };
    if st::str_of(&plan, "state") != Some(state) {
        set_state(ctx, &INSTALMENT_PLAN, plan_id, json!({ "state": state })).await?;
    }
    Ok(())
}

/// The late fee (positive) or early bonus (negative) of a line received on `on`.
fn charge_for(plan: &Record, line: &Record, on: &str) -> Result<i128> {
    let due = st::str_of(line, "due_date").unwrap_or("");
    let days = i128::from((date_of(on)? - date_of(due)?).whole_days());
    let amount = left_of(line) + st::minor_of(line, "interest_minor");
    if days > st::minor_of(plan, "grace_days") {
        let rate = amount * st::minor_of(plan, "late_bp") * days / 10_000;
        Ok(rate + st::minor_of(plan, "late_per_day_minor") * days)
    } else if days < 0 {
        let bonus = amount * st::minor_of(plan, "early_bp") * -days / 10_000;
        // never more than half of the line
        Ok(-bonus.min(amount / 2))
    } else {
        Ok(0)
    }
}

async fn lines_of(ctx: &Ctx, plan: Uuid) -> Result<Vec<Record>> {
    let mut rows = st::list_all(
        ctx,
        APP,
        "instalment",
        Some(json!({ "plan": plan.to_string() })),
        &["due_date"],
    )
    .await?;
    rows.sort_by_key(|r| st::minor_of(r, "seq"));
    Ok(rows)
}

async fn set_state(ctx: &Ctx, m: &records::Model, id: Uuid, patch: Value) -> Result<()> {
    records::modify(ctx, m, id, |_| st::rec(patch.clone())).await?;
    Ok(())
}

/// `sb_money.instalment.create`: schedule the open amount of a posted sale.
pub async fn create(ctx: &Ctx, input: &Value) -> Result<Value> {
    let invoice_id = in_uuid(input, "invoice_id")
        .ok_or_else(|| bad("invoice_id", BAD, "choose a posted sale"))?;
    let inv = records::get(ctx, &INVOICE, invoice_id).await?;
    if st::str_of(&inv, "state") != Some("posted") || st::str_of(&inv, "kind") != Some("sale") {
        return Err(bad(
            "invoice_id",
            "money.invoice_kind",
            "only a posted sale can be paid in instalments",
        ));
    }
    let live = st::list_all(
        ctx,
        APP,
        "instalment_plan",
        Some(json!({ "invoice": invoice_id.to_string() })),
        &[],
    )
    .await?
    .into_iter()
    .any(|p| st::str_of(&p, "state") == Some("active"));
    if live {
        return Err(bad(
            "invoice_id",
            "money.plan_exists",
            "this invoice already has an instalment plan",
        ));
    }
    let base = base_unit(ctx).await?;
    let unit = st::uuid_of(&inv, "unit").or(base);
    if unit != base || st::uuid_of(&inv, "owed_unit").is_some() {
        return Err(bad(
            "invoice_id",
            "money.unit_mismatch",
            "instalments are kept in the base unit only",
        ));
    }
    let back = returned(ctx, invoice_id).await?;
    let open = st::minor_of(&inv, "total_minor") - st::minor_of(&inv, "paid_minor") - back;
    // a down payment is the first line, due on the plan date; the rest is split into `count`
    let down = in_count(input, "down_payment_minor", 0, i128::MAX)?;
    if down >= open {
        return Err(bad(
            "down_payment_minor",
            BAD,
            "the down payment is the whole sale",
        ));
    }
    let rest = open - down;
    let count = in_count(input, "count", 0, 120)?;
    if count < 1 || rest < count {
        return Err(bad("count", BAD, "nothing to split into that many parts"));
    }
    let every = in_count(input, "every_days", 30, 366)?.max(1);
    let period = in_str(input, "period").unwrap_or("days");
    if !["days", "weekly", "monthly", "jalali_monthly"].contains(&period) {
        return Err(bad("period", BAD, "unknown period"));
    }
    let cheques: Vec<String> = input
        .get("cheques")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .map(|v| v.as_str().unwrap_or("").trim().chars().take(60).collect())
                .collect()
        })
        .unwrap_or_default();
    let date = in_date(ctx, input, "date").await?;
    let first = match in_str(input, "first_due") {
        Some(_) => date_of(&in_date(ctx, input, "first_due").await?)?,
        None => date_of(&date)?.saturating_add(Duration::days(30)),
    };
    // flat interest on the whole open amount, e.g. 400 = 4 %
    let interest = rest * in_count(input, "interest_bp", 0, 100_000)? / 10_000;
    let party = st::uuid_of(&inv, "party");
    let mut draft = st::rec(json!({
        "invoice": invoice_id.to_string(),
        "invoice_number": st::str_of(&inv, "number").unwrap_or(""),
        "date": date,
        "returned_before_minor": st::minor_json(back),
        "late_bp": st::minor_json(in_count(input, "late_bp", 0, 10_000)?),
        "late_per_day_minor": st::minor_json(in_count(input, "late_per_day_minor", 0, i128::from(i64::MAX))?),
        "grace_days": st::minor_json(in_count(input, "grace_days", 0, 366)?),
        "early_bp": st::minor_json(in_count(input, "early_bp", 0, 10_000)?),
    }));
    if let Some(p) = party {
        draft.insert("party".into(), json!(p.to_string()));
    }
    if let Some(u) = unit {
        draft.insert("unit".into(), json!(u.to_string()));
    }
    let plan = records::create(ctx, &INSTALMENT_PLAN, draft)
        .await
        .map_err(map_store)?;
    let id = st::id_of(&plan)?;
    // (due date, principal, interest, is the down payment); the last line takes the remainder
    let mut sched: Vec<(Date, i128, i128, bool)> = Vec::new();
    if down > 0 {
        sched.push((date_of(&date)?, down, 0, true));
    }
    let every = i64::try_from(every).unwrap_or(30);
    let parts = split(rest, count).into_iter().zip(split(interest, count));
    for (i, (principal, extra)) in (0i64..).zip(parts) {
        sched.push((due_of(first, i, period, every), principal, extra, false));
    }
    for (n, (due, principal, extra, is_down)) in (0usize..).zip(sched) {
        let mut line = st::rec(json!({
            "plan": id.to_string(),
            "seq": st::minor_json(i128::try_from(n + 1).unwrap_or(1)),
            "due_date": due.to_string(),
            "principal_minor": st::minor_json(principal),
            "interest_minor": st::minor_json(extra),
            "is_down": is_down,
        }));
        if let Some(c) = cheques.get(n).filter(|c| !c.is_empty()) {
            line.insert("cheque_number".into(), json!(c));
        }
        records::create(ctx, &INSTALMENT, line)
            .await
            .map_err(map_store)?;
    }
    Ok(json!({ "id": id }))
}

/// A chart account for instalment income or discounts, created on first use.
async fn account(ctx: &Ctx, key: &str, code: &str, name: &str, typ: &str) -> Result<Uuid> {
    let filter = json!({ "system_key": key });
    if let Some(r) = st::find_one(ctx, "ledger", "account", filter.clone()).await? {
        return st::id_of(&r);
    }
    let name = crate::common::system_name(ctx, key, name).await;
    let rec = st::rec(json!({ "code": code, "name": name, "type": typ,
                              "system_key": key, "active": true }));
    match st::create(ctx, "ledger", "account", &rec, &[]).await {
        Ok(r) => st::id_of(&r),
        Err(e) if st::is_duplicate(&e) => {
            match st::find_one(ctx, "ledger", "account", filter).await? {
                Some(r) => st::id_of(&r),
                None => Err(e),
            }
        }
        Err(e) => Err(e),
    }
}

/// `sb_money.instalment.pay`: receive one line. `fee_minor` or `discount_minor` replace the
/// computed late fee or early bonus.
pub async fn pay(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = in_uuid(input, "id").ok_or_else(|| bad("id", BAD, "choose an instalment"))?;
    let line = records::get(ctx, &INSTALMENT, id).await?;
    let state = st::str_of(&line, "state").unwrap_or("");
    if state != "open" {
        return Err(Code::BadTransition.with(
            "only an open instalment can be received",
            &[("from", state.to_string()), ("to", "paid".into())],
        ));
    }
    let plan_id = st::uuid_of(&line, "plan").ok_or_else(Error::internal)?;
    let plan = records::get(ctx, &INSTALMENT_PLAN, plan_id).await?;
    let date = in_date(ctx, input, "date").await?;
    let principal = left_of(&line);
    let interest = st::minor_of(&line, "interest_minor");
    let computed = charge_for(&plan, &line, &date)?;
    let extra = match (
        in_minor(input, "fee_minor"),
        in_minor(input, "discount_minor"),
    ) {
        (None, None) => computed,
        (f, d) => f.unwrap_or(0).max(0) - d.unwrap_or(0).max(0),
    };
    if extra != computed && sarbast_posting::shop_roles::restricted(ctx) {
        return Err(Code::Forbidden.with("your role cannot change the late fee or bonus", &[]));
    }
    let charge = interest + extra;
    let total = principal + charge;
    if total <= 0 {
        return Err(bad(
            "discount_minor",
            BAD,
            "the discount is the whole instalment",
        ));
    }
    let party = st::uuid_of(&plan, "party").ok_or_else(Error::internal)?;
    let memo = format!(
        "instalment {}/{}",
        st::minor_of(&line, "seq"),
        st::str_of(&plan, "invoice_number").unwrap_or("")
    );
    // `amount_minor` below the principal left is a partial receipt: it only settles principal,
    // the interest and fees are taken with the last receipt. Otherwise it must be the payable.
    let part = match in_minor(input, "amount_minor") {
        Some(a) if a > 0 && a < principal => Some(a),
        Some(a) if a != total => {
            return Err(bad(
                "amount_minor",
                "money.instalment_amount",
                "pay less than the principal left, or the whole payable",
            ));
        }
        _ => None,
    };
    let mut receipt = json!({
        "kind": "receipt",
        "party_id": party.to_string(),
        "account_id": in_str(input, "account_id"),
        "date": date,
        "amount_minor": part.unwrap_or(total).to_string(),
        "method": in_str(input, "method").unwrap_or("cash"),
        "memo": memo,
        "invoice_id": st::uuid_of(&plan, "invoice"),
    });
    for k in [
        "reference",
        "cheque_number",
        "cheque_bank",
        "cheque_due_date",
    ] {
        if let Some(v) = in_str(input, k) {
            receipt[k] = json!(v);
        }
    }
    // a part is not the cheque's money: only a payment that settles the line carries its cheque no.
    if part.is_none()
        && receipt.get("cheque_number").is_none()
        && let Some(c) = st::str_of(&line, "cheque_number")
    {
        receipt["cheque_number"] = json!(c);
    }
    if let Some(a) = part {
        receipt["memo"] = json!(format!("{memo} part"));
        let done = payments::save_instalment(ctx, &receipt, a).await?;
        let payment = in_uuid(&done, "id").ok_or_else(Error::internal)?;
        let row = st::rec(json!({
            "line": id.to_string(),
            "payment": payment.to_string(),
            "date": date,
            "principal_minor": st::minor_json(a),
        }));
        records::create(ctx, &INSTALMENT_PART, row)
            .await
            .map_err(map_store)?;
        let held = st::minor_of(&line, "paid_part_minor") + a;
        set_state(
            ctx,
            &INSTALMENT,
            id,
            json!({ "paid_part_minor": st::minor_json(held) }),
        )
        .await?;
        return Ok(
            json!({ "id": payment, "number": done["number"], "left": (principal - a).to_string() }),
        );
    }
    let done = payments::save_instalment(ctx, &receipt, principal).await?;
    let payment = in_uuid(&done, "id").ok_or_else(Error::internal)?;
    let mut patch = json!({
        "state": "paid",
        "payment": payment.to_string(),
        "paid_date": date,
        "charge_minor": st::minor_json(charge),
    });
    if charge != 0 {
        let unit_id = st::uuid_of(&plan, "unit").ok_or_else(Error::internal)?;
        let unit = Units::default().code(ctx, unit_id).await?;
        let amt = charge.abs();
        let ar = AccountRef::key(keys::AR);
        let lines = if charge > 0 {
            let other = account(
                ctx,
                "instalment_income",
                "I-4001",
                "Instalment interest and late fees",
                "income",
            )
            .await?;
            vec![
                LineDraft::dr(ar, &unit, amt).with_base(amt).party(party),
                LineDraft::cr(AccountRef::Id(other), &unit, amt).with_base(amt),
            ]
        } else {
            let other = account(
                ctx,
                "instalment_discount",
                "I-5001",
                "Early payment discounts",
                "expense",
            )
            .await?;
            vec![
                LineDraft::dr(AccountRef::Id(other), &unit, amt).with_base(amt),
                LineDraft::cr(ar, &unit, amt).with_base(amt).party(party),
            ]
        };
        let entry = post(
            ctx,
            EntryDraft {
                date: date.clone(),
                memo,
                source_kind: "money.instalment".into(),
                source_id: payment.to_string(),
                purpose: "charge".into(),
                number: None,
                lines,
                ..Default::default()
            },
        )
        .await?;
        patch["charge_entry"] = json!(entry.id.to_string());
    }
    set_state(ctx, &INSTALMENT, id, patch).await?;
    if lines_of(ctx, plan_id)
        .await?
        .iter()
        .all(|l| st::str_of(l, "state") != Some("open"))
    {
        set_state(ctx, &INSTALMENT_PLAN, plan_id, json!({ "state": "closed" })).await?;
    }
    Ok(json!({ "id": payment, "number": done["number"] }))
}

/// Undo the instalment side of a voided receipt; answers the principal it had settled.
pub(crate) async fn reopen(ctx: &Ctx, payment: Uuid, date: &str) -> Result<Option<i128>> {
    let Some(line) = st::find_one(
        ctx,
        APP,
        "instalment",
        json!({ "payment": payment.to_string() }),
    )
    .await?
    else {
        return reopen_part(ctx, payment).await;
    };
    if let Some(e) = st::uuid_of(&line, "charge_entry") {
        reverse(ctx, e, date, Some("void")).await?;
    }
    set_state(
        ctx,
        &INSTALMENT,
        st::id_of(&line)?,
        json!({ "state": "open", "payment": null, "charge_entry": null,
                "paid_date": null, "charge_minor": "0" }),
    )
    .await?;
    let plan = st::uuid_of(&line, "plan").ok_or_else(Error::internal)?;
    set_state(ctx, &INSTALMENT_PLAN, plan, json!({ "state": "active" })).await?;
    Ok(Some(left_of(&line)))
}

/// A partial receipt was voided: give its principal back to the line.
async fn reopen_part(ctx: &Ctx, payment: Uuid) -> Result<Option<i128>> {
    let Some(part) = st::find_one(
        ctx,
        APP,
        "instalment_part",
        json!({ "payment": payment.to_string(), "state": "applied" }),
    )
    .await?
    else {
        return Ok(None);
    };
    let amount = st::minor_of(&part, "principal_minor");
    let line_id = st::uuid_of(&part, "line").ok_or_else(Error::internal)?;
    let line = records::get(ctx, &INSTALMENT, line_id).await?;
    let held = (st::minor_of(&line, "paid_part_minor") - amount).max(0);
    set_state(
        ctx,
        &INSTALMENT,
        line_id,
        json!({ "paid_part_minor": st::minor_json(held) }),
    )
    .await?;
    set_state(
        ctx,
        &INSTALMENT_PART,
        st::id_of(&part)?,
        json!({ "state": "void" }),
    )
    .await?;
    Ok(Some(amount))
}

/// Before a receipt is voided: a partial receipt of a line already received in full stays until
/// that last receipt is voided first.
pub(crate) async fn guard_void(ctx: &Ctx, payment: Uuid) -> Result<()> {
    let Some(part) = st::find_one(
        ctx,
        APP,
        "instalment_part",
        json!({ "payment": payment.to_string(), "state": "applied" }),
    )
    .await?
    else {
        return Ok(());
    };
    let line_id = st::uuid_of(&part, "line").ok_or_else(Error::internal)?;
    let line = records::get(ctx, &INSTALMENT, line_id).await?;
    if st::str_of(&line, "state") == Some("paid") {
        return Err(Code::BadTransition.with(
            "void the final receipt of this instalment first",
            &[("from", "paid".into()), ("to", "open".into())],
        ));
    }
    Ok(())
}

/// `sb_money.instalment.cancel`: void a plan nothing has been received on.
pub async fn cancel(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = in_uuid(input, "id").ok_or_else(|| bad("id", BAD, "choose a plan"))?;
    let plan = records::get(ctx, &INSTALMENT_PLAN, id).await?;
    let lines = lines_of(ctx, id).await?;
    if st::str_of(&plan, "state") != Some("active")
        || lines.iter().any(|l| {
            st::str_of(l, "state") == Some("paid") || st::minor_of(l, "paid_part_minor") > 0
        })
    {
        return Err(Code::BadTransition.with(
            "only a plan with nothing received can be cancelled",
            &[("from", "active".into()), ("to", "void".into())],
        ));
    }
    for l in &lines {
        set_state(ctx, &INSTALMENT, st::id_of(l)?, json!({ "state": "void" })).await?;
    }
    set_state(ctx, &INSTALMENT_PLAN, id, json!({ "state": "void" })).await?;
    Ok(json!({ "ok": true }))
}

/// The plans of one invoice that were not cancelled.
async fn standing_plans(ctx: &Ctx, invoice: Uuid) -> Result<Vec<Record>> {
    let mut plans = st::list_all(
        ctx,
        APP,
        "instalment_plan",
        Some(json!({ "invoice": invoice.to_string() })),
        &[],
    )
    .await?;
    plans.retain(|p| st::str_of(p, "state") != Some("void"));
    Ok(plans)
}

/// The invoice is voided: its plans end with it, so nothing on them is due or reminded any more.
/// The rows stay, marked void.
pub async fn end_plans(ctx: &Ctx, invoice: Uuid) -> Result<()> {
    for p in standing_plans(ctx, invoice).await? {
        let id = st::id_of(&p)?;
        for l in lines_of(ctx, id).await? {
            if st::str_of(&l, "state") == Some("open") {
                set_state(ctx, &INSTALMENT, st::id_of(&l)?, json!({ "state": "void" })).await?;
            }
        }
        set_state(ctx, &INSTALMENT_PLAN, id, json!({ "state": "void" })).await?;
    }
    Ok(())
}

/// The invoice is replaced by a corrected one: a plan already received in full goes with its
/// receipts, so that voiding one of them later reopens a line of the invoice that exists.
pub async fn move_plans(ctx: &Ctx, from: Uuid, to: Uuid, number: &str) -> Result<()> {
    for p in standing_plans(ctx, from).await? {
        let patch = json!({ "invoice": to.to_string(), "invoice_number": number });
        set_state(ctx, &INSTALMENT_PLAN, st::id_of(&p)?, patch).await?;
    }
    Ok(())
}

/// `sb_money.instalment.list`: plans, newest first, with their lines as of `date`.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let on = in_date(ctx, input, "date").await?;
    let plans = st::list_all(ctx, APP, "instalment_plan", None, &["-date"]).await?;
    let pids: Vec<Uuid> = plans
        .iter()
        .filter_map(|p| st::uuid_of(p, "party"))
        .collect();
    let names = party_names(ctx, &pids).await?;
    let mut units = Units::default();
    let mut out = Vec::new();
    for p in &plans {
        if st::str_of(p, "state") == Some("void") {
            continue;
        }
        let id = st::id_of(p)?;
        let unit = match st::uuid_of(p, "unit") {
            Some(u) => units.code(ctx, u).await?,
            None => String::new(),
        };
        let mut lines = Vec::new();
        for l in lines_of(ctx, id).await? {
            let open = st::str_of(&l, "state") == Some("open");
            let principal = left_of(&l);
            let interest = st::minor_of(&l, "interest_minor");
            // a line a return covered whole keeps its amount as history
            let off = if st::str_of(&l, "state") == Some("void") {
                0
            } else {
                st::minor_of(&l, "returned_minor")
            };
            let due = st::str_of(&l, "due_date").unwrap_or("").to_string();
            let charge = if open {
                interest + charge_for(p, &l, &on)?
            } else {
                st::minor_of(&l, "charge_minor")
            };
            let late = (date_of(&on)? - date_of(&due)?).whole_days();
            lines.push(json!({
                "id": st::id_of(&l)?,
                "seq": st::minor_of(&l, "seq").to_string(),
                "due_date": due,
                "amount": money(&unit, st::minor_of(&l, "principal_minor") - off + interest),
                "payable": money(&unit, principal + charge),
                "overdue_days": if open { late.max(0) } else { 0 },
                "status": st::str_of(&l, "state").unwrap_or("open"),
                "paid_date": st::str_of(&l, "paid_date"),
                "is_down": l.get("is_down").and_then(Value::as_bool).unwrap_or(false),
                "cheque_number": st::str_of(&l, "cheque_number").unwrap_or(""),
                "received_part": money(&unit, st::minor_of(&l, "paid_part_minor")),
            }));
        }
        let pid = st::uuid_of(p, "party");
        out.push(json!({
            "id": id,
            "invoice_id": st::uuid_of(p, "invoice"),
            "invoice_number": st::str_of(p, "invoice_number").unwrap_or(""),
            "party_id": pid,
            "party_name": pid.and_then(|x| names.get(&x)).cloned().unwrap_or_default(),
            "date": st::str_of(p, "date").unwrap_or(""),
            "status": st::str_of(p, "state").unwrap_or("active"),
            "lines": lines,
        }));
    }
    Ok(Value::Array(out))
}

/// `sb_money.instalment.due`: open lines overdue on `date`, and those falling due within the
/// next `days` (default 30); `party_id` narrows both to one party. Nothing is sent: this is
/// what a reminder would be built from.
pub async fn due(ctx: &Ctx, input: &Value) -> Result<Value> {
    let on = in_date(ctx, input, "date").await?;
    let today = date_of(&on)?;
    let ahead = i64::try_from(in_count(input, "days", 30, 3660)?).unwrap_or(30);
    let horizon = today.saturating_add(Duration::days(ahead));
    let party = in_uuid(input, "party_id");
    let plans = st::list_all(ctx, APP, "instalment_plan", None, &["-date"]).await?;
    let pids: Vec<Uuid> = plans
        .iter()
        .filter_map(|p| st::uuid_of(p, "party"))
        .collect();
    let names = party_names(ctx, &pids).await?;
    let mut units = Units::default();
    let (mut overdue, mut upcoming) = (Vec::new(), Vec::new());
    for p in &plans {
        let pid = st::uuid_of(p, "party");
        if st::str_of(p, "state") != Some("active") || (party.is_some() && pid != party) {
            continue;
        }
        let unit = match st::uuid_of(p, "unit") {
            Some(u) => units.code(ctx, u).await?,
            None => String::new(),
        };
        for l in lines_of(ctx, st::id_of(p)?).await? {
            if st::str_of(&l, "state") != Some("open") {
                continue;
            }
            let due = st::str_of(&l, "due_date").unwrap_or("").to_string();
            let when = date_of(&due)?;
            if when > horizon {
                continue;
            }
            let item = (
                due.clone(),
                json!({
                    "id": st::id_of(&l)?,
                    "plan_id": st::id_of(p)?,
                    "invoice_number": st::str_of(p, "invoice_number").unwrap_or(""),
                    "party_id": pid,
                    "party_name": pid.and_then(|x| names.get(&x)).cloned().unwrap_or_default(),
                    "seq": st::minor_of(&l, "seq").to_string(),
                    "due_date": due,
                    "payable": money(
                        &unit,
                        left_of(&l) + st::minor_of(&l, "interest_minor") + charge_for(p, &l, &on)?,
                    ),
                    "overdue_days": (today - when).whole_days().max(0),
                    "cheque_number": st::str_of(&l, "cheque_number").unwrap_or(""),
                }),
            );
            if when < today {
                overdue.push(item);
            } else {
                upcoming.push(item);
            }
        }
    }
    let sorted = |mut v: Vec<(String, Value)>| -> Vec<Value> {
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v.into_iter().map(|x| x.1).collect()
    };
    Ok(json!({ "overdue": sorted(overdue), "upcoming": sorted(upcoming) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u8, day: u8) -> Date {
        Date::from_calendar_date(y, Month::try_from(m).unwrap(), day).unwrap()
    }

    #[test]
    fn jalali_round_trip_and_nowruz() {
        assert_eq!(to_jalali(d(2026, 3, 21)), (1405, 1, 1));
        assert_eq!(to_jalali(d(2025, 3, 21)), (1404, 1, 1));
        assert_eq!(from_jalali(1405, 1, 1), Some(d(2026, 3, 21)));
        let mut day = d(2020, 1, 1);
        while day < d(2035, 1, 1) {
            let (y, m, dd) = to_jalali(day);
            assert_eq!(from_jalali(y, m, dd), Some(day));
            day = day.saturating_add(Duration::days(1));
        }
    }

    #[test]
    fn months_clamp_and_do_not_drift() {
        assert_eq!(add_months(d(2026, 1, 31), 1, false), d(2026, 2, 28));
        assert_eq!(add_months(d(2026, 1, 31), 2, false), d(2026, 3, 31));
        assert_eq!(add_months(d(2026, 11, 30), 3, false), d(2027, 2, 28));
        // 31 Farvardin 1405 plus 6 months is 30 Mehr (a 30-day month)
        let first = from_jalali(1405, 1, 31).unwrap();
        assert_eq!(to_jalali(add_months(first, 6, true)), (1405, 7, 30));
        assert_eq!(to_jalali(add_months(first, 12, true)).1, 1);
        assert_eq!(due_of(d(2026, 1, 1), 2, "weekly", 30), d(2026, 1, 15));
    }

    #[test]
    fn remainder_goes_to_the_last_line() {
        assert_eq!(split(100, 3), vec![33, 33, 34]);
        assert_eq!(split(100, 3).iter().sum::<i128>(), 100);
    }
}
