//! The bank list behind the bank accounts (`sb_money.bank.list`, `sb_money.bank.save`).

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use sarbast_posting::{Code, st};

use crate::common::{APP, field_err, in_str, in_uuid};

/// One bank as the screens read it.
fn bank_ui(r: &sotun_store::Record) -> Result<Value> {
    Ok(json!({
        "id": st::id_of(r)?,
        "name": st::str_of(r, "name").unwrap_or(""),
        "address": st::str_of(r, "address").unwrap_or(""),
        "phone1": st::str_of(r, "phone1").unwrap_or(""),
        "phone2": st::str_of(r, "phone2").unwrap_or(""),
        "phone3": st::str_of(r, "phone3").unwrap_or(""),
        "active": st::bool_of(r, "active"),
    }))
}

/// `sb_money.bank.list {all?}`: active banks by name; hidden ones too with `all`.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let all = input["all"].as_bool().unwrap_or(false);
    let rows = st::list_all(
        ctx,
        APP,
        "bank",
        (!all).then(|| json!({ "active": true })),
        &["name"],
    )
    .await?;
    Ok(Value::Array(
        rows.iter().map(bank_ui).collect::<Result<Vec<_>>>()?,
    ))
}

/// `sb_money.bank.save {id?, name, address?, phone1-3?, active?}`: add or change a bank. A bank is
/// hidden with `active: false` (never deleted); bank accounts keep the name they were made with.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let name = in_str(input, "name")
        .filter(|n| n.chars().count() <= 120)
        .ok_or_else(|| {
            field_err(
                Code::Validation,
                "name",
                "bank.name_required",
                "a bank name is needed",
            )
        })?;
    let body = json!({
        "name": name,
        "address": in_str(input, "address").unwrap_or(""),
        "phone1": in_str(input, "phone1").unwrap_or(""),
        "phone2": in_str(input, "phone2").unwrap_or(""),
        "phone3": in_str(input, "phone3").unwrap_or(""),
        "active": input["active"].as_bool().unwrap_or(true),
    });
    let saved = match in_uuid(input, "id") {
        Some(id) => {
            let cur = st::get(ctx, APP, "bank", id).await?;
            let version = st::version_of(&cur);
            st::update(ctx, APP, "bank", id, version, &st::rec(body), &[]).await?
        }
        None => st::create(ctx, APP, "bank", &st::rec(body), &[]).await?,
    };
    Ok(json!({ "id": st::id_of(&saved)? }))
}
