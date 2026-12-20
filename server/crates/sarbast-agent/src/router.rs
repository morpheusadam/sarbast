//! `RouterProvider`: an ordered chain of providers with failover (spec 7.1).
//!
//! - Fails over on network errors, timeouts, 408/429/5xx, quota (402) and a provider's own auth
//!   errors (401/403): those belong to the host, not to the request.
//! - Never fails over on 400-class validation errors or on a safety block: the next host would be
//!   sent the same content and would fail the same way (or see data it should not).
//! - Honours `Retry-After`: a failed provider is left alone for that long (default 30 s). The
//!   cooldown board is shared by all requests of the process.
//! - Records which provider answered ([`LlmProvider::answered_by`]) so the UI can show it.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::types::{ChatRequest, ChatResponse, LlmProvider, ProviderError};

/// When each provider may be tried again. Keys are caller-chosen (tenant + provider id).
#[derive(Default)]
pub struct CooldownBoard {
    until: Mutex<HashMap<String, Instant>>,
}

impl CooldownBoard {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cool(&self, key: &str, secs: u64) {
        let mut m = self.until.lock().expect("cooldown lock");
        m.insert(key.to_string(), Instant::now() + Duration::from_secs(secs));
    }

    /// Seconds left, or `None` when the provider may be tried.
    pub fn remaining(&self, key: &str) -> Option<u64> {
        let mut m = self.until.lock().expect("cooldown lock");
        let t = *m.get(key)?;
        let now = Instant::now();
        if t <= now {
            m.remove(key);
            return None;
        }
        Some((t - now).as_secs().max(1))
    }

    pub fn clear(&self, key: &str) {
        self.until.lock().expect("cooldown lock").remove(key);
    }
}

pub struct RouterEntry {
    /// The chain id shown in the UI (`gemini`, `groq`, `ollama`, ...).
    pub id: String,
    /// The cooldown key (for example `{tenant}:{id}`), so tenants do not cool each other.
    pub cooldown_key: String,
    pub provider: Arc<dyn LlmProvider>,
}

pub struct RouterProvider {
    chain: Vec<RouterEntry>,
    board: Arc<CooldownBoard>,
    last: Mutex<Option<String>>,
}

fn short_reason(e: &ProviderError) -> String {
    match e {
        ProviderError::Status { status, .. } => format!("HTTP {status}"),
        ProviderError::Transport(_) => "network error".into(),
        ProviderError::Decode(_) => "unreadable answer".into(),
        ProviderError::BudgetExceeded(_) => "daily cap reached".into(),
        ProviderError::Disabled(_) => "disabled".into(),
        ProviderError::Blocked(_) => "blocked".into(),
        ProviderError::Exhausted(_) => "exhausted".into(),
    }
}

impl RouterProvider {
    pub fn new(chain: Vec<RouterEntry>, board: Arc<CooldownBoard>) -> Self {
        Self {
            chain,
            board,
            last: Mutex::new(None),
        }
    }

    pub fn len(&self) -> usize {
        self.chain.len()
    }

    pub fn is_empty(&self) -> bool {
        self.chain.is_empty()
    }
}

#[async_trait::async_trait]
impl LlmProvider for RouterProvider {
    fn name(&self) -> &str {
        "router"
    }

    fn supports_tools(&self) -> bool {
        self.chain.iter().any(|e| e.provider.supports_tools())
    }

    fn answered_by(&self) -> Option<String> {
        self.last.lock().expect("router lock").clone()
    }

    async fn chat(&self, req: ChatRequest) -> Result<ChatResponse, ProviderError> {
        let mut notes: Vec<String> = Vec::new();
        for e in &self.chain {
            if !req.tools.is_empty() && !e.provider.supports_tools() {
                notes.push(format!("{}: no tool calling", e.id));
                continue;
            }
            if let Some(left) = self.board.remaining(&e.cooldown_key) {
                notes.push(format!("{}: cooling down {left}s", e.id));
                continue;
            }
            match e.provider.chat(req.clone()).await {
                Ok(out) => {
                    *self.last.lock().expect("router lock") = Some(e.id.clone());
                    return Ok(out);
                }
                Err(err) if err.is_failover() => {
                    self.board.cool(&e.cooldown_key, err.cooldown_secs());
                    tracing::warn!(provider = %e.id, reason = %short_reason(&err), "provider failed, trying the next one");
                    notes.push(format!("{}: {}", e.id, short_reason(&err)));
                }
                // A validation error or a safety block: another host would fail the same way.
                Err(err) => return Err(err),
            }
        }
        Err(ProviderError::Exhausted(if notes.is_empty() {
            "the chain is empty".into()
        } else {
            notes.join("; ")
        }))
    }
}
