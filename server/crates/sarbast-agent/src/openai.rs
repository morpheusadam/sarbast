//! OpenAI-compatible provider: `POST {base}/v1/chat/completions` (llama-server, LM Studio, vLLM or
//! a hosted endpoint with the user's own key). Per tenant and OFF by default; a hosted endpoint
//! also needs the egress acknowledgement (spec 8, points 6, 7 and 9).
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};

use crate::http::{HttpTransport, ReqwestTransport};
use crate::types::{
    ChatRequest, ChatResponse, LlmProvider, Message, ProviderError, Role, ToolCall, Usage,
};

pub use crate::secret::Secret;

#[derive(Debug, Clone)]
pub struct OpenAiConfig {
    /// Per-tenant switch. OFF by default.
    pub enabled: bool,
    pub base_url: String,
    pub model: String,
    pub api_key: Option<Secret>,
    /// The user saw the warning that tool results are sent to the host and accepted it.
    pub egress_acknowledged: bool,
    /// Daily token cap for a hosted key (None = no cap).
    pub daily_token_cap: Option<u64>,
    /// The id this provider reports as (`name()`); a preset sets it, for example `groq`.
    pub label: String,
    /// Appended to `base_url` to form the chat URL.
    pub chat_path: String,
    /// Header that carries the key.
    pub auth_header: String,
    /// Put before the key in that header (`Bearer ` for most hosts, empty for a bare key).
    pub auth_scheme: String,
    /// Extra fixed headers (for example OpenRouter's `X-Title`).
    pub extra_headers: Vec<(String, String)>,
}

impl OpenAiConfig {
    pub fn new(base_url: impl Into<String>, model: impl Into<String>) -> Self {
        Self {
            enabled: false,
            base_url: base_url.into(),
            model: model.into(),
            api_key: None,
            egress_acknowledged: false,
            daily_token_cap: None,
            label: "openai_compat".to_string(),
            chat_path: "/v1/chat/completions".to_string(),
            auth_header: "Authorization".to_string(),
            auth_scheme: "Bearer ".to_string(),
            extra_headers: Vec::new(),
        }
    }
}

/// Splits `base_url` into `(has_userinfo, host)`. The host is lower-cased, without brackets, port
/// or one trailing dot. `None` when the scheme is not http(s) or there is no authority at all.
fn split_authority(base_url: &str) -> Option<(bool, String)> {
    let trimmed = base_url.trim();
    if trimmed.contains('\\') {
        return None; // parsers disagree on `\`; never trust it
    }
    let rest = match trimmed.split_once("://") {
        Some((scheme, rest)) => {
            if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
                return None;
            }
            rest
        }
        None => trimmed,
    };
    // The authority ends at the first `/`, `\`, `?` or `#` (clients treat `\` like `/`).
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let (userinfo, hostport) = match authority.rsplit_once('@') {
        Some((_, hp)) => (true, hp),
        None => (false, authority),
    };
    let host = if let Some(inner) = hostport.strip_prefix('[') {
        inner.split(']').next().unwrap_or("").to_string()
    } else {
        hostport.split(':').next().unwrap_or("").to_string()
    };
    let host = host.to_ascii_lowercase();
    let host = host.strip_suffix('.').unwrap_or(&host).to_string();
    Some((userinfo, host))
}

/// True when the endpoint stays on this machine (no egress warning needed). Parsed, not
/// pattern-matched: `http://localhost@evil.example/` (userinfo), `127.0.0.1.evil.example`,
/// non-http schemes and anything unparsable are NOT local. An empty value is local (nothing to
/// reach).
pub fn is_local_base(base_url: &str) -> bool {
    if base_url.trim().is_empty() {
        return true;
    }
    let Some((userinfo, host)) = split_authority(base_url) else {
        return false;
    };
    if userinfo || host.is_empty() {
        return false;
    }
    if host == "localhost" {
        return true;
    }
    if let Ok(ip) = host.parse::<std::net::Ipv4Addr>() {
        return ip.is_loopback();
    }
    if let Ok(ip) = host.parse::<std::net::Ipv6Addr>() {
        return ip.is_loopback();
    }
    false
}

/// Checks a tenant-supplied base URL before it is stored: http or https, a host, no credentials
/// in the URL. Empty is allowed (the provider is then unusable, which is safe).
pub fn validate_base_url(base_url: &str) -> Result<(), &'static str> {
    let v = base_url.trim();
    if v.is_empty() {
        return Ok(());
    }
    let Some((scheme, _)) = v.split_once("://") else {
        return Err("the base URL must start with http:// or https://");
    };
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return Err("the base URL must start with http:// or https://");
    }
    if v.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("the base URL must not contain spaces or control characters");
    }
    match split_authority(v) {
        Some((true, _)) => Err("the base URL must not contain a user name or password"),
        Some((false, h)) if !h.is_empty() => Ok(()),
        _ => Err("the base URL needs a host name"),
    }
}

/// The warning the settings screen shows before a hosted endpoint is enabled.
pub fn egress_warning(base_url: &str) -> Option<String> {
    if is_local_base(base_url) {
        return None;
    }
    Some(format!(
        "Tool results (party names, amounts, notes) will be sent to {base_url}. \
         Only enable this if you accept that this host sees your accounting data."
    ))
}

#[derive(Default)]
struct Meter {
    day: i64,
    used: u64,
}

pub struct OpenAiCompatProvider {
    cfg: OpenAiConfig,
    http: Arc<dyn HttpTransport>,
    meter: Mutex<Meter>,
}

fn today() -> i64 {
    time::OffsetDateTime::now_utc().date().to_julian_day() as i64
}

impl OpenAiCompatProvider {
    /// Refuses to build unless the tenant switched it on, and (for a hosted host) accepted the
    /// egress warning.
    pub fn new(cfg: OpenAiConfig) -> Result<Self, ProviderError> {
        Self::with_transport(cfg, Arc::new(ReqwestTransport::default()))
    }

    pub fn with_transport(
        cfg: OpenAiConfig,
        http: Arc<dyn HttpTransport>,
    ) -> Result<Self, ProviderError> {
        if !cfg.enabled {
            return Err(ProviderError::Disabled(
                "the OpenAI-compatible provider is off for this tenant".into(),
            ));
        }
        if !is_local_base(&cfg.base_url) && !cfg.egress_acknowledged {
            return Err(ProviderError::Disabled(
                "a hosted endpoint needs the egress warning accepted first".into(),
            ));
        }
        Ok(Self {
            cfg,
            http,
            meter: Mutex::new(Meter::default()),
        })
    }

    fn url(&self) -> String {
        format!(
            "{}{}",
            self.cfg.base_url.trim_end_matches('/'),
            self.cfg.chat_path
        )
    }

    fn message_json(m: &Message) -> Value {
        match m.role {
            Role::System => json!({"role": "system", "content": m.content}),
            Role::User => match &m.image {
                None => json!({"role": "user", "content": m.content}),
                Some(i) => json!({"role": "user", "content": [
                    {"type": "text", "text": m.content},
                    {"type": "image_url", "image_url": {
                        "url": format!("data:{};base64,{}", i.mime, i.base64)}}
                ]}),
            },
            Role::Assistant => {
                let mut v = json!({"role": "assistant", "content": m.content});
                if !m.tool_calls.is_empty() {
                    v["tool_calls"] = Value::Array(
                        m.tool_calls
                            .iter()
                            .map(|c| {
                                json!({"id": c.id, "type": "function", "function": {
                                    "name": c.name, "arguments": c.args_json.to_string()}})
                            })
                            .collect(),
                    );
                }
                v
            }
            Role::Tool => json!({
                "role": "tool",
                "tool_call_id": m.tool_call_id.clone().unwrap_or_default(),
                "content": m.content,
            }),
        }
    }

    pub fn body(&self, req: &ChatRequest) -> Value {
        let mut body = json!({
            "model": self.cfg.model,
            "messages": req.messages.iter().map(Self::message_json).collect::<Vec<_>>(),
            "temperature": req.temperature,
        });
        if let Some(n) = req.max_tokens {
            body["max_tokens"] = json!(n);
        }
        if !req.tools.is_empty() {
            body["tools"] = Value::Array(
                req.tools
                    .iter()
                    .map(|t| {
                        json!({"type": "function", "function": {
                            "name": t.name, "description": t.description, "parameters": t.parameters}})
                    })
                    .collect(),
            );
        }
        if let Some(schema) = &req.response_schema {
            body["response_format"] = json!({
                "type": "json_schema",
                "json_schema": {"name": "reply", "schema": schema, "strict": false},
            });
        }
        body
    }

    pub fn parse(body: &str) -> Result<ChatResponse, ProviderError> {
        let v: Value =
            serde_json::from_str(body).map_err(|e| ProviderError::Decode(e.to_string()))?;
        let msg = v
            .pointer("/choices/0/message")
            .ok_or_else(|| ProviderError::Decode("no `choices[0].message` in the answer".into()))?;
        let text = msg
            .get("content")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string);
        let mut calls = Vec::new();
        if let Some(arr) = msg.get("tool_calls").and_then(Value::as_array) {
            for (i, c) in arr.iter().enumerate() {
                let f = c
                    .get("function")
                    .ok_or_else(|| ProviderError::Decode("tool call without `function`".into()))?;
                let name = f
                    .get("name")
                    .and_then(Value::as_str)
                    .ok_or_else(|| ProviderError::Decode("tool call without a name".into()))?;
                // `arguments` is a JSON string; a broken string is kept as a string so the loop
                // can tell the model what to fix.
                let args = match f.get("arguments") {
                    Some(Value::String(s)) => {
                        serde_json::from_str(s).unwrap_or_else(|_| Value::String(s.clone()))
                    }
                    Some(other) => other.clone(),
                    None => json!({}),
                };
                calls.push(ToolCall {
                    id: c
                        .get("id")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("call_{i}")),
                    name: name.to_string(),
                    args_json: args,
                });
            }
        }
        let n = |p: &str| v.pointer(p).and_then(Value::as_u64).unwrap_or(0);
        Ok(ChatResponse {
            text,
            tool_calls: calls,
            usage: Usage {
                prompt_tokens: n("/usage/prompt_tokens"),
                completion_tokens: n("/usage/completion_tokens"),
            },
        })
    }

    fn check_cap(&self) -> Result<(), ProviderError> {
        let Some(cap) = self.cfg.daily_token_cap else {
            return Ok(());
        };
        let mut m = self.meter.lock().expect("meter lock");
        if m.day != today() {
            *m = Meter {
                day: today(),
                used: 0,
            };
        }
        if m.used >= cap {
            return Err(ProviderError::BudgetExceeded(cap));
        }
        Ok(())
    }

    fn record(&self, usage: Usage) {
        let mut m = self.meter.lock().expect("meter lock");
        if m.day != today() {
            *m = Meter {
                day: today(),
                used: 0,
            };
        }
        m.used += usage.total();
    }
}

#[async_trait::async_trait]
impl LlmProvider for OpenAiCompatProvider {
    fn name(&self) -> &str {
        &self.cfg.label
    }
    async fn chat(&self, req: ChatRequest) -> Result<ChatResponse, ProviderError> {
        self.check_cap()?;
        let mut headers = Vec::new();
        if let Some(key) = &self.cfg.api_key {
            headers.push((
                self.cfg.auth_header.clone(),
                format!("{}{}", self.cfg.auth_scheme, key.expose()),
            ));
        }
        headers.extend(self.cfg.extra_headers.iter().cloned());
        let resp = self
            .http
            .post_json(&self.url(), &headers, &self.body(&req))
            .await?;
        if resp.status >= 400 {
            return Err(crate::http::status_error(&resp, self.cfg.api_key.as_ref()));
        }
        let out = Self::parse(&resp.body)?;
        self.record(out.usage);
        Ok(out)
    }
}
