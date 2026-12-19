//! Adding and editing cash boxes and bank accounts (`sb_money.account.save`).

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use sarbast_posting::{Code, st};

use crate::common::{APP, acc_balance, base_unit, cash_acc, field_err, in_str, in_uuid};

/// Copies the optional bank, open date and hide-in-vouchers inputs into `body` (only those given).
fn extras(input: &Value, body: &mut Value) -> Result<()> {
    if input.get("bank").is_some() {
        body["bank"] = json!(in_str(input, "bank").unwrap_or(""));
    }
    if let Some(d) = in_str(input, "open_date") {
        let d = sarbast_posting::posting::check_date(d)
            .map_err(|_| field_err(Code::Validation, "open_date", "validation", "bad date"))?;
        body["open_date"] = json!(d);
    }
    if let Some(h) = input.get("hide_in_vouchers").and_then(Value::as_bool) {
        body["hide_in_vouchers"] = json!(h);
    }
    Ok(())
}

/// `sb_money.account.save {id?, name, kind, account_no?, branch?, bank?, open_date?, hide_in_vouchers?, unit_id?, active?}`.
///
/// A new account gets its own asset account in the chart, next to the system cash or bank account.
/// Kind and currency are fixed afterwards, and an account holding money cannot be hidden.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let name = in_str(input, "name").ok_or_else(|| {
        field_err(
            Code::Validation,
            "name",
            "account.name_required",
            "a name is needed",
        )
    })?;
    let account_no = in_str(input, "account_no").unwrap_or("");
    let branch = in_str(input, "branch").unwrap_or("");
    let active = input["active"].as_bool().unwrap_or(true);

    if let Some(id) = in_uuid(input, "id") {
        let current = st::get(ctx, APP, "cash_account", id).await?;
        if !active {
            let acc = cash_acc(ctx, Some(id), "id").await?;
            if acc_balance(ctx, &acc).await? != 0 {
                return Err(field_err(
                    Code::Validation,
                    "active",
                    "account.has_balance",
                    "the account still holds money",
                ));
            }
        }
        let version = st::int_of(&current, "version").unwrap_or(0);
        let mut patch =
            json!({ "name": name, "account_no": account_no, "branch": branch, "active": active });
        extras(input, &mut patch)?;
        let patch = st::rec(patch);
        st::update(ctx, APP, "cash_account", id, version, &patch, &[]).await?;
        // the chart line made for this account carries the same name
        if let Some(ledger) = st::uuid_of(&current, "account") {
            let line = st::get(ctx, "ledger", "account", ledger).await?;
            if st::str_of(&line, "system_key").is_none() {
                let version = st::int_of(&line, "version").unwrap_or(0);
                let patch = st::rec(json!({ "name": name }));
                st::update(ctx, "ledger", "account", ledger, version, &patch, &[]).await?;
            }
        }
        return Ok(json!({ "id": id }));
    }

    let kind = in_str(input, "kind").unwrap_or("cash");
    if kind != "cash" && kind != "bank" {
        return Err(field_err(
            Code::Validation,
            "kind",
            "validation",
            "cash or bank",
        ));
    }
    let unit = match in_uuid(input, "unit_id") {
        Some(u) => Some(u),
        None => base_unit(ctx).await?,
    };

    // place the chart line beside the system cash / bank account
    let chart = st::list_all(ctx, "ledger", "account", None, &["code"]).await?;
    let parent = chart
        .iter()
        .find(|r| st::str_of(r, "system_key") == Some(kind))
        .and_then(|r| st::uuid_of(r, "parent"));
    let prefix = if kind == "cash" { "11" } else { "12" };
    let taken: Vec<&str> = chart.iter().filter_map(|r| st::str_of(r, "code")).collect();
    let code = (1..)
        .map(|n| format!("{prefix}{n:02}"))
        .find(|c| !taken.contains(&c.as_str()))
        .unwrap_or_default();
    let line = st::create(
        ctx,
        "ledger",
        "account",
        &st::rec(json!({
            "code": code, "name": name, "type": "asset", "parent": parent,
            "is_group": false, "active": true,
        })),
        &[],
    )
    .await?;
    let mut rec = json!({
        "code": code, "name": name, "kind": kind, "unit": unit,
        "account": st::id_of(&line)?, "account_no": account_no, "branch": branch, "active": true,
    });
    extras(input, &mut rec)?;
    let rec = st::rec(rec);
    let saved = st::create(ctx, APP, "cash_account", &rec, &[]).await?;
    Ok(json!({ "id": st::id_of(&saved)? }))
}
