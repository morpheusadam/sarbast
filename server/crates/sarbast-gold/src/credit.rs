//! Credit limits when gold documents are posted (TP-267): a weight limit per party, kept by this
//! plugin as 21k milligrams, next to the money limit of the party itself.

use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{XAU, field_err, grams, in_uuid, key_balance, mg_of, party, purity};

async fn limit_record(ctx: &Ctx, pid: Uuid) -> Result<Option<Record>> {
    let rows = st::list_all(
        ctx,
        "gold",
        "party_limit",
        Some(json!({ "party": pid.to_string() })),
        &["-created_at"],
    )
    .await?;
    Ok(rows.into_iter().next())
}

fn weight_of(r: Option<&Record>) -> Option<i128> {
    r.filter(|r| !matches!(r.get("weight_limit_mg"), None | Some(Value::Null)))
        .map(|r| st::minor_of(r, "weight_limit_mg"))
}

fn view(limit: Option<i128>, karat: i64) -> Value {
    json!({ "karat": karat, "weight": limit.map(grams) })
}

async fn the_party(ctx: &Ctx, input: &Value) -> Result<Uuid> {
    st::id_of(
        &party(
            ctx,
            in_uuid(input, "party_id"),
            "party_id",
            "gold.wholesale.party_required",
        )
        .await?,
    )
}

/// `sb_gold.party.limit` `{party_id}` -> `{karat, weight}`; `weight` is null with no limit.
pub async fn get(ctx: &Ctx, input: &Value) -> Result<Value> {
    let pid = the_party(ctx, input).await?;
    let karat = purity(ctx).await?.ref_karat;
    Ok(view(
        weight_of(limit_record(ctx, pid).await?.as_ref()),
        karat,
    ))
}

/// `sb_gold.party.limit_set` `{party_id, weight}`: grams in 21k; null or empty removes the limit.
pub async fn set(ctx: &Ctx, input: &Value) -> Result<Value> {
    let pid = the_party(ctx, input).await?;
    let limit =
        match input.get("weight") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) if s.trim().is_empty() => None,
            v => Some(mg_of(v).filter(|w| *w >= 0).ok_or_else(|| {
                field_err("weight", "validation", "the weight cannot be negative")
            })?),
        };
    let stored = limit.map_or(Value::Null, st::minor_json);
    match limit_record(ctx, pid).await? {
        Some(r) => {
            st::update(
                ctx,
                "gold",
                "party_limit",
                st::id_of(&r)?,
                st::version_of(&r),
                &st::rec(json!({ "weight_limit_mg": stored })),
                &[],
            )
            .await?;
        }
        None => {
            st::create(
                ctx,
                "gold",
                "party_limit",
                &st::rec(json!({ "party": pid.to_string(), "weight_limit_mg": stored })),
                &[],
            )
            .await?;
        }
    }
    Ok(view(limit, purity(ctx).await?.ref_karat))
}

/// Refuse a document that takes the party above its weight limit (`metal`: fine mg it adds to what
/// they owe) or its money limit (`money`: base minor units it adds), unless the user confirmed with
/// `over_limit_ok`.
pub async fn check(ctx: &Ctx, input: &Value, pid: Uuid, metal: i128, money: i128) -> Result<()> {
    if input.get("over_limit_ok").and_then(Value::as_bool) == Some(true) {
        return Ok(());
    }
    if metal > 0
        && let Some(limit) = weight_of(limit_record(ctx, pid).await?.as_ref())
    {
        let after = key_balance(ctx, "gold_party", XAU, Some(pid)).await? + metal;
        if purity(ctx).await?.as_ref_karat(after) > limit {
            return Err(field_err(
                "party_id",
                "gold.party.over_weight_limit",
                "this takes the party above its gold weight limit",
            ));
        }
    }
    if sarbast_party::party::over_credit_limit(ctx, pid, money).await? {
        return Err(field_err(
            "party_id",
            "party.credit_limit_exceeded",
            "this takes the party above its credit limit",
        ));
    }
    Ok(())
}
