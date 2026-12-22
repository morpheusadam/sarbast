//! Hosted LLM providers for the assistant (task A7).
//!
//! The `ai.hosted` setting holds the ordered failover chain and, per provider, the tenant's
//! switch, the egress consent and an optional model id. It never holds a key. Keys live in the OS
//! keychain or in `<NAME>_API_KEY` / `<NAME>_API_KEY_FILE` environment variables (see
//! `sarbast_agent::keys`). Every hosted provider is OFF until the user turns it on and accepts
//! the warning that data leaves this machine; a provider without a key is skipped, so a paid
//! provider is never used by accident.

use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock, RwLock};
use std::time::Instant;

use sarbast_agent::anthropic::{AnthropicConfig, AnthropicProvider};
use sarbast_agent::gemini::{GeminiConfig, GeminiProvider};
use sarbast_agent::http::{HttpTransport, ReqwestTransport};
use sarbast_agent::ollama::{OllamaConfig, OllamaProvider};
use sarbast_agent::openai::is_local_base;
use sarbast_agent::openai::OpenAiCompatProvider;
use sarbast_agent::presets::is_chain_id;
use sarbast_agent::{
    CooldownBoard, KeyError, Keys, LlmProvider, Message, RedactingProvider, Redactor, RouterEntry,
    RouterProvider, Secret, Wire, preset,
};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};

use crate::audit;
use crate::settings::{self, Settings};

/// The order a fresh tenant sees: free hosted tiers first, then the local model, then paid.
pub const DEFAULT_ORDER: &[&str] = &[
    "gemini",
    "openrouter",
    "groq",
    "cerebras",
    "github",
    "gemini_openai",
    "ollama",
    "anthropic",
    "openai",
    "mistral",
    "deepseek",
];

const LOCAL: &str = "ollama";
/// Key-store id of the tenant's own key for the generic OpenAI-compatible endpoint.
pub const OPENAI_COMPAT_KEY: &str = "openai_compat";

/// What the tenant chose for one provider.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Slot {
    pub enabled: bool,
    pub egress_ack: bool,
    pub model: String,
}

/// The `ai.hosted` setting.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hosted {
    /// Every known provider id, in failover order.
    pub chain: Vec<String>,
    pub slots: BTreeMap<String, Slot>,
    /// Send stable placeholders instead of party names; restore them locally.
    pub redact_names: bool,
}

impl Default for Hosted {
    fn default() -> Self {
        Self {
            chain: DEFAULT_ORDER.iter().map(|s| s.to_string()).collect(),
            slots: BTreeMap::new(),
            redact_names: false,
        }
    }
}

fn bad(msg: &str) -> String {
    msg.to_string()
}

impl Hosted {
    /// Lenient read of a stored value (it was validated when saved).
    pub fn from_value(v: &Value) -> Self {
        Self::parse(v).unwrap_or_default()
    }

    /// Strict parse used by `settings.save`. Returns a plain-language error.
    pub fn parse(v: &Value) -> std::result::Result<Self, String> {
        let obj = v
            .as_object()
            .ok_or_else(|| bad("ai.hosted must be an object"))?;
        let mut out = Self::default();
        for k in obj.keys() {
            if !["chain", "providers", "redact_names"].contains(&k.as_str()) {
                return Err(format!("unknown ai.hosted field `{k}`"));
            }
        }
        if let Some(c) = obj.get("chain") {
            let a = c
                .as_array()
                .ok_or_else(|| bad("chain must be a list of provider ids"))?;
            let mut chain: Vec<String> = vec![];
            for x in a {
                let id = x
                    .as_str()
                    .filter(|s| is_chain_id(s))
                    .ok_or_else(|| bad("chain has an unknown provider id"))?;
                if chain.iter().any(|y| y == id) {
                    return Err(bad("chain lists a provider twice"));
                }
                chain.push(id.to_string());
            }
            // keep every provider visible: ids the caller left out go to the end
            for id in DEFAULT_ORDER {
                if !chain.iter().any(|y| y == id) {
                    chain.push((*id).to_string());
                }
            }
            out.chain = chain;
        }
        if let Some(p) = obj.get("providers") {
            let m = p
                .as_object()
                .ok_or_else(|| bad("providers must be an object"))?;
            for (id, s) in m {
                if !is_chain_id(id) {
                    return Err(format!("unknown provider `{id}`"));
                }
                let so = s
                    .as_object()
                    .ok_or_else(|| bad("a provider entry must be an object"))?;
                for k in so.keys() {
                    if !["enabled", "egress_ack", "model"].contains(&k.as_str()) {
                        return Err(format!("unknown provider field `{k}`"));
                    }
                }
                let flag = |k: &str| -> std::result::Result<bool, String> {
                    match so.get(k) {
                        None => Ok(false),
                        Some(Value::Bool(b)) => Ok(*b),
                        _ => Err(format!("`{k}` must be true or false")),
                    }
                };
                let slot = Slot {
                    enabled: flag("enabled")?,
                    egress_ack: flag("egress_ack")?,
                    model: match so.get("model") {
                        None => String::new(),
                        Some(Value::String(m))
                            if m.len() <= 120 && !m.chars().any(char::is_control) =>
                        {
                            m.trim().to_string()
                        }
                        _ => return Err(bad("model must be short plain text")),
                    },
                };
                if slot.enabled && id != LOCAL && !slot.egress_ack {
                    return Err(bad(
                        "accept the data-leaves-this-machine warning before enabling a hosted provider",
                    ));
                }
                out.slots.insert(id.clone(), slot);
            }
        }
        match obj.get("redact_names") {
            None => {}
            Some(Value::Bool(b)) => out.redact_names = *b,
            _ => return Err(bad("redact_names must be true or false")),
        }
        Ok(out)
    }

    /// The JSON stored in the `ai.hosted` row (no secrets).
    pub fn to_value(&self) -> Value {
        let providers: serde_json::Map<String, Value> = self
            .slots
            .iter()
            .map(|(id, s)| {
                (
                    id.clone(),
                    json!({ "enabled": s.enabled, "egress_ack": s.egress_ack, "model": s.model }),
                )
            })
            .collect();
        json!({ "chain": self.chain, "providers": providers, "redact_names": self.redact_names })
    }

    pub fn slot(&self, id: &str) -> Slot {
        self.slots.get(id).cloned().unwrap_or_default()
    }
}

// ---- process-wide hooks (production defaults; tests replace them) ----

static KEYS: RwLock<Option<Arc<Keys>>> = RwLock::new(None);
static HTTP: RwLock<Option<Arc<dyn HttpTransport>>> = RwLock::new(None);
static BOARD: OnceLock<Arc<CooldownBoard>> = OnceLock::new();

/// The key store in force (OS keychain + environment unless a test installed another).
pub fn keys() -> Arc<Keys> {
    if let Some(k) = KEYS.read().unwrap_or_else(|e| e.into_inner()).as_ref() {
        return k.clone();
    }
    let mut w = KEYS.write().unwrap_or_else(|e| e.into_inner());
    w.get_or_insert_with(|| Arc::new(Keys::system())).clone()
}

/// The HTTP layer in force (real reqwest unless a test installed a fixture replay).
pub fn transport() -> Arc<dyn HttpTransport> {
    if let Some(t) = HTTP.read().unwrap_or_else(|e| e.into_inner()).as_ref() {
        return t.clone();
    }
    Arc::new(ReqwestTransport::default())
}

/// The per-provider cooldowns shared by every request of this process.
pub fn board() -> Arc<CooldownBoard> {
    BOARD.get_or_init(|| Arc::new(CooldownBoard::new())).clone()
}

/// Tests only: replace the key store and the HTTP layer (no network, no real keys).
pub fn install_test_hooks(k: Keys, http: Arc<dyn HttpTransport>) {
    *KEYS.write().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(k));
    *HTTP.write().unwrap_or_else(|e| e.into_inner()) = Some(http);
}

/// Where this tenant's keys live: its id, or `default` for a single-tenant setup.
pub fn scope(ctx: &Ctx) -> String {
    ctx.principal
        .tenant_id
        .map(|t| t.to_string())
        .unwrap_or_else(|| "default".into())
}

// ---- building providers ----

fn make(
    id: &str,
    model: &str,
    key: Option<Secret>,
    ollama_base: &str,
    egress_ack: bool,
) -> Option<Arc<dyn LlmProvider>> {
    if id == LOCAL {
        // A remote Ollama URL is a hosted endpoint whatever the provider is called: it needs the
        // same egress acknowledgement as any other hosted host.
        if !is_local_base(ollama_base) && !egress_ack {
            return None;
        }
        let mut c = OllamaConfig::new(if model.is_empty() { "qwen3:8b" } else { model });
        if !ollama_base.is_empty() {
            c.base_url = ollama_base.to_string();
        }
        return Some(Arc::new(OllamaProvider::with_transport(c, transport())));
    }
    let p = preset(id)?;
    let key = key?;
    let model = if model.is_empty() {
        p.default_model
    } else {
        model
    };
    match p.wire {
        Wire::Gemini => Some(Arc::new(GeminiProvider::with_transport(
            GeminiConfig::new(model, key),
            transport(),
        ))),
        Wire::Anthropic => Some(Arc::new(AnthropicProvider::with_transport(
            AnthropicConfig::new(model, key),
            transport(),
        ))),
        Wire::OpenAiCompat => {
            let cfg = p.openai_config(model, key)?;
            OpenAiCompatProvider::with_transport(cfg, transport())
                .ok()
                .map(|x| Arc::new(x) as Arc<dyn LlmProvider>)
        }
    }
}

/// The failover chain for this tenant: only providers that are switched on, consented to and
/// (for hosted ones) keyed.
pub fn build_chain(
    ctx: &Ctx,
    h: &Hosted,
    ollama_base: &str,
    egress_ack: bool,
) -> Vec<RouterEntry> {
    let scope = scope(ctx);
    let keys = keys();
    let mut out = vec![];
    for id in &h.chain {
        let slot = h.slot(id);
        if !slot.enabled {
            continue;
        }
        let key = if id == LOCAL {
            None
        } else {
            if !slot.egress_ack {
                continue;
            }
            match keys.get(&scope, id) {
                Some(k) => Some(k),
                None => continue,
            }
        };
        if let Some(provider) = make(id, &slot.model, key, ollama_base, egress_ack) {
            out.push(RouterEntry {
                id: id.clone(),
                cooldown_key: format!("{scope}:{id}"),
                provider,
            });
        }
    }
    out
}

/// The provider the resolver hands to chat when `ai.provider` is `router`.
pub async fn router_for(ctx: &Ctx, s: &Settings) -> Result<Option<Arc<dyn LlmProvider>>> {
    let chain = build_chain(ctx, &s.hosted, &s.base_url, s.egress_ack);
    if chain.is_empty() {
        return Ok(None);
    }
    let router: Arc<dyn LlmProvider> = Arc::new(RouterProvider::new(chain, board()));
    if !s.hosted.redact_names {
        return Ok(Some(router));
    }
    let parties = sarbast_party::party::list(ctx, json!({})).await?;
    let names: Vec<String> = parties
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|r| r.get("name").and_then(Value::as_str).map(String::from))
                .collect()
        })
        .unwrap_or_default();
    Ok(Some(Arc::new(RedactingProvider::new(
        router,
        Redactor::new(names),
    ))))
}

// ---- capabilities ----

fn env_name(id: &str) -> Option<String> {
    preset(id).map(|p| format!("{}_API_KEY", p.env))
}

/// `sb_assist.providers.get`: every provider with its state. No key is ever returned.
pub async fn providers_view(ctx: &Ctx) -> Result<Value> {
    let s = settings::load(ctx).await?;
    let h = &s.hosted;
    let scope = scope(ctx);
    let keys = keys();
    let board = board();
    let items: Vec<Value> = h
        .chain
        .iter()
        .map(|id| {
            let slot = h.slot(id);
            let cooling = board.remaining(&format!("{scope}:{id}"));
            if id == LOCAL {
                return json!({
                    "id": id, "label": "Ollama (local)", "local": true, "free": true,
                    "wire": "ollama", "default_model": "qwen3:8b", "models": [],
                    "models_verified": true, "docs_url": "https://ollama.com", "key_url": "",
                    "env": "", "enabled": slot.enabled, "egress_ack": true, "model": slot.model,
                    "has_key": false, "key_source": null, "cooldown_secs": cooling,
                });
            }
            let p = preset(id).expect("chain ids are validated");
            let src = keys.source(&scope, id);
            json!({
                "id": id, "label": p.label, "local": false, "free": p.free,
                "wire": p.wire, "default_model": p.default_model, "models": p.models,
                "models_verified": p.models_verified, "docs_url": p.docs_url,
                "key_url": p.key_url, "env": env_name(id),
                "enabled": slot.enabled, "egress_ack": slot.egress_ack, "model": slot.model,
                "has_key": src.is_some(), "key_source": src, "cooldown_secs": cooling,
            })
        })
        .collect();
    Ok(json!({
        "provider": s.provider,
        "redact_names": h.redact_names,
        "providers": items,
    }))
}

fn provider_id(input: &Value) -> Result<String> {
    input
        .get("provider")
        .and_then(Value::as_str)
        .filter(|id| preset(id).is_some() || *id == OPENAI_COMPAT_KEY)
        .map(String::from)
        .ok_or_else(|| {
            Error::new(422, "assistant.unknown_provider")
                .detail("Pick a hosted provider from the list.")
        })
}

fn keychain_error(id: &str, e: KeyError) -> Error {
    let KeyError::Unavailable(m) = e;
    let env = env_name(id).unwrap_or_default();
    Error::new(503, "assistant.keychain_unavailable").detail(format!(
        "The OS keychain is not available here ({m}). Set {env} (or {env}_FILE) on the server instead."
    ))
}

/// `sb_assist.keys.set`: store one key in the OS keychain. The key is never echoed, logged or
/// audited; the audit row only says which provider changed.
pub async fn set_key(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = provider_id(input)?;
    let key = input
        .get("key")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|k| {
            (8..=512).contains(&k.len()) && !k.chars().any(|c| c.is_whitespace() || c.is_control())
        })
        .ok_or_else(|| {
            Error::new(422, "assistant.bad_key")
                .detail("The key looks wrong: 8 to 512 characters, no spaces.")
        })?;
    let scope = scope(ctx);
    keys()
        .set(&scope, &id, key)
        .map_err(|e| keychain_error(&id, e))?;
    audit::event(
        ctx,
        "",
        "settings",
        "sb_assist.keys.set",
        None,
        json!({ "provider": id }),
    )
    .await?;
    Ok(json!({ "provider": id, "has_key": true }))
}

/// `sb_assist.keys.delete`: remove the stored key (an environment key stays).
pub async fn delete_key(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = provider_id(input)?;
    let scope = scope(ctx);
    keys()
        .delete(&scope, &id)
        .map_err(|e| keychain_error(&id, e))?;
    audit::event(
        ctx,
        "",
        "settings",
        "sb_assist.keys.delete",
        None,
        json!({ "provider": id }),
    )
    .await?;
    Ok(json!({ "provider": id, "has_key": keys().get(&scope, &id).is_some() }))
}

/// `sb_assist.providers.test`: ONE real call with a tiny fixed prompt that carries no accounting
/// data. Only the user's click on "Test connection" reaches this.
pub async fn test(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = input
        .get("provider")
        .and_then(Value::as_str)
        .filter(|id| is_chain_id(id))
        .map(String::from)
        .ok_or_else(|| {
            Error::new(422, "assistant.unknown_provider").detail("Pick a provider from the list.")
        })?;
    let s = settings::load(ctx).await?;
    let slot = s.hosted.slot(&id);
    let scope = scope(ctx);
    let key = if id == LOCAL {
        None
    } else {
        Some(keys().get(&scope, &id).ok_or_else(|| {
            Error::new(409, "assistant.no_key")
                .detail("Add a key for this provider first (or set its API key variable).")
        })?)
    };
    let model_used = if slot.model.is_empty() {
        preset(&id)
            .map(|p| p.default_model.to_string())
            .unwrap_or_default()
    } else {
        slot.model.clone()
    };
    let provider = make(&id, &slot.model, key.clone(), &s.base_url, s.egress_ack).ok_or_else(|| {
        Error::new(409, "assistant.provider_disabled").detail("This provider cannot be built.")
    })?;
    let mut req =
        sarbast_agent::ChatRequest::new(vec![Message::user("Reply with the single word: ok")]);
    req.max_tokens = Some(16);
    let t = Instant::now();
    let res = provider.chat(req).await;
    let ms = t.elapsed().as_millis() as u64;
    Ok(match res {
        Ok(_) => json!({ "ok": true, "provider": id, "model": model_used, "ms": ms }),
        Err(e) => {
            let mut msg = e.to_string();
            if let Some(k) = &key {
                msg = k.scrub(&msg);
            }
            json!({ "ok": false, "provider": id, "model": model_used, "ms": ms, "error": msg })
        }
    })
}
