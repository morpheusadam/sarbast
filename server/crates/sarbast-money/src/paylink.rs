//! Card terminals (POS) and buy-now-pay-later services behind one provider interface
//! (TP-021, TP-067, TP-023, TP-041, TP-290). No network and no keys live here: `manual` waits for
//! the operator to enter what the terminal or the service showed, `mock` answers by a fixed rule
//! for tests and demos. A real adapter for SnappPay, DigiPay or Tara plugs in by implementing
//! `PayProvider`; until one exists those codes fall back to `manual`.

use sarbast_posting::{Code, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::*;
use crate::payments;

/// What a provider says about a request.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// Waiting for the operator or the service.
    Pending,
    Approved {
        tracking: String,
    },
    Declined {
        reason: String,
    },
}

/// What a provider is asked to take.
pub struct PayRequest {
    pub amount_minor: i128,
    pub device: String,
}

/// The adapter interface. Implementations must not block on the network inside tests.
pub trait PayProvider {
    fn request(&self, req: &PayRequest) -> Outcome;
}

/// The operator confirms by hand.
pub struct Manual;
impl PayProvider for Manual {
    fn request(&self, _req: &PayRequest) -> Outcome {
        Outcome::Pending
    }
}

/// Deterministic stand-in: declines amounts ending in 999 minor units, approves the rest.
pub struct Mock;
impl PayProvider for Mock {
    fn request(&self, req: &PayRequest) -> Outcome {
        if req.amount_minor % 1000 == 999 {
            Outcome::Declined {
                reason: "mock decline".into(),
            }
        } else {
            Outcome::Approved {
                tracking: format!("MOCK-{}", req.amount_minor),
            }
        }
    }
}

/// Adapter codes a provider row may name. The ones past `mock` are brands that run as `manual`
/// until their adapter is written.
pub const ADAPTERS: [&str; 6] = [
    "manual",
    "mock",
    "pos_generic",
    "snappay",
    "digipay",
    "tara",
];

fn adapter_for(code: &str) -> Box<dyn PayProvider> {
    match code {
        "mock" => Box::new(Mock),
        _ => Box::new(Manual),
    }
}

fn bad(path: &str, msg: &str) -> sotun_types::Error {
    field_err(Code::Validation, path, "validation", msg)
}

fn provider_ui(r: &Record) -> Result<Value> {
    Ok(json!({
        "id": st::id_of(r)?,
        "code": st::str_of(r, "code").unwrap_or(""),
        "label": st::str_of(r, "label").unwrap_or(""),
        "kind": st::str_of(r, "kind").unwrap_or("pos"),
        "adapter": st::str_of(r, "adapter").unwrap_or("manual"),
        "cash_account_id": st::uuid_of(r, "cash_account"),
        "device": st::str_of(r, "device").unwrap_or(""),
        "fee_bp": st::int_of(r, "fee_bp").unwrap_or(0),
        "active": st::bool_of(r, "active"),
        "note": st::str_of(r, "note").unwrap_or(""),
    }))
}

async fn unit_code(ctx: &Ctx, r: &Record) -> String {
    match st::uuid_of(r, "unit") {
        Some(u) => Units::default().code(ctx, u).await.unwrap_or_default(),
        None => String::new(),
    }
}

async fn txn_ui(ctx: &Ctx, r: &Record) -> Result<Value> {
    let unit = unit_code(ctx, r).await;
    Ok(json!({
        "id": st::id_of(r)?,
        "provider_id": st::uuid_of(r, "provider"),
        "kind": st::str_of(r, "kind").unwrap_or("pos"),
        "party_id": st::uuid_of(r, "party"),
        "date": st::str_of(r, "date").unwrap_or(""),
        "amount": money(&unit, st::minor_of(r, "amount_minor")),
        "fee": money(&unit, st::minor_of(r, "fee_minor")),
        "state": st::str_of(r, "state").unwrap_or("pending"),
        "tracking_code": st::str_of(r, "tracking_code").unwrap_or(""),
        "slip_ref": st::str_of(r, "slip_ref").unwrap_or(""),
        "device": st::str_of(r, "device").unwrap_or(""),
        "reason": st::str_of(r, "reason").unwrap_or(""),
        "payment_id": st::uuid_of(r, "payment"),
        "note": st::str_of(r, "note").unwrap_or(""),
    }))
}

/// `sb_money.paylink.providers` `{kind?}`: the configured terminals and services.
pub async fn providers(ctx: &Ctx, input: &Value) -> Result<Value> {
    let filter = in_str(input, "kind")
        .filter(|k| *k == "pos" || *k == "credit")
        .map(|k| json!({ "kind": { "eq": k } }));
    let rows = st::list_all(ctx, APP, "pay_provider", filter, &["code"]).await?;
    Ok(Value::Array(
        rows.iter().map(provider_ui).collect::<Result<Vec<_>>>()?,
    ))
}

/// `sb_money.paylink.provider_save` `{id?, code, label, kind, adapter, cash_account_id, device?,
/// fee_bp?, active?, note?}`: add or change a provider.
pub async fn provider_save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let code = in_str(input, "code")
        .map(str::trim)
        .filter(|c| !c.is_empty() && c.chars().count() <= 40);
    let code = code.ok_or_else(|| bad("code", "give a short code"))?;
    let label = in_str(input, "label")
        .map(str::trim)
        .filter(|c| !c.is_empty() && c.chars().count() <= 120);
    let label = label.ok_or_else(|| bad("label", "give a name"))?;
    let kind = in_str(input, "kind").filter(|k| *k == "pos" || *k == "credit");
    let kind = kind.ok_or_else(|| bad("kind", "kind must be pos or credit"))?;
    let adapter = in_str(input, "adapter").unwrap_or("manual");
    if !ADAPTERS.contains(&adapter) {
        return Err(bad("adapter", "unknown adapter"));
    }
    let fee_bp = in_minor(input, "fee_bp").unwrap_or(0);
    if !(0..=10_000).contains(&fee_bp) {
        return Err(bad("fee_bp", "0 to 10000 basis points"));
    }
    let acc = cash_acc(ctx, in_uuid(input, "cash_account_id"), "cash_account_id").await?;
    let body = json!({
        "code": code,
        "label": label,
        "kind": kind,
        "adapter": adapter,
        "cash_account": acc.id.to_string(),
        "device": in_str(input, "device").unwrap_or(""),
        "fee_bp": i64::try_from(fee_bp).unwrap_or(0),
        "active": input.get("active").and_then(Value::as_bool).unwrap_or(true),
        "note": in_str(input, "note").unwrap_or(""),
    });
    let saved = match in_uuid(input, "id") {
        Some(id) => {
            let cur = st::get(ctx, APP, "pay_provider", id).await?;
            st::update(
                ctx,
                APP,
                "pay_provider",
                id,
                st::version_of(&cur),
                &st::rec(body),
                &[],
            )
            .await?
        }
        None => st::create(ctx, APP, "pay_provider", &st::rec(body), &[]).await?,
    };
    provider_ui(&saved)
}

async fn txn_get(ctx: &Ctx, input: &Value) -> Result<(Uuid, Record)> {
    let id = in_uuid(input, "id").ok_or_else(|| bad("id", "an id is required"))?;
    Ok((id, st::get(ctx, APP, "pay_txn", id).await?))
}

/// `sb_money.paylink.start` `{provider_id, amount_minor, unit?, party_id?, date?, device?, note?}`: asks the
/// provider to take an amount. The answer is pending (manual), approved or declined (mock).
pub async fn start(ctx: &Ctx, input: &Value) -> Result<Value> {
    let pid =
        in_uuid(input, "provider_id").ok_or_else(|| bad("provider_id", "choose a provider"))?;
    let provider = st::get(ctx, APP, "pay_provider", pid).await?;
    if !st::bool_of(&provider, "active") {
        return Err(bad("provider_id", "this provider is switched off"));
    }
    let amount = in_minor(input, "amount_minor")
        .filter(|a| *a > 0)
        .ok_or_else(|| bad("amount_minor", "give an amount above zero"))?;
    let date = in_date(ctx, input, "date").await?;
    if let Some(party) = in_uuid(input, "party_id") {
        st::get(ctx, "party", "party", party).await?;
    }
    let acc = cash_acc(ctx, st::uuid_of(&provider, "cash_account"), "provider_id").await?;
    check_unit(input, &acc, "unit")?;
    let device = in_str(input, "device")
        .filter(|d| !d.is_empty())
        .or_else(|| st::str_of(&provider, "device"))
        .unwrap_or("")
        .to_string();
    let fee = amount * i128::from(st::int_of(&provider, "fee_bp").unwrap_or(0)) / 10_000;
    let outcome =
        adapter_for(st::str_of(&provider, "adapter").unwrap_or("manual")).request(&PayRequest {
            amount_minor: amount,
            device: device.clone(),
        });
    let (state, tracking, reason) = match outcome {
        Outcome::Pending => ("pending", String::new(), String::new()),
        Outcome::Approved { tracking } => ("approved", tracking, String::new()),
        Outcome::Declined { reason } => ("declined", String::new(), reason),
    };
    let rec = st::rec(json!({
        "provider": pid.to_string(),
        "kind": st::str_of(&provider, "kind").unwrap_or("pos"),
        "party": in_uuid(input, "party_id").map(|u| u.to_string()),
        "date": date,
        "unit": acc.unit_id.map(|u| u.to_string()),
        "amount_minor": st::minor_json(amount),
        "fee_minor": st::minor_json(fee),
        "state": state,
        "tracking_code": tracking,
        "device": device,
        "reason": reason,
        "note": in_str(input, "note").unwrap_or(""),
    }));
    let made = st::create(ctx, APP, "pay_txn", &rec, &[]).await?;
    txn_ui(ctx, &made).await
}

/// `sb_money.paylink.settle` `{id, outcome: approved|declined|cancelled, tracking_code?, slip_ref?,
/// reason?, post?, party_id?}`: the operator's answer for a pending attempt. An approved attempt
/// needs the tracking code; with `post` and a party it posts a card receipt into the provider's
/// settlement account.
pub async fn settle(ctx: &Ctx, input: &Value) -> Result<Value> {
    let (id, cur) = txn_get(ctx, input).await?;
    if st::str_of(&cur, "state") != Some("pending") {
        return Err(bad("id", "this attempt is already closed"));
    }
    let outcome = in_str(input, "outcome").unwrap_or("");
    let mut patch = json!({ "state": outcome });
    match outcome {
        "approved" => {
            let code = in_str(input, "tracking_code")
                .map(str::trim)
                .filter(|c| !c.is_empty() && c.chars().count() <= 80);
            patch["tracking_code"] =
                json!(code.ok_or_else(|| bad("tracking_code", "enter the tracking code"))?);
            patch["slip_ref"] = json!(in_str(input, "slip_ref").unwrap_or(""));
        }
        "declined" | "cancelled" => {
            patch["reason"] = json!(in_str(input, "reason").unwrap_or(""));
        }
        _ => {
            return Err(bad(
                "outcome",
                "outcome must be approved, declined or cancelled",
            ));
        }
    }
    let post = input.get("post").and_then(Value::as_bool).unwrap_or(false);
    if outcome == "approved" && post {
        let party = in_uuid(input, "party_id").or_else(|| st::uuid_of(&cur, "party"));
        let party = party.ok_or_else(|| bad("party_id", "choose the party who paid"))?;
        let provider = st::get(
            ctx,
            APP,
            "pay_provider",
            st::uuid_of(&cur, "provider").unwrap_or_default(),
        )
        .await?;
        let receipt = payments::save(
            ctx,
            &json!({
                "kind": "receipt",
                "party_id": party.to_string(),
                "account_id": st::uuid_of(&provider, "cash_account").map(|u| u.to_string()),
                "date": st::str_of(&cur, "date").unwrap_or(""),
                "amount_minor": st::minor_of(&cur, "amount_minor").to_string(),
                "method": "card",
                "reference": patch["tracking_code"],
                "memo": st::str_of(&provider, "label").unwrap_or(""),
            }),
        )
        .await?;
        patch["payment"] = receipt["id"].clone();
        patch["party"] = json!(party.to_string());
    }
    let saved = st::update(
        ctx,
        APP,
        "pay_txn",
        id,
        st::version_of(&cur),
        &st::rec(patch),
        &[],
    )
    .await?;
    txn_ui(ctx, &saved).await
}

/// `sb_money.paylink.list` `{kind?, state?}`: attempts, newest first (the tracking list of TP-067).
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let mut filter = serde_json::Map::new();
    if let Some(k) = in_str(input, "kind").filter(|k| *k == "pos" || *k == "credit") {
        filter.insert("kind".into(), json!({ "eq": k }));
    }
    if let Some(s) = in_str(input, "state")
        .filter(|s| ["pending", "approved", "declined", "cancelled"].contains(s))
    {
        filter.insert("state".into(), json!({ "eq": s }));
    }
    let f = if filter.is_empty() {
        None
    } else {
        Some(Value::Object(filter))
    };
    let rows = st::list_all(ctx, APP, "pay_txn", f, &["-date", "-created_at"]).await?;
    let mut out = Vec::new();
    for r in &rows {
        out.push(txn_ui(ctx, r).await?);
    }
    Ok(Value::Array(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mock_declines_amounts_ending_in_999_and_manual_waits() {
        let r = |a| PayRequest {
            amount_minor: a,
            device: String::new(),
        };
        assert_eq!(
            Mock.request(&r(5000)),
            Outcome::Approved {
                tracking: "MOCK-5000".into()
            }
        );
        assert!(matches!(Mock.request(&r(4999)), Outcome::Declined { .. }));
        assert_eq!(Manual.request(&r(5000)), Outcome::Pending);
        assert_eq!(adapter_for("snappay").request(&r(1)), Outcome::Pending);
    }
}
