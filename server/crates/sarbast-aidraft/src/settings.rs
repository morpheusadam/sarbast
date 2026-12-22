//! The `ai.*` settings: stored as rows of `aidraft.ai_setting`, defaults when absent.

use sarbast_posting::{Code, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::audit;
use crate::hosted::Hosted;

pub const ALLOW_CONFIRM: &str = "ai.allow_confirm";
pub const MAX_CONFIRM_MINOR: &str = "ai.max_confirm_minor";
pub const ALLOWED_KINDS: &str = "ai.allowed_kinds";
pub const PROVIDER: &str = "ai.provider";
pub const MODEL: &str = "ai.model";
pub const BASE_URL: &str = "ai.base_url";
pub const EGRESS_ACK: &str = "ai.egress_ack";
pub const DAILY_TOKEN_CAP: &str = "ai.daily_token_cap";
pub const RETENTION_DAYS: &str = "ai.retention_days";
/// JSON: failover chain, per-provider switch + consent + model, redact_names. Never a key.
pub const HOSTED: &str = "ai.hosted";
const PROVIDERS: [&str; 5] = ["none", "fake", "ollama", "openai_compat", "router"];
const KINDS: [&str; 5] = ["receipt", "payment", "expense", "invoice", "gold_voucher"];

/// The settings in force.
pub struct Settings {
    pub allow_confirm: bool,
    pub max_confirm_minor: i128,
    pub allowed_kinds: Vec<String>,
    /// none (default: setup card), fake (tests and demos), ollama, openai_compat, router
    pub provider: String,
    pub model: String,
    pub base_url: String,
    pub egress_ack: bool,
    pub daily_token_cap: u64,
    pub retention_days: u32,
    pub hosted: Hosted,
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
        provider: "none".into(),
        model: String::new(),
        base_url: String::new(),
        egress_ack: false,
        daily_token_cap: 0,
        retention_days: 30,
        hosted: Hosted::default(),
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
            Some(PROVIDER) => s.provider = v.as_str().unwrap_or("none").into(),
            Some(MODEL) => s.model = v.as_str().unwrap_or("").into(),
            Some(BASE_URL) => s.base_url = v.as_str().unwrap_or("").into(),
            Some(EGRESS_ACK) => s.egress_ack = v.as_bool().unwrap_or(false),
            Some(DAILY_TOKEN_CAP) => s.daily_token_cap = minor(&v).unwrap_or(0) as u64,
            Some(RETENTION_DAYS) => s.retention_days = minor(&v).unwrap_or(30) as u32,
            Some(HOSTED) => s.hosted = Hosted::from_value(&v),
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
        PROVIDER: s.provider,
        MODEL: s.model,
        BASE_URL: s.base_url,
        EGRESS_ACK: s.egress_ack,
        DAILY_TOKEN_CAP: s.daily_token_cap.to_string(),
        RETENTION_DAYS: s.retention_days,
        HOSTED: s.hosted.to_value(),
        "ai.egress_warning": sarbast_agent::openai::egress_warning(&s.base_url),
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
            PROVIDER => match v.as_str() {
                Some(x) if PROVIDERS.contains(&x) => v.clone(),
                _ => {
                    return Err(invalid(
                        k,
                        "provider must be none, fake, ollama, openai_compat or router",
                    ));
                }
            },
            MODEL | BASE_URL => match v.as_str() {
                Some(x) if x.len() <= 200 => {
                    if k == BASE_URL {
                        sarbast_agent::openai::validate_base_url(x).map_err(|m| invalid(k, m))?;
                    }
                    v.clone()
                }
                _ => return Err(invalid(k, "must be text up to 200 characters")),
            },
            EGRESS_ACK => {
                if !v.is_boolean() {
                    return Err(invalid(k, "must be true or false"));
                }
                v.clone()
            }
            HOSTED => Hosted::parse(v).map_err(|m| invalid(k, &m))?.to_value(),
            DAILY_TOKEN_CAP | RETENTION_DAYS => {
                let n = minor(v).ok_or_else(|| invalid(k, "must be a whole number"))?;
                if k == RETENTION_DAYS && !(1..=3650).contains(&n) {
                    return Err(invalid(k, "retention is 1 to 3650 days"));
                }
                json!(n.to_string())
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
