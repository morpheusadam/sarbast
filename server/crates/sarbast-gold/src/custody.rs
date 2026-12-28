//! Held coins and gold of customers (امانی) and non-cash items: a register of what is in the
//! safe but not in the books. Nothing posts; an item stays open until it is settled.

use sarbast_posting::{modules, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, field_err, grams, in_date, in_int, in_str, in_uuid, mg_of, party, party_names,
};

/// `gold.custody.save {id?, kind, party_id, name, date?, code?, qty?, weight?, to_party_id?, note?}`;
/// `{id}`.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let kind = in_str(input, "kind").unwrap_or("held");
    if !matches!(kind, "held" | "non_cash") {
        return Err(field_err("kind", "validation", "unknown kind"));
    }
    let pid = st::id_of(
        &party(
            ctx,
            in_uuid(input, "party_id"),
            "party_id",
            "gold.custody.party_required",
        )
        .await?,
    )?;
    let name = in_str(input, "name")
        .filter(|n| n.chars().count() <= 120)
        .ok_or_else(|| field_err("name", "gold.custody.name_required", "say what the item is"))?;
    let qty = match input.get("qty") {
        None | Some(Value::Null) => 1,
        Some(_) => in_int(input, "qty")
            .filter(|q| (1..=1_000_000).contains(q))
            .ok_or_else(|| field_err("qty", "validation", "whole number above zero"))?,
    };
    let weight = match input.get("weight") {
        None | Some(Value::Null) => 0,
        Some(w) => mg_of(Some(w))
            .filter(|w| (0..=1_000_000_000_000).contains(w))
            .ok_or_else(|| field_err("weight", "validation", "bad weight"))?,
    };
    let to = match in_uuid(input, "to_party_id") {
        Some(id) => {
            Some(st::id_of(&party(ctx, Some(id), "to_party_id", "required").await?)?.to_string())
        }
        None => None,
    };
    let rec = json!({
        "date": in_date(ctx, input, "date").await?,
        "kind": kind,
        "party": pid.to_string(),
        "name": name,
        "code": in_str(input, "code"),
        "qty": qty.to_string(),
        "weight_mg": st::minor_json(weight),
        "to_party": to,
        "note": in_str(input, "note"),
    });
    let id = match in_uuid(input, "id") {
        Some(id) => {
            let old = st::get(ctx, APP, "custody", id).await?;
            st::update(
                ctx,
                APP,
                "custody",
                id,
                st::version_of(&old),
                &st::rec(rec),
                &[],
            )
            .await?;
            id
        }
        None => st::id_of(&st::create(ctx, APP, "custody", &st::rec(rec), &[]).await?)?,
    };
    Ok(json!({ "id": id }))
}

/// `gold.custody.settle {id, date?, undo?}`: the item was given back or cleared; `undo` reopens it.
pub async fn settle(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which item"))?;
    let old = st::get(ctx, APP, "custody", id).await?;
    let undo = input.get("undo").and_then(Value::as_bool) == Some(true);
    let date = if undo {
        None
    } else {
        Some(in_date(ctx, input, "date").await?)
    };
    st::update(
        ctx,
        APP,
        "custody",
        id,
        st::version_of(&old),
        &st::rec(json!({ "settled_date": date })),
        &[],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

/// `gold.custody.list`: open items first, then the settled ones, newest first.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let recs = st::list_all(ctx, APP, "custody", None, &["-date", "name"]).await?;
    let ids: Vec<Uuid> = recs
        .iter()
        .flat_map(|r| [st::uuid_of(r, "party"), st::uuid_of(r, "to_party")])
        .flatten()
        .collect();
    let names = party_names(ctx, &ids).await?;
    let mut out = Vec::with_capacity(recs.len());
    for r in &recs {
        let party = st::uuid_of(r, "party");
        let to = st::uuid_of(r, "to_party");
        let settled = st::str_of(r, "settled_date").map(|d| d.chars().take(10).collect::<String>());
        out.push(json!({
            "id": st::id_of(r)?,
            "date": st::str_of(r, "date").unwrap_or("").chars().take(10).collect::<String>(),
            "kind": st::str_of(r, "kind").unwrap_or("held"),
            "party_id": party,
            "party": party.and_then(|p| names.get(&p)),
            "name": st::str_of(r, "name").unwrap_or(""),
            "code": st::str_of(r, "code"),
            "qty": st::minor_of(r, "qty"),
            "weight": grams(st::minor_of(r, "weight_mg")),
            "to_party_id": to,
            "to_party": to.and_then(|p| names.get(&p)),
            "note": st::str_of(r, "note"),
            "settled_date": settled,
            "has_photo": r.get("photo").is_some_and(|v| !v.is_null()),
        }));
    }
    out.sort_by_key(|v| !v["settled_date"].is_null());
    Ok(Value::Array(out))
}
