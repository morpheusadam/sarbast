//! Void for the gold documents that had none (fixing, wholesale transaction, intake, sale).
//! A void never deletes: it posts a reversing entry (a new entry with its own number) and marks
//! the document `void`. Voiding twice answers the same.

use sarbast_posting::posting::reverse;
use sarbast_posting::{modules, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::{FIXING, INTAKE, SALE, WHOLESALE, field_err, in_uuid, today};

/// Void the posted document `input.id` of model `m` and answer `{ok, reversal}`.
pub async fn void(ctx: &Ctx, m: &records::Model, label: &str, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which document"))?;
    let rec = st::get(ctx, m.app, m.model, id).await?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    let mut reversal = Value::Null;
    if let Some(entry) = st::uuid_of(&rec, "journal_entry") {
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
        let r = reverse(ctx, entry, &today(), Some(&memo)).await?;
        reversal = json!({ "id": r.id, "number": r.number });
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
