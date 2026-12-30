//! `sb_money.payment.record`: a shop's receipt or payment in one step. One amount can settle
//! several invoices (oldest first, in the money they are owed in), and `replaces` corrects a saved
//! one: it is reversed and the new one posted in the same unit of work. Also registers the other
//! capabilities of the shop edition.

use sarbast_posting::errors::map_store;
use sarbast_posting::records::{self, INVOICE, PAYMENT};
use sarbast_posting::{Code, st};
use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Registrar, Tier, handler};
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::*;
use crate::payments::{self, need_amount};

/// The payment and, when one amount was split over several invoices, the other parts of it.
pub(crate) async fn siblings(ctx: &Ctx, id: Uuid) -> Result<Vec<Uuid>> {
    let r = records::get(ctx, &PAYMENT, id).await?;
    let batch = st::str_of(&r, "batch").unwrap_or("");
    if batch.is_empty() {
        return Ok(vec![id]);
    }
    let parts = st::list_all(ctx, APP, "payment", Some(json!({ "batch": batch })), &[]).await?;
    parts.iter().map(st::id_of).collect()
}

/// What is still owed on an invoice, in the money it is owed in.
fn open_of(inv: &Record) -> i128 {
    let (total, paid) = payments::owed_fields(inv);
    st::minor_of(inv, total) - st::minor_of(inv, paid)
}

/// The unit an invoice is owed in, when it is not the unit of the money paid.
pub(crate) async fn owed_in_other_unit(
    ctx: &Ctx,
    invoice: Uuid,
    unit: Uuid,
    base: Option<Uuid>,
) -> Result<Option<Uuid>> {
    match records::get(ctx, &INVOICE, invoice).await {
        Ok(inv) => Ok(payments::owed_unit(&inv, base).filter(|u| *u != unit)),
        // the invoice check that follows says what is wrong with it
        Err(e) if is_code(&e, Code::NotFound) => Ok(None),
        Err(e) => Err(e),
    }
}

/// `open` when the converted amount `s` misses it by less than one smallest coin of the money
/// paid (`amount` of it was worth `s`), else `s`.
fn snap(s: i128, open: i128, amount: i128) -> i128 {
    let coin = (s + amount - 1) / amount.max(1);
    if open > 0 && (s - open).abs() <= coin.max(1) {
        open
    } else {
        s
    }
}

pub(crate) async fn snapped(ctx: &Ctx, invoice: Uuid, s: i128, amount: i128) -> Result<i128> {
    match records::get(ctx, &INVOICE, invoice).await {
        Ok(inv) => Ok(snap(s, open_of(&inv), amount)),
        Err(e) if is_code(&e, Code::NotFound) => Ok(s),
        Err(e) => Err(e),
    }
}

/// `whole` split in the proportion of `weights`; the last part takes what rounding left.
fn split(whole: i128, weights: &[i128]) -> Vec<i128> {
    let sum: i128 = weights.iter().sum();
    let mut left = whole;
    let mut out = Vec::with_capacity(weights.len());
    for (i, w) in weights.iter().enumerate() {
        let part = if i + 1 == weights.len() {
            left
        } else {
            (whole * w / sum.max(1)).min(left)
        };
        left -= part;
        out.push(part);
    }
    out
}

/// Reverse a saved receipt or payment so that it can be entered again.
async fn cancel(ctx: &Ctx, id: Uuid) -> Result<()> {
    sarbast_posting::limits::check_reversal(ctx).await?;
    let parts = siblings(ctx, id).await?;
    for p in &parts {
        let key = p.to_string();
        let line = st::find_one(ctx, APP, "instalment", json!({ "payment": key })).await?;
        let part = st::find_one(
            ctx,
            APP,
            "instalment_part",
            json!({ "payment": key, "state": "applied" }),
        )
        .await?;
        if line.is_some() || part.is_some() {
            return Err(field_err(
                Code::Validation,
                "replaces",
                "money.correct_instalment",
                "an instalment receipt is voided and received again, not corrected",
            ));
        }
    }
    for c in st::list_all(ctx, APP, "cheque", None, &[]).await? {
        if !["payment", "endorse_payment"]
            .iter()
            .any(|k| st::uuid_of(&c, k).is_some_and(|p| parts.contains(&p)))
        {
            continue;
        }
        match st::str_of(&c, "status").unwrap_or("") {
            // not moved yet: it leaves the register's open list with the money it recorded
            "on_hand" | "issued" => {
                records::update(
                    ctx,
                    &CHEQUE,
                    st::id_of(&c)?,
                    st::version_of(&c),
                    st::rec(json!({ "status": "returned" })),
                )
                .await
                .map_err(map_store)?;
            }
            "bounced" | "returned" => {}
            _ => {
                return Err(field_err(
                    Code::Validation,
                    "replaces",
                    "money.cheque_moved",
                    "the cheque has already moved on; change its state instead",
                ));
            }
        }
    }
    for p in parts {
        // a part a cancelled invoice already took back stays as it is
        if p != id && !payments::is_live(ctx, p).await? {
            continue;
        }
        let r = records::get(ctx, &PAYMENT, p).await?;
        let day = sarbast_posting::reversal_day(ctx, st::str_of(&r, "date").unwrap_or("")).await?;
        payments::void_payment(ctx, p, &day, Some("corrected")).await?;
    }
    Ok(())
}

fn ids_of(input: &Value) -> Vec<Uuid> {
    let mut ids: Vec<Uuid> = input["invoice_ids"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str()?.parse().ok())
        .collect();
    if ids.is_empty() {
        ids.extend(in_uuid(input, "invoice_id"));
    }
    ids
}

/// One receipt or payment of a part, under its own idempotency key.
async fn part(ctx: &Ctx, i: usize, input: &Value) -> Result<Value> {
    let mut own = ctx.clone();
    own.idempotency_key = ctx.idempotency_key.as_ref().map(|k| format!("{k}/{i}"));
    payments::save_in_open_unit(&own, input).await
}

/// `sb_money.payment.record {...payment.save, invoice_ids?, replaces?}` -> `{id, number, ids}`.
pub async fn record(ctx: &Ctx, input: &Value) -> Result<Value> {
    payments::customer_money_only(ctx, input).await?;
    if let Some(key) = ctx.idempotency_key.as_deref()
        && let Some(r) = st::find_one(
            ctx,
            APP,
            "payment",
            json!({ "source_kind": "money.save", "source_id": format!("{key}/0") }),
        )
        .await?
    {
        let id = st::id_of(&r)?;
        return Ok(json!({
            "id": id,
            "number": st::str_of(&r, "number").unwrap_or(""),
            "ids": siblings(ctx, id).await?,
        }));
    }
    if let Some(old) = in_uuid(input, "replaces") {
        cancel(ctx, old).await?;
    }
    let ids = ids_of(input);
    let mut one = input.clone();
    if let Some(o) = one.as_object_mut() {
        for k in ["invoice_ids", "invoice_id", "replaces"] {
            o.remove(k);
        }
    }
    if ids.is_empty() {
        let done = part(ctx, 0, &one).await?;
        return Ok(json!({ "id": done["id"], "number": done["number"], "ids": [done["id"]] }));
    }

    let base = base_unit(ctx).await?;
    let mut invoices = Vec::with_capacity(ids.len());
    for id in ids {
        invoices.push(records::get(ctx, &INVOICE, id).await?);
    }
    if in_uuid(input, "party_id").is_none() {
        // also names the part that is more than was owed
        one["party_id"] = json!(st::uuid_of(&invoices[0], "party"));
    }
    invoices.sort_by_key(|i| {
        let text = |k| st::str_of(i, k).unwrap_or("").to_string();
        (text("date"), text("number"))
    });
    let owed = payments::owed_unit(&invoices[0], base);
    if invoices
        .iter()
        .any(|i| payments::owed_unit(i, base) != owed)
    {
        return Err(field_err(
            Code::Validation,
            "invoice_ids",
            "money.invoice_units",
            "choose invoices owed in one currency",
        ));
    }
    let method = in_str(input, "method").unwrap_or("cash");
    let acc = match in_uuid(input, "account_id") {
        None if method == "cheque" => default_cash_acc(ctx).await?,
        id => cash_acc(ctx, id, "account_id").await?,
    };
    let (unit, amount) = (acc.unit_or()?, need_amount(input)?);
    let other = owed.filter(|u| *u != unit);
    // the amount told in the money the invoices are owed in
    let mut worth = amount;
    if let Some(u) = other {
        let date = in_date(ctx, input, "date").await?;
        let mut q = one.clone();
        if q.get("rate_side").is_none() {
            q["rate_side"] = json!(if in_str(input, "kind") == Some("receipt") {
                "buy"
            } else {
                "sell"
            });
        }
        let frozen = crate::rates::resolve(ctx, &q, unit, &acc.unit, base, amount).await?;
        q["settle_unit_id"] = json!(u.to_string());
        if let Some((_, _, s)) =
            crate::exchange::settle_target(ctx, &q, &date, &acc.unit, frozen.base_minor, base)
                .await?
        {
            worth = s;
        }
        worth = snap(worth, invoices.iter().map(open_of).sum(), amount);
    }
    let mut left = worth;
    let mut plan: Vec<(Option<Uuid>, i128)> = Vec::new();
    for inv in &invoices {
        let pay = open_of(inv).min(left);
        if pay > 0 {
            plan.push((Some(st::id_of(inv)?), pay));
            left -= pay;
        }
    }
    // more than was owed stays on the account of the contact
    if left > 0 {
        plan.push((None, left));
    }
    let weights: Vec<i128> = plan.iter().map(|p| p.1).collect();
    let amounts = split(amount, &weights);
    let typed_base = in_minor(input, "base_minor").map(|b| split(b, &weights));

    let mut done = Vec::new();
    for (i, ((invoice, settled), money)) in plan.into_iter().zip(amounts).enumerate() {
        if money <= 0 {
            continue;
        }
        let mut v = one.clone();
        v["amount_minor"] = st::minor_json(money);
        if let Some(id) = invoice {
            v["invoice_id"] = json!(id.to_string());
        }
        if let Some(b) = &typed_base {
            v["base_minor"] = st::minor_json(b[i]);
        }
        if let Some(u) = other {
            v["settle_unit_id"] = json!(u.to_string());
            v["settle_minor"] = st::minor_json(settled);
        } else if let Some(o) = v.as_object_mut() {
            // told in the invoices' own money: the amount says it already
            o.remove("settle_minor");
        }
        if !done.is_empty() && method == "cheque" {
            v["cheque_part"] = json!(true);
        }
        let saved = part(ctx, done.len(), &v).await?;
        done.push(saved);
    }
    let first = done.first().cloned().unwrap_or_default();
    let saved: Vec<Uuid> = done.iter().filter_map(|d| in_uuid(d, "id")).collect();
    if saved.len() > 1 {
        join(ctx, &saved, amount, method == "cheque").await?;
    }
    Ok(json!({ "id": first["id"], "number": first["number"], "ids": saved }))
}

/// Mark the parts of one amount, and give a cheque its whole amount.
async fn join(ctx: &Ctx, parts: &[Uuid], amount: i128, cheque: bool) -> Result<()> {
    let batch = parts[0].to_string();
    let mut value = 0;
    for p in parts {
        records::modify(ctx, &PAYMENT, *p, |_| st::rec(json!({ "batch": batch }))).await?;
        let r = records::get(ctx, &PAYMENT, *p).await?;
        let base = st::minor_of(&r, "base_minor");
        value += if base > 0 {
            base
        } else {
            st::minor_of(&r, "amount_minor")
        };
    }
    if !cheque {
        return Ok(());
    }
    let Some(c) = st::find_one(ctx, APP, "cheque", json!({ "payment": batch })).await? else {
        return Ok(());
    };
    let mut patch = json!({ "amount_minor": st::minor_json(amount) });
    if st::bool_of(&c, "held") {
        patch["base_minor"] = st::minor_json(value);
    }
    records::update(
        ctx,
        &CHEQUE,
        st::id_of(&c)?,
        st::version_of(&c),
        st::rec(patch),
    )
    .await
    .map_err(map_store)?;
    Ok(())
}

/// The capabilities of the shop edition.
pub(crate) fn register(r: &mut Registrar<'_>) {
    let text = json!({ "type": "string" });
    let amount = json!({ "type": ["string", "integer"] });
    let rate = json!({ "type": ["string", "number"] });
    let id = json!({ "type": ["string", "null"] });
    let mut fields = serde_json::Map::new();
    for k in [
        "rate_side",
        "account_id",
        "date",
        "rate_source",
        "accept_stale",
        "settle_unit",
        "settle_rate_source",
        "rate_at",
        "live_rate",
        "method",
        "reference",
        "memo",
        "destination_account",
        "destination_name",
        "cheque_number",
        "cheque_bank",
        "cheque_due_date",
        "cheque_date",
        "cheque_note",
        "value_date",
    ] {
        fields.insert(k.into(), text.clone());
    }
    for k in ["accept_stale", "live_rate"] {
        fields.insert(k.into(), json!({ "type": "boolean" }));
    }
    for k in ["amount_minor", "base_minor", "settle_minor"] {
        fields.insert(k.into(), amount.clone());
    }
    for k in ["rate", "settle_rate"] {
        fields.insert(k.into(), rate.clone());
    }
    for k in ["party_id", "invoice_id", "replaces"] {
        fields.insert(k.into(), id.clone());
    }
    fields.insert(
        "kind".into(),
        json!({ "type": "string", "enum": ["receipt", "payment"] }),
    );
    fields.insert(
        "invoice_ids".into(),
        json!({ "type": "array", "items": text }),
    );
    sarbast_posting::strict::atomic(
        r,
        CapabilityDescriptor::command(
            "sb_money.payment.record",
            "Receive or pay, settling invoices",
            Tier::Post,
            json!({ "type": "object", "required": ["kind", "account_id", "amount_minor"], "additionalProperties": false, "properties": fields }),
        )
        .describe("A receipt or payment that settles invoices oldest first; `replaces` corrects a saved one. Answers {id, number, ids}.")
        .idempotent(),
        handler(|ctx: Ctx, input: Value| async move { record(&ctx, &input).await }),
    );
    let page = |properties: Value| json!({ "type": "object", "additionalProperties": false, "properties": properties });
    sarbast_posting::strict::capability(
        r,
        CapabilityDescriptor::query(
            "sb_money.payment.page",
            "Search receipts and payments",
            page(json!({ "from": text, "to": text, "kind": text, "method": text, "account_id": text, "party_id": text, "search": text, "no_void": { "type": "boolean" }, "no_transfers": { "type": "boolean" }, "limit": { "type": "integer" }, "offset": { "type": "integer" } })),
        )
        .describe("One page of receipts, payments and transfers with invoice number and cheque state (core.money.page)."),
        handler(|ctx: Ctx, input: Value| async move { crate::shop_list::page(&ctx, &input).await }),
    );
    sarbast_posting::strict::capability(
        r,
        CapabilityDescriptor::query(
            "sb_money.payment.by_reference",
            "Find a transfer reference",
            page(json!({ "reference": text })),
        )
        .describe("Documents that already carry a transfer reference (core.money.by_reference)."),
        handler(|ctx: Ctx, input: Value| async move {
            crate::shop_list::by_reference(&ctx, &input).await
        }),
    );
    sarbast_posting::strict::capability(
        r,
        CapabilityDescriptor::query(
            "sb_money.expense.page",
            "Search expenses",
            page(json!({ "kind": text, "from": text, "to": text, "category_id": text, "search": text, "month_from": text, "limit": { "type": "integer" }, "offset": { "type": "integer" } })),
        )
        .describe("One page of expenses with their category totals and the monthly ones not yet entered."),
        handler(|ctx: Ctx, input: Value| async move { crate::shop_expense::page(&ctx, &input).await }),
    );
    sarbast_posting::strict::capability(
        r,
        CapabilityDescriptor::query("sb_money.cashcount.day", "Cash drawers today", page(json!({})))
            .describe("Every cash box with its morning float, today's in and out, expected money and last count."),
        handler(|ctx: Ctx, _input: Value| async move { crate::shop_day::day(&ctx).await }),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_conversion_residue_closes_the_invoice_and_parts_add_up() {
        // 100,000 dinars owed, $76.34 at 1310 is worth 100,005
        assert_eq!(snap(100_005, 100_000, 7_634), 100_000);
        assert_eq!(snap(99_000, 100_000, 7_557), 99_000);
        assert_eq!(split(100, &[1, 1, 1]), [33, 33, 34]);
    }
}
