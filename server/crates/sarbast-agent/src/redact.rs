//! "Redact party names": names go to a hosted model as stable placeholders and come back as the
//! real names, locally. The map never leaves the machine.
//!
//! The placeholder of a name is derived from the name itself (`PARTY_` + 10 hex digits of its
//! SHA-256), so the same party always gets the same placeholder across turns and requests.
//! Only the listed names are replaced; amounts, dates and free-text notes are NOT redacted, and
//! the settings screen says so.
use std::sync::Arc;

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::types::{ChatRequest, ChatResponse, LlmProvider, Message, ProviderError};

const MIN_CHARS: usize = 3;

pub struct Redactor {
    /// (name, placeholder), longest name first so "Ali Rezaei" wins over "Ali".
    pairs: Vec<(String, String)>,
}

fn placeholder(name: &str) -> String {
    let h = Sha256::digest(name.to_lowercase().as_bytes());
    let hex: String = h.iter().take(5).map(|b| format!("{b:02X}")).collect();
    format!("PARTY_{hex}")
}

/// Replace `needle` in `hay`, ignoring ASCII case (byte offsets are the same in both cases).
fn replace_ci(hay: &str, needle: &str, with: &str) -> String {
    if needle.is_empty() {
        return hay.to_string();
    }
    let lh = hay.to_ascii_lowercase();
    let ln = needle.to_ascii_lowercase();
    let mut out = String::with_capacity(hay.len());
    let mut from = 0;
    while let Some(pos) = lh[from..].find(&ln) {
        let at = from + pos;
        out.push_str(&hay[from..at]);
        out.push_str(with);
        from = at + needle.len();
    }
    out.push_str(&hay[from..]);
    out
}

fn map_value(v: &Value, f: &dyn Fn(&str) -> String) -> Value {
    match v {
        Value::String(s) => Value::String(f(s)),
        Value::Array(a) => Value::Array(a.iter().map(|x| map_value(x, f)).collect()),
        Value::Object(m) => Value::Object(
            m.iter()
                .map(|(k, x)| (k.clone(), map_value(x, f)))
                .collect(),
        ),
        other => other.clone(),
    }
}

impl Redactor {
    pub fn new(names: impl IntoIterator<Item = String>) -> Self {
        let mut seen = std::collections::BTreeSet::new();
        let mut pairs: Vec<(String, String)> = names
            .into_iter()
            .map(|n| n.trim().to_string())
            .filter(|n| n.chars().count() >= MIN_CHARS && seen.insert(n.to_lowercase()))
            .map(|n| {
                let p = placeholder(&n);
                (n, p)
            })
            .collect();
        pairs.sort_by(|a, b| b.0.len().cmp(&a.0.len()).then_with(|| a.0.cmp(&b.0)));
        Self { pairs }
    }

    pub fn is_empty(&self) -> bool {
        self.pairs.is_empty()
    }

    pub fn redact(&self, text: &str) -> String {
        self.pairs
            .iter()
            .fold(text.to_string(), |acc, (n, p)| replace_ci(&acc, n, p))
    }

    pub fn restore(&self, text: &str) -> String {
        self.pairs
            .iter()
            .fold(text.to_string(), |acc, (n, p)| replace_ci(&acc, p, n))
    }

    fn redact_message(&self, m: &Message) -> Message {
        let mut out = m.clone();
        out.content = self.redact(&m.content);
        for c in &mut out.tool_calls {
            c.args_json = map_value(&c.args_json, &|s| self.redact(s));
        }
        out
    }

    pub fn redact_request(&self, req: &ChatRequest) -> ChatRequest {
        let mut out = req.clone();
        out.messages = req
            .messages
            .iter()
            .map(|m| self.redact_message(m))
            .collect();
        out
    }

    pub fn restore_response(&self, mut resp: ChatResponse) -> ChatResponse {
        resp.text = resp.text.map(|t| self.restore(&t));
        for c in &mut resp.tool_calls {
            c.args_json = map_value(&c.args_json, &|s| self.restore(s));
        }
        resp
    }
}

/// Wraps any provider: names out as placeholders, real names back in the answer.
pub struct RedactingProvider {
    inner: Arc<dyn LlmProvider>,
    redactor: Redactor,
}

impl RedactingProvider {
    pub fn new(inner: Arc<dyn LlmProvider>, redactor: Redactor) -> Self {
        Self { inner, redactor }
    }
}

#[async_trait::async_trait]
impl LlmProvider for RedactingProvider {
    fn name(&self) -> &str {
        self.inner.name()
    }
    fn supports_tools(&self) -> bool {
        self.inner.supports_tools()
    }
    fn answered_by(&self) -> Option<String> {
        self.inner.answered_by()
    }
    async fn chat(&self, req: ChatRequest) -> Result<ChatResponse, ProviderError> {
        let out = self.inner.chat(self.redactor.redact_request(&req)).await?;
        Ok(self.redactor.restore_response(out))
    }
}
