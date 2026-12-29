//! Cheques: a register of received and issued cheques. The money is posted when the receipt or
//! payment is saved (method `cheque`) into a holding account (cheques on hand / cheques payable);
//! `cleared` or `paid` moves it to the box or bank, `bounced` or `returned` voids the payment.

use std::collections::HashSet;

use sarbast_posting::errors::map_store;
use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{FieldError, Result};
use uuid::Uuid;

use crate::common::*;
use crate::payments::{need_uuid, save_without_cheque, void_payment};

/// Allowed status moves.
fn allowed(from: &str, to: &str) -> bool {
    matches!(
        (from, to),
        ("on_hand", "deposited" | "bounced" | "returned")
            | ("bounced", "returned")
            | ("endorsed", "bounced")
            | ("deposited", "cleared" | "bounced")
            | ("issued", "paid" | "bounced")
    )
}

/// Received cheques not yet collected: the money is ours but not in a box or bank yet.
pub(crate) async fn on_hand_account(ctx: &Ctx) -> Result<Uuid> {
    crate::exchange::account(
        ctx,
        keys::CHEQUES_ON_HAND,
        "CHQ-1101",
        "Cheques on hand",
        "asset",
    )
    .await
}

/// Issued cheques the bank has not paid yet.
pub(crate) async fn payable_account(ctx: &Ctx) -> Result<Uuid> {
    crate::exchange::account(
        ctx,
        keys::CHEQUES_PAYABLE,
        "CHQ-2101",
        "Cheques payable",
        "liability",
    )
    .await
}

/// A held cheque is collected (`cleared`) or paid by the bank (`paid`): move the money between
/// its holding account and the box or bank chosen when it was recorded.
async fn settle_held(ctx: &Ctx, r: &Record, id: Uuid, to: &str, date: &str) -> Result<()> {
    let Some(p) = st::uuid_of(r, "payment") else {
        return Ok(());
    };
    let pay = records::get(ctx, &records::PAYMENT, p).await?;
    let acc = cash_acc(ctx, st::uuid_of(&pay, "cash_account"), "account_id").await?;
    let ledger = acc.ledger_or("account_id")?;
    let amount = st::minor_of(r, "amount_minor");
    let base = st::minor_of(r, "base_minor");
    let (dr, cr) = if to == "cleared" {
        (ledger, on_hand_account(ctx).await?)
    } else {
        (payable_account(ctx).await?, ledger)
    };
    // a cheque paid out of a foreign box leaves it at the box's carrying cost (FLOW-1.6)
    let mut lines = vec![LineDraft::dr(AccountRef::Id(dr), &acc.unit, amount).with_base(base)];
    if to == "paid"
        && let Some(unit_id) = acc.unit_id
    {
        let base_unit = crate::common::base_unit(ctx).await?;
        let base_code = match base_unit {
            Some(u) => crate::common::Units::default().code(ctx, u).await?,
            None => String::new(),
        };
        lines.extend(
            crate::exchange::relieve(
                ctx, ledger, unit_id, &acc.unit, amount, base, base_unit, &base_code,
            )
            .await?,
        );
    } else {
        lines.push(LineDraft::cr(AccountRef::Id(cr), &acc.unit, amount).with_base(base));
    }
    post(
        ctx,
        EntryDraft {
            date: date.to_string(),
            memo: format!("cheque {} {to}", st::str_of(r, "number").unwrap_or("")),
            source_kind: "money.cheque".into(),
            source_id: id.to_string(),
            purpose: format!("cheque_{to}"),
            number: None,
            lines,
            ..Default::default()
        },
    )
    .await?;
    Ok(())
}

/// `core.cheque.list`: every cheque, by due date.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let rows = st::list_all(ctx, APP, "cheque", None, &["due_date", "number"]).await?;
    let pids: Vec<Uuid> = rows
        .iter()
        .flat_map(|r| [st::uuid_of(r, "party"), st::uuid_of(r, "endorsed_to")])
        .flatten()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let names = party_names(ctx, &pids).await?;
    let mut units = Units::default();
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let unit = match st::uuid_of(r, "unit") {
            Some(u) => units.code(ctx, u).await?,
            None => String::new(),
        };
        let pid = st::uuid_of(r, "party");
        out.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "bank": st::str_of(r, "bank").unwrap_or(""),
            "party_name": pid.and_then(|p| names.get(&p)).cloned().unwrap_or_default(),
            "amount": money(&unit, st::minor_of(r, "amount_minor")),
            "due_date": st::str_of(r, "due_date").unwrap_or(""),
            "received_date": st::str_of(r, "received_date").unwrap_or(""),
            "written_date": st::str_of(r, "written_date").unwrap_or(""),
            "note": st::str_of(r, "note").unwrap_or(""),
            "direction": st::str_of(r, "direction").unwrap_or("received"),
            "status": st::str_of(r, "status").unwrap_or("on_hand"),
            "payment_id": st::uuid_of(r, "payment"),
            "endorsed_to": st::uuid_of(r, "endorsed_to")
                .and_then(|p| names.get(&p))
                .cloned()
                .unwrap_or_default(),
        }));
    }
    Ok(Value::Array(out))
}

/// `core.cheque.status`: move a cheque along its life. `bounced` voids the posted payment that
/// recorded it (today's date), so the party owes or is owed again.
pub async fn set_status(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = need_uuid(input, "id")?;
    let to = in_str(input, "status").unwrap_or("");
    // both take back the money the cheque recorded
    if to == "bounced" || to == "returned" {
        sarbast_posting::limits::check_reversal(ctx).await?;
    }
    let r = records::get(ctx, &CHEQUE, id).await?;
    let from = st::str_of(&r, "status").unwrap_or("");
    if !allowed(from, to) {
        return Err(Code::BadTransition.with(
            "this cheque cannot move to that status",
            &[("from", from.to_string()), ("to", to.to_string())],
        ));
    }
    if (to == "cleared" || to == "paid") && st::bool_of(&r, "held") {
        settle_held(ctx, &r, id, to, &in_date(ctx, input, "date").await?).await?;
    }
    // bounced, or handed back to whoever gave it: the money it recorded is taken back
    if to == "bounced" || to == "returned" {
        // both sides come back: who gave the cheque and, if it was endorsed, who received it
        let mut parts = Vec::new();
        for p in ["endorse_payment", "payment"]
            .iter()
            .filter_map(|k| st::uuid_of(&r, k))
        {
            parts.extend(crate::shop_record::siblings(ctx, p).await?);
        }
        for p in parts {
            let pay = records::get(ctx, &sarbast_posting::records::PAYMENT, p).await?;
            if st::str_of(&pay, "state") == Some("posted") {
                void_payment(ctx, p, &today(ctx).await?, None).await?;
            }
        }
    }
    records::update(
        ctx,
        &CHEQUE,
        id,
        st::version_of(&r),
        st::rec(json!({ "status": to })),
    )
    .await
    .map_err(map_store)?;
    Ok(json!({ "ok": true }))
}

/// `sb_money.cheque.endorse`: spend a received cheque that is still on hand. Posts a payment to
/// `party_id` out of the account the cheque was received into; the cheque becomes `endorsed`.
pub async fn endorse(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = need_uuid(input, "id")?;
    let party = need_uuid(input, "party_id")?;
    let date = in_date(ctx, input, "date").await?;
    let r = records::get(ctx, &CHEQUE, id).await?;
    let from = st::str_of(&r, "status").unwrap_or("");
    if from == "endorsed" && st::uuid_of(&r, "endorsed_to") == Some(party) {
        return Ok(json!({ "ok": true }));
    }
    let original = st::uuid_of(&r, "payment");
    let (true, Some(original)) = (from == "on_hand", original) else {
        return Err(Code::BadTransition.with(
            "only a received cheque that is still on hand can be endorsed",
            &[("from", from.to_string()), ("to", "endorsed".into())],
        ));
    };
    if st::uuid_of(&r, "party") == Some(party) {
        let msg = "choose someone other than the giver of the cheque";
        return Err(Code::Validation
            .error()
            .detail(msg)
            .with_errors(vec![FieldError::new("party_id", "validation", msg)]));
    }
    let received = records::get(ctx, &sarbast_posting::records::PAYMENT, original).await?;
    let mut pay = json!({
        "kind": "payment",
        "party_id": party.to_string(),
        "account_id": st::uuid_of(&received, "cash_account"),
        "date": date,
        "amount_minor": st::minor_json(st::minor_of(&r, "amount_minor")),
        "method": "cheque",
        "reference": st::str_of(&r, "number").unwrap_or(""),
    });
    let held = st::bool_of(&r, "held");
    // a held foreign cheque leaves at the value it came in at; a rate change since is a gain or
    // loss of the debt it pays, not something left on the cheques account (Sales & Inventory)
    let kept = held && sarbast_posting::shop_roles::shop_edition(ctx).await?;
    let booked = received.get("base_minor").filter(|v| kept && !v.is_null());
    if let Some(base) = input.get("base_minor").or(booked) {
        pay["base_minor"] = base.clone();
    }
    let done = save_without_cheque(ctx, &pay, held).await?;
    records::update(
        ctx,
        &CHEQUE,
        id,
        st::version_of(&r),
        st::rec(json!({
            "status": "endorsed",
            "endorsed_to": party.to_string(),
            "endorse_payment": done["id"],
        })),
    )
    .await
    .map_err(map_store)?;
    Ok(json!({ "ok": true }))
}
