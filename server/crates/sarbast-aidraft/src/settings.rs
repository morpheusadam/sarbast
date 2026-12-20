//! The `ai.*` settings: stored as rows of `aidraft.ai_setting`, defaults when absent.

use sarbast_posting::{Code, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::audit;

pub const ALLOW_CONFIRM: &str = "ai.allow_confirm";
pub const MAX_CONFIRM_MINOR: &str = "ai.max_confirm_minor";
pub const ALLOWED_KINDS: &str = "ai.allowed_kinds";
const KINDS: [&str; 5] = ["receipt", "payment", "expense", "invoice", "gold_voucher"];

/// The settings in force.
pub struct Settings {
    pub allow_confirm: bool,
    pub max_confirm_minor: i128,
    pub allowed_kinds: Vec<String>,
}

fn invalid(field: &str, msg: &str) -> sotun_types::Error {
    Code::Validation.with(msg, &[("field", field.to_string())])
}

pub fn minor(v: &Value) -> Option<i128> {
    match v {
        Value::Number(n) if n.is_i64() || n.is_u64() => n.as_i64().map(i128::from),
        Value::String(s) if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) => {
            s.parse().ok()
        }
        _ => None,
    }
}

async fn rows(ctx: &Ctx) -> Result<Vec<sotun_store::Record>> {
    st::list_all(ctx, "aidraft", "ai_setting", None, &[]).await
}

/// Read the settings (defaults: confirm OFF, no amount, receipt/payment/expense).
pub async fn load(ctx: &Ctx) -> Result<Settings> {
    let mut s = Settings {
        allow_confirm: false,
        max_confirm_minor: 0,
        allowed_kinds: vec!["receipt".into(), "payment".into(), "expense".into()],
    };
    for r in rows(ctx).await? {
        let v = r.get("value").cloned().unwrap_or(Value::Null);
        match st::str_of(&r, "key") {
            Some(ALLOW_CONFIRM) => s.allow_confirm = v.as_bool().unwrap_or(false),
            Some(MAX_CONFIRM_MINOR) => s.max_confirm_minor = minor(&v).unwrap_or(0),
            Some(ALLOWED_KINDS) => {
                if let Some(a) = v.as_array() {
                    s.allowed_kinds = a
                        .iter()
                        .filter_map(|x| x.as_str().map(String::from))
                        .collect();
                }
            }
            _ => {}
        }
    }
    Ok(s)
}

fn view(s: &Settings) -> Value {
    json!({
        ALLOW_CONFIRM: s.allow_confirm,
        MAX_CONFIRM_MINOR: s.max_confirm_minor.to_string(),
        ALLOWED_KINDS: s.allowed_kinds,
    })
}

/// `sb_assist.settings.get`.
pub async fn get(ctx: &Ctx) -> Result<Value> {
    Ok(json!({ "settings": view(&load(ctx).await?) }))
}

/// `sb_assist.settings.save`: change any of the three keys.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let map = input
        .get("settings")
        .and_then(Value::as_object)
        .ok_or_else(|| invalid("settings", "`settings` must be an object"))?;
    let mut changes: Vec<(String, Value)> = vec![];
    for (k, v) in map {
        let stored = match k.as_str() {
            ALLOW_CONFIRM => {
                if !v.is_boolean() {
                    return Err(invalid(k, "must be true or false"));
                }
                v.clone()
            }
            MAX_CONFIRM_MINOR => {
                let n =
                    minor(v).ok_or_else(|| invalid(k, "must be a whole number of minor units"))?;
                json!(n.to_string())
            }
            ALLOWED_KINDS => {
                let a = v
                    .as_array()
                    .ok_or_else(|| invalid(k, "must be a list of kinds"))?;
                for x in a {
                    if !x.as_str().is_some_and(|s| KINDS.contains(&s)) {
                        return Err(invalid(k, "unknown draft kind"));
                    }
                }
                v.clone()
            }
            _ => return Err(invalid(k, "unknown ai.* setting")),
        };
        changes.push((k.clone(), stored));
    }
    for (k, v) in &changes {
        match st::find_one(ctx, "aidraft", "ai_setting", json!({ "key": k })).await? {
            Some(r) => {
                st::update(
                    ctx,
                    "aidraft",
                    "ai_setting",
                    st::id_of(&r)?,
                    st::version_of(&r),
                    &st::rec(json!({ "value": v })),
                    &[],
                )
                .await?;
            }
            None => {
                st::create(
                    ctx,
                    "aidraft",
                    "ai_setting",
                    &st::rec(json!({ "key": k, "value": v })),
                    &[],
                )
                .await?;
            }
        }
        audit::event(
            ctx,
            "",
            "settings",
            "sb_assist.settings.save",
            None,
            json!({ "key": k, "value": v }),
        )
        .await?;
    }
    get(ctx).await
}
