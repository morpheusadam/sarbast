//! Void for the gold documents that had none (fixing, wholesale transaction, intake, sale).
//! A void never deletes: it posts a reversing entry (a new entry with its own number) and marks
//! the document `void`. Voiding twice answers the same.

use sarbast_posting::posting::reverse;
use sarbast_posting::{modules, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, FIXING, INTAKE, SALE, WHOLESALE, field_err, in_uuid, purity, rec_mg, today,
};

/// Void the posted document `input.id` of model `m` and answer `{ok, reversal}`.
pub async fn void(ctx: &Ctx, m: &records::Model, label: &str, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which document"))?;
    let rec = st::get(ctx, m.app, m.model, id).await?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    let mut reversal = Value::Null;
    let entry = match st::uuid_of(&rec, "journal_entry") {
        // an earlier attempt may have reversed the entry and stopped before the pieces
        Some(e) if entry_state(ctx, e).await? == "reversed" => None,
        e => e,
    };
    let pieces = pieces_of(ctx, m, &rec, entry.is_some()).await?;
    if let Some(entry) = entry {
        let mut memo = format!(
            "Void gold {label} {}",
            st::str_of(&rec, "number").unwrap_or("")
        );
        if let Some(reason) = input
            .get("reason")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            memo = format!("{memo}: {reason}");
        }
        let r = reverse(ctx, entry, &today(ctx).await?, Some(&memo)).await?;
        reversal = json!({ "id": r.id, "number": r.number });
    }
    for (tag, version) in pieces {
        if m.model == SALE.model {
            let back = st::rec(json!({ "status": "in_stock", "exit_date": null }));
            st::update(ctx, APP, "tag", tag, version, &back, &[]).await?;
        } else {
            st::delete(ctx, APP, "tag", tag, version).await?;
        }
    }
    records::update(
        ctx,
        m,
        id,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true, "reversal": reversal }))
}

async fn entry_state(ctx: &Ctx, entry: Uuid) -> Result<String> {
    let e = st::get(ctx, "ledger", "journal_entry", entry).await?;
    Ok(st::str_of(&e, "state").unwrap_or("").to_string())
}

/// The tagged pieces a void moves with the metal: a voided sale puts its sold pieces back in
/// stock, a voided intake removes the pieces it made. With `check`, an intake is refused once a
/// piece was sold, deleted, corrected or set with stones, because its metal is no longer the
/// intake's.
async fn pieces_of(
    ctx: &Ctx,
    m: &records::Model,
    rec: &sotun_store::Record,
    check: bool,
) -> Result<Vec<(Uuid, i64)>> {
    let mut out = Vec::new();
    if m.model == SALE.model {
        let lines = rec.get("lines").and_then(|v| v.get("lines"));
        for l in lines.and_then(Value::as_array).into_iter().flatten() {
            let Some(id) = in_uuid(l, "tag_id") else {
                continue;
            };
            let tag = st::get(ctx, APP, "tag", id).await?;
            if st::str_of(&tag, "status") == Some("sold") {
                out.push((id, st::version_of(&tag)));
            }
        }
    } else if m.model == INTAKE.model {
        let changed = || {
            field_err(
                "id",
                "gold.tag.not_in_stock",
                "a piece of this intake was sold or changed; undo that first",
            )
        };
        let pur = purity(ctx).await?;
        let stones = crate::stone::set_stones(ctx).await?;
        let mut fine = 0;
        let codes = rec.get("rows").and_then(|v| v.get("tags"));
        for code in codes.and_then(Value::as_array).into_iter().flatten() {
            let Some(tag) = st::find_one(ctx, APP, "tag", json!({ "tag": code })).await? else {
                if check {
                    return Err(changed());
                }
                continue;
            };
            let id = st::id_of(&tag)?;
            let set = stones.get(&id).is_some_and(|s| s.values().any(|n| *n > 0));
            if set || st::str_of(&tag, "status") != Some("in_stock") {
                return Err(changed());
            }
            let karat = st::int_of(&tag, "karat").unwrap_or(0);
            fine += pur.fine(rec_mg(&tag, "weight"), karat);
            out.push((id, st::version_of(&tag)));
        }
        if check && fine != st::minor_of(rec, "fine_mg") {
            return Err(changed());
        }
    }
    Ok(out)
}

/// The four kinds, by capability prefix.
pub async fn fixing(ctx: &Ctx, input: &Value) -> Result<Value> {
    void(ctx, &FIXING, "fixing", input).await
}
pub async fn wholesale(ctx: &Ctx, input: &Value) -> Result<Value> {
    void(ctx, &WHOLESALE, "wholesale transaction", input).await
}
pub async fn intake(ctx: &Ctx, input: &Value) -> Result<Value> {
    void(ctx, &INTAKE, "intake", input).await
}
pub async fn sale(ctx: &Ctx, input: &Value) -> Result<Value> {
    void(ctx, &SALE, "sale", input).await
}

/// `sb_gold.document.void`: void the gold document that posted ledger entry `input.id` (the id the
/// documents list shows). Only the kinds above are voided here; others have their own screens.
pub async fn by_entry(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which document"))?;
    let entry = st::get(ctx, "ledger", "journal_entry", id).await?;
    let kind = st::str_of(&entry, "source_kind").unwrap_or("");
    let doc = st::str_of(&entry, "source_id").and_then(|s| s.parse::<uuid::Uuid>().ok());
    let (Some(doc), Some(model)) = (doc, kind.strip_prefix("gold.")) else {
        return Err(field_err(
            "id",
            "not_voidable",
            "this entry is not a gold document",
        ));
    };
    let (m, label) = match model {
        "fixing" => (&FIXING, "fixing"),
        "wholesale_tx" => (&WHOLESALE, "wholesale transaction"),
        "intake" => (&INTAKE, "intake"),
        "sale" => (&SALE, "sale"),
        _ => {
            return Err(field_err(
                "id",
                "not_voidable",
                "this document has its own void",
            ));
        }
    };
    let mut body = input.clone();
    body["id"] = json!(doc.to_string());
    void(ctx, m, label, &body).await
}
