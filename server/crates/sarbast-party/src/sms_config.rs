//! The shop's SMS panel settings. They hold a secret key, so they live in a private file on the
//! server, outside the database: no record read, report or backup can hand the key out.
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};

use crate::smsgw_live::{Account, PROVIDERS};
use crate::util::{field_err, text};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub enabled: bool,
    pub provider: String,
    pub key: String,
    pub username: String,
    pub sender: String,
    /// IPPanel only: the phonebook recipients are added to.
    pub phonebook: String,
    /// Reminders only go out from this hour (shop time) …
    pub from_hour: i64,
    /// … up to, not including, this one.
    pub to_hour: i64,
    /// How many days ahead a debt, cheque or instalment counts as due soon.
    pub days_before: i64,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: "kavenegar".into(),
            key: String::new(),
            username: String::new(),
            sender: String::new(),
            phonebook: String::new(),
            from_hour: 9,
            to_hour: 20,
            days_before: 3,
        }
    }
}

impl Config {
    pub fn account(&self) -> Account {
        Account {
            provider: self.provider.clone(),
            key: self.key.clone(),
            username: self.username.clone(),
            sender: self.sender.clone(),
            phonebook: self.phonebook.clone(),
        }
    }

    /// Whether messages can leave through the panel.
    pub fn ready(&self) -> bool {
        self.enabled && self.account().complete()
    }
}

fn failed(e: impl std::fmt::Display) -> Error {
    Error::internal().detail(e.to_string())
}

fn path(ctx: &Ctx) -> Result<PathBuf> {
    let tenant = ctx.principal.tenant_id.ok_or_else(|| {
        Error::bad_request("tenant.required").detail("this call needs an active workspace")
    })?;
    Ok(ctx
        .resource::<sotun_core::Config>()?
        .data_dir
        .join("secrets")
        .join("sms")
        .join(format!("{tenant}.json")))
}

pub fn load(ctx: &Ctx) -> Result<Config> {
    match std::fs::read(path(ctx)?) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(failed),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Config::default()),
        Err(e) => Err(failed(e)),
    }
}

fn store(ctx: &Ctx, c: &Config) -> Result<()> {
    let file = path(ctx)?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(failed)?;
    }
    let mut open = std::fs::OpenOptions::new();
    open.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    let mut out = open.open(file).map_err(failed)?;
    std::io::Write::write_all(&mut out, &serde_json::to_vec(c).map_err(failed)?).map_err(failed)
}

/// What the screen may see: never the key, only whether there is one and its last characters.
fn view(c: &Config) -> Value {
    let tail: String = c
        .key
        .chars()
        .skip(c.key.chars().count().saturating_sub(4))
        .collect();
    let hint = if c.key.chars().count() > 8 {
        format!("••••{tail}")
    } else if c.key.is_empty() {
        String::new()
    } else {
        "••••".into()
    };
    json!({
        "enabled": c.enabled,
        "provider": c.provider,
        "username": c.username,
        "sender": c.sender,
        "phonebook": c.phonebook,
        "key_hint": hint,
        "from_hour": c.from_hour,
        "to_hour": c.to_hour,
        "days_before": c.days_before,
        "ready": c.ready(),
    })
}

/// `sb_party.sms.config` -> the settings without the key.
pub async fn get(ctx: &Ctx, _input: Value) -> Result<Value> {
    Ok(view(&load(ctx)?))
}

/// `sb_party.sms.config_save`; an empty `key` keeps the saved one, `clear_key` forgets it.
pub async fn save(ctx: &Ctx, input: Value) -> Result<Value> {
    let mut c = load(ctx)?;
    let word = |k: &str| text(&input, k).map(|v| v.trim().to_string());
    if let Some(p) = word("provider") {
        if !PROVIDERS.contains(&p.as_str()) {
            return Err(field_err("provider", "validation", "unknown SMS provider"));
        }
        // a key belongs to one panel
        if p != c.provider {
            c.key.clear();
            c.phonebook.clear();
        }
        c.provider = p;
    }
    if input["clear_key"].as_bool() == Some(true) {
        c.key.clear();
    }
    if let Some(key) = word("key").filter(|k| !k.is_empty()) {
        c.key = key;
    }
    if let Some(v) = word("username") {
        c.username = v;
    }
    if let Some(v) = word("sender") {
        c.sender = v;
    }
    if let Some(v) = word("phonebook") {
        if !v.chars().all(|d| d.is_ascii_digit()) {
            return Err(field_err("phonebook", "validation", "unknown phonebook"));
        }
        c.phonebook = v;
    }
    if [&c.key, &c.username, &c.sender, &c.phonebook]
        .iter()
        .any(|v| v.chars().count() > 300)
    {
        return Err(field_err("key", "validation", "too long"));
    }
    let number = |k: &str, now: i64, min: i64, max: i64| match input[k].as_i64() {
        None => Ok(now),
        Some(n) if (min..=max).contains(&n) => Ok(n),
        Some(_) => Err(field_err(k, "validation", "out of range")),
    };
    c.from_hour = number("from_hour", c.from_hour, 0, 23)?;
    c.to_hour = number("to_hour", c.to_hour, 1, 24)?;
    c.days_before = number("days_before", c.days_before, 0, 30)?;
    if c.to_hour <= c.from_hour {
        return Err(field_err(
            "to_hour",
            "validation",
            "the end hour must be after the start hour",
        ));
    }
    if let Some(on) = input["enabled"].as_bool() {
        c.enabled = on;
    }
    if c.enabled && !c.account().complete() {
        return Err(field_err(
            "key",
            "sms.not_configured",
            "enter the key and sender line first",
        ));
    }
    store(ctx, &c)?;
    Ok(view(&c))
}
