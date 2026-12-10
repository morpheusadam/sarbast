//! Instalments: a posted sale's open amount split into dated lines. Interest, the late fee and
//! the early bonus are booked when a line is received (cash basis), so creating or cancelling a
//! plan posts nothing.

use sarbast_posting::errors::map_store;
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

/// The late fee (positive) or early bonus (negative) of a line received on `on`.
fn charge_for(plan: &Record, line: &Record, on: &str) -> Result<i128> {
    let due = st::str_of(line, "due_date").unwrap_or("");
    let days = i128::from((date_of(on)? - date_of(due)?).whole_days());
    let amount = st::minor_of(line, "principal_minor") + st::minor_of(line, "interest_minor");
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
    if unit != base {
        return Err(bad(
            "invoice_id",
            "money.unit_mismatch",
            "instalments are kept in the base unit only",
        ));
    }
    let open = st::minor_of(&inv, "total_minor") - st::minor_of(&inv, "paid_minor");
    let count = in_count(input, "count", 0, 120)?;
    if count < 1 || open < count {
        return Err(bad("count", BAD, "nothing to split into that many parts"));
    }
    let every = in_count(input, "every_days", 30, 366)?.max(1);
    let date = in_date(input, "date")?;
    let first = match in_str(input, "first_due") {
        Some(_) => date_of(&in_date(input, "first_due")?)?,
        None => date_of(&date)?.saturating_add(Duration::days(30)),
    };
    // flat interest on the whole open amount, e.g. 400 = 4 %
    let interest = open * in_count(input, "interest_bp", 0, 100_000)? / 10_000;
    let party = st::uuid_of(&inv, "party");
    let mut draft = st::rec(json!({
        "invoice": invoice_id.to_string(),
        "invoice_number": st::str_of(&inv, "number").unwrap_or(""),
        "date": date,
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
    let parts = split(open, count).into_iter().zip(split(interest, count));
    for (i, (principal, extra)) in (0i64..).zip(parts) {
        let due = first.saturating_add(Duration::days(i * i64::try_from(every).unwrap_or(30)));
        let line = st::rec(json!({
            "plan": id.to_string(),
            "seq": st::minor_json(i128::from(i + 1)),
            "due_date": due.to_string(),
            "principal_minor": st::minor_json(principal),
            "interest_minor": st::minor_json(extra),
        }));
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
    let date = in_date(input, "date")?;
    let principal = st::minor_of(&line, "principal_minor");
    let interest = st::minor_of(&line, "interest_minor");
    let computed = charge_for(&plan, &line, &date)?;
    let extra = match (
        in_minor(input, "fee_minor"),
        in_minor(input, "discount_minor"),
    ) {
        (None, None) => computed,
        (f, d) => f.unwrap_or(0).max(0) - d.unwrap_or(0).max(0),
    };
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
    let mut receipt = json!({
        "kind": "receipt",
        "party_id": party.to_string(),
        "account_id": in_str(input, "account_id"),
        "date": date,
        "amount_minor": total.to_string(),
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
            },
        )
        .await?;
        patch["charge_entry"] = json!(entry.id.to_string());
    }
    set_state(ctx, &INSTALMENT, id, patch).await?;
    if lines_of(ctx, plan_id)
        .await?
        .iter()
        .all(|l| st::str_of(l, "state") == Some("paid"))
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
        return Ok(None);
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
    Ok(Some(st::minor_of(&line, "principal_minor")))
}

/// `sb_money.instalment.cancel`: void a plan nothing has been received on.
pub async fn cancel(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = in_uuid(input, "id").ok_or_else(|| bad("id", BAD, "choose a plan"))?;
    let plan = records::get(ctx, &INSTALMENT_PLAN, id).await?;
    let lines = lines_of(ctx, id).await?;
    if st::str_of(&plan, "state") != Some("active")
        || lines.iter().any(|l| st::str_of(l, "state") == Some("paid"))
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

/// `sb_money.instalment.list`: plans, newest first, with their lines as of `date`.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let on = in_date(input, "date")?;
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
            let principal = st::minor_of(&l, "principal_minor");
            let interest = st::minor_of(&l, "interest_minor");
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
                "amount": money(&unit, principal + interest),
                "payable": money(&unit, principal + charge),
                "overdue_days": if open { late.max(0) } else { 0 },
                "status": st::str_of(&l, "state").unwrap_or("open"),
                "paid_date": st::str_of(&l, "paid_date"),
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
