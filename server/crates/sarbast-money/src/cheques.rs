//! Cheques: a register of received and issued cheques. The money is posted when the receipt or
//! payment is saved (method `cheque`); the status here is tracking, except `bounced`, which voids
//! the linked payment.

use std::collections::HashSet;

use sarbast_posting::errors::map_store;
use sarbast_posting::{Code, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::*;
use crate::payments::{need_uuid, void_payment};

/// Allowed status moves.
fn allowed(from: &str, to: &str) -> bool {
    matches!(
        (from, to),
        ("on_hand", "deposited" | "bounced")
            | ("deposited", "cleared" | "bounced")
            | ("issued", "paid" | "bounced")
    )
}

/// `core.cheque.list`: every cheque, by due date.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let rows = st::list_all(ctx, APP, "cheque", None, &["due_date", "number"]).await?;
    let pids: Vec<Uuid> = rows
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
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
            "direction": st::str_of(r, "direction").unwrap_or("received"),
            "status": st::str_of(r, "status").unwrap_or("on_hand"),
            "payment_id": st::uuid_of(r, "payment"),
        }));
    }
    Ok(Value::Array(out))
}

/// `core.cheque.status`: move a cheque along its life. `bounced` voids the posted payment that
/// recorded it (today's date), so the party owes or is owed again.
pub async fn set_status(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = need_uuid(input, "id")?;
    let to = in_str(input, "status").unwrap_or("");
    let r = records::get(ctx, &CHEQUE, id).await?;
    let from = st::str_of(&r, "status").unwrap_or("");
    if !allowed(from, to) {
        return Err(Code::BadTransition.with(
            "this cheque cannot move to that status",
            &[("from", from.to_string()), ("to", to.to_string())],
        ));
    }
    if to == "bounced"
        && let Some(p) = st::uuid_of(&r, "payment")
    {
        let pay = records::get(ctx, &sarbast_posting::records::PAYMENT, p).await?;
        if st::str_of(&pay, "state") == Some("posted") {
            void_payment(ctx, p, &today()).await?;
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
