//! Editing the chart and the currencies: `sb_ledger.account.save`, `sb_ledger.unit.list`,
//! `sb_ledger.unit.save`.

use std::collections::HashMap;

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, FieldError, Result};
use uuid::Uuid;

use sarbast_posting::{Code, st};

use crate::accounts::{AccRow, rolled_up, sums};
use crate::util;

const APP: &str = "ledger";
const TYPES: [&str; 5] = ["asset", "liability", "equity", "income", "expense"];

fn field_err(path: &str, issue: &str, msg: &str) -> Error {
    Code::Validation
        .error()
        .detail(msg.to_string())
        .with_errors(vec![FieldError::new(path, issue, msg)])
}

fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
}

fn opt_uuid(v: &Value, k: &str) -> Result<Option<Uuid>> {
    match text(v, k) {
        "" => Ok(None),
        _ => util::uuid_field(v, k).map(Some),
    }
}

/// `sb_ledger.account.save {id?, code, name, type, parent_id?, is_group, active}`.
///
/// The type and the group flag are fixed once an account has lines or children, a system account
/// only changes its code and name, and an account with a balance cannot be hidden.
pub async fn save_account(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = opt_uuid(input, "id")?;
    let code = text(input, "code");
    let name = text(input, "name");
    let kind = text(input, "type");
    let parent = opt_uuid(input, "parent_id")?;
    let is_group = input["is_group"].as_bool().unwrap_or(false);
    let active = input["active"].as_bool().unwrap_or(true);
    if code.is_empty() || code.chars().count() > 40 {
        return Err(field_err(
            "code",
            "account.code_required",
            "a code is needed",
        ));
    }
    if name.is_empty() {
        return Err(field_err(
            "name",
            "account.name_required",
            "a name is needed",
        ));
    }
    if !TYPES.contains(&kind) {
        return Err(field_err("type", "validation", "unknown account type"));
    }

    let chart = rolled_up(&sums(ctx, None, None).await?);
    let by_id: HashMap<Uuid, &AccRow> = chart.iter().map(|r| (r.id, r)).collect();
    let old = match id {
        Some(i) => Some(*by_id.get(&i).ok_or_else(|| {
            Code::NotFound.with("account does not exist", &[("id", i.to_string())])
        })?),
        None => None,
    };
    if chart.iter().any(|r| r.code == code && Some(r.id) != id) {
        return Err(field_err(
            "code",
            "account.code_taken",
            "the code is in use",
        ));
    }
    if let Some(p) = parent {
        let fits = by_id.get(&p).is_some_and(|r| r.is_group && r.kind == kind);
        if !fits {
            return Err(field_err(
                "parent_id",
                "account.parent_invalid",
                "the parent must be a group of the same type",
            ));
        }
        // walking up from the new parent must not come back to this account
        let mut cur = Some(p);
        let mut hops = 0;
        while let Some(c) = cur {
            if Some(c) == id || hops > 64 {
                return Err(field_err(
                    "parent_id",
                    "account.parent_invalid",
                    "an account cannot sit under itself",
                ));
            }
            cur = by_id.get(&c).and_then(|r| r.parent);
            hops += 1;
        }
    }

    if let Some(old) = old {
        let used = old.debit != 0 || old.credit != 0;
        let has_children = chart.iter().any(|r| r.parent == Some(old.id));
        if old.system_key.is_some()
            && (kind != old.kind || parent != old.parent || is_group != old.is_group || !active)
        {
            return Err(field_err(
                "name",
                "account.system",
                "a system account only changes its code and name",
            ));
        }
        if (used || has_children) && (kind != old.kind || is_group != old.is_group) {
            return Err(field_err(
                "type",
                "account.in_use",
                "an account in use keeps its type",
            ));
        }
        if !active && (old.balance() != 0 || has_children) {
            return Err(field_err(
                "active",
                "account.has_balance",
                "only an empty account without children can be hidden",
            ));
        }
    }

    let rec = st::rec(json!({
        "code": code,
        "name": name,
        "type": kind,
        "parent": parent,
        "is_group": is_group,
        "active": active,
    }));
    let saved = match id {
        Some(i) => {
            let current = st::get(ctx, APP, "account", i).await?;
            let version = st::int_of(&current, "version").unwrap_or(0);
            st::update(ctx, APP, "account", i, version, &rec, &[]).await?
        }
        None => st::create(ctx, APP, "account", &rec, &[]).await?,
    };
    Ok(json!({ "id": st::id_of(&saved)? }))
}

/// `sb_ledger.unit.list`: the currencies, hidden ones included.
pub async fn units(ctx: &Ctx) -> Result<Value> {
    let base = util::base_unit(ctx).await?;
    let rows = st::list_all(
        ctx,
        APP,
        "unit",
        Some(json!({ "kind": "currency" })),
        &["code"],
    )
    .await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let code = st::str_of(r, "code").unwrap_or("");
        out.push(json!({
            "id": st::id_of(r)?,
            "code": code,
            "name": st::str_of(r, "name").unwrap_or(""),
            "scale": st::int_of(r, "scale").unwrap_or(0),
            "active": r.get("active").and_then(Value::as_bool).unwrap_or(true),
            "base": code == base,
        }));
    }
    Ok(Value::Array(out))
}

/// `sb_ledger.unit.save {id?, code, name, scale, active}`. Code and scale are fixed after the
/// currency is added (amounts are stored in its minor units); the base currency stays visible.
pub async fn save_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = opt_uuid(input, "id")?;
    let name = text(input, "name");
    let active = input["active"].as_bool().unwrap_or(true);
    if name.is_empty() {
        return Err(field_err(
            "name",
            "currency.name_required",
            "a name is needed",
        ));
    }
    let saved = match id {
        Some(i) => {
            let current = st::get(ctx, APP, "unit", i).await?;
            if st::str_of(&current, "kind") != Some("currency") {
                return Err(
                    Code::NotFound.with("currency does not exist", &[("id", i.to_string())])
                );
            }
            if !active && st::str_of(&current, "code") == Some(&util::base_unit(ctx).await?) {
                return Err(field_err(
                    "active",
                    "currency.base",
                    "the base currency cannot be hidden",
                ));
            }
            let version = st::int_of(&current, "version").unwrap_or(0);
            let patch = st::rec(json!({ "name": name, "active": active }));
            st::update(ctx, APP, "unit", i, version, &patch, &[]).await?
        }
        None => {
            let code = text(input, "code").to_ascii_uppercase();
            if !(3..=8).contains(&code.len()) || !code.bytes().all(|b| b.is_ascii_alphanumeric()) {
                return Err(field_err(
                    "code",
                    "currency.code_invalid",
                    "the code is 3 to 8 Latin letters or digits",
                ));
            }
            let scale = input["scale"].as_i64().unwrap_or(2);
            if !(0..=8).contains(&scale) {
                return Err(field_err("scale", "validation", "scale is 0 to 8"));
            }
            let rec = st::rec(json!({
                "code": code, "name": name, "kind": "currency",
                "scale": scale, "active": active,
            }));
            match st::create(ctx, APP, "unit", &rec, &[]).await {
                Ok(r) => r,
                Err(e) if st::is_duplicate(&e) => {
                    return Err(field_err(
                        "code",
                        "currency.code_taken",
                        "the code is in use",
                    ));
                }
                Err(e) => return Err(e),
            }
        }
    };
    Ok(json!({ "id": st::id_of(&saved)? }))
}
