//! Integration secrets (credit-payment company client secret and password): kept in the OS
//! keychain, never in a settings row, a list item, a log or an audit row, and never returned.
//! The UI only learns whether a slot is set and shows a mask.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};

use crate::audit;
use crate::hosted::{keys, scope};

/// The slots a client may store; the keychain provider id is the slot itself.
pub const SLOTS: &[&str] = &["credit_pay.client_secret", "credit_pay.password"];

fn slot_of(input: &Value) -> Result<&'static str> {
    let s = input.get("slot").and_then(Value::as_str).unwrap_or("");
    SLOTS.iter().copied().find(|k| *k == s).ok_or_else(|| {
        Error::new(422, "secret.unknown_slot").detail("That secret slot does not exist.")
    })
}

fn keychain_error(e: sarbast_agent::KeyError) -> Error {
    let sarbast_agent::KeyError::Unavailable(m) = e;
    Error::new(503, "secret.keychain_unavailable").detail(format!(
        "The OS keychain is not available here ({m}); the secret was not stored."
    ))
}

fn state(ctx: &Ctx) -> Value {
    let scope = scope(ctx);
    let k = keys();
    let mut m = serde_json::Map::new();
    for s in SLOTS {
        m.insert(
            (*s).to_string(),
            json!(k.get(&scope, s).is_some()),
        );
    }
    Value::Object(m)
}

/// `sb_assist.secrets.status`: which slots hold a value (never the value).
pub async fn status(ctx: &Ctx) -> Result<Value> {
    Ok(json!({ "slots": state(ctx) }))
}

/// `sb_assist.secrets.set`: store one secret. An empty value removes it.
pub async fn set(ctx: &Ctx, input: &Value) -> Result<Value> {
    let slot = slot_of(input)?;
    let value = input
        .get("value")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if value.len() > 512 || value.chars().any(|c| c.is_control()) {
        return Err(Error::new(422, "secret.bad_value")
            .detail("The value looks wrong: up to 512 characters, no control characters."));
    }
    let scope = scope(ctx);
    if value.is_empty() {
        keys().delete(&scope, slot).map_err(keychain_error)?;
    } else {
        keys().set(&scope, slot, value).map_err(keychain_error)?;
    }
    audit::event(
        ctx,
        "",
        "settings",
        "sb_assist.secrets.set",
        None,
        json!({ "slot": slot, "cleared": value.is_empty() }),
    )
    .await?;
    Ok(json!({ "slots": state(ctx) }))
}
