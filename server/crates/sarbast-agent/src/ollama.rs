//! Ollama provider: `POST {base}/api/chat`, local only (spec 7).
use std::sync::Arc;

use serde_json::{Value, json};

use crate::http::{HttpTransport, ReqwestTransport};
use crate::types::{
    ChatRequest, ChatResponse, LlmProvider, Message, ProviderError, Role, ToolCall, Usage,
};

pub const DEFAULT_BASE: &str = "http://127.0.0.1:11434";

#[derive(Debug, Clone)]
pub struct OllamaConfig {
    pub base_url: String,
    pub model: String,
    /// Models without reliable tool calling use the forced-shape path.
    pub tools: bool,
    pub keep_alive: String,
}

impl OllamaConfig {
    pub fn new(model: impl Into<String>) -> Self {
        Self {
            base_url: DEFAULT_BASE.into(),
            model: model.into(),
            tools: true,
            keep_alive: "10m".into(),
        }
    }
}

pub struct OllamaProvider {
    cfg: OllamaConfig,
    http: Arc<dyn HttpTransport>,
}

impl OllamaProvider {
    pub fn new(cfg: OllamaConfig) -> Self {
        Self::with_transport(cfg, Arc::new(ReqwestTransport::default()))
    }
    pub fn with_transport(cfg: OllamaConfig, http: Arc<dyn HttpTransport>) -> Self {
        Self { cfg, http }
    }

    fn url(&self) -> String {
        format!("{}/api/chat", self.cfg.base_url.trim_end_matches('/'))
    }

    fn message_json(m: &Message) -> Value {
        match m.role {
            Role::System => json!({"role": "system", "content": m.content}),
            Role::User => match &m.image {
                None => json!({"role": "user", "content": m.content}),
                Some(i) => json!({"role": "user", "content": m.content, "images": [i.base64]}),
            },
            Role::Assistant => {
                let mut v = json!({"role": "assistant", "content": m.content});
                if !m.tool_calls.is_empty() {
                    v["tool_calls"] = Value::Array(
                        m.tool_calls
                            .iter()
                            .map(
                                |c| json!({"function": {"name": c.name, "arguments": c.args_json}}),
                            )
                            .collect(),
                    );
                }
                v
            }
            Role::Tool => json!({
                "role": "tool",
                "tool_name": m.tool_name.clone().unwrap_or_default(),
                "content": m.content,
            }),
        }
    }

    /// The request body; public so conformance tests can assert its shape.
    pub fn body(&self, req: &ChatRequest) -> Value {
        let mut body = json!({
            "model": self.cfg.model,
            "messages": req.messages.iter().map(Self::message_json).collect::<Vec<_>>(),
            "stream": false,
            "think": false,
            "keep_alive": self.cfg.keep_alive,
            "options": {"temperature": req.temperature},
        });
        if let Some(n) = req.max_tokens {
            body["options"]["num_predict"] = json!(n);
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
            body["format"] = schema.clone();
        }
        body
    }

    pub fn parse(body: &str) -> Result<ChatResponse, ProviderError> {
        let v: Value =
            serde_json::from_str(body).map_err(|e| ProviderError::Decode(e.to_string()))?;
        let msg = v
            .get("message")
            .ok_or_else(|| ProviderError::Decode("no `message` in the answer".into()))?;
        let text = msg
            .get("content")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string);
        let mut calls = Vec::new();
        if let Some(arr) = msg.get("tool_calls").and_then(Value::as_array) {
            for (i, c) in arr.iter().enumerate() {
                let f = c.get("function").unwrap_or(c);
                let name = f
                    .get("name")
                    .and_then(Value::as_str)
                    .ok_or_else(|| ProviderError::Decode("tool call without a name".into()))?;
                let args = match f.get("arguments") {
                    Some(Value::String(s)) => {
                        serde_json::from_str(s).unwrap_or(Value::String(s.clone()))
                    }
                    Some(other) => other.clone(),
                    None => json!({}),
                };
                calls.push(ToolCall {
                    id: format!("call_{i}"),
                    name: name.to_string(),
                    args_json: args,
                });
            }
        }
        let n = |k: &str| v.get(k).and_then(Value::as_u64).unwrap_or(0);
        Ok(ChatResponse {
            text,
            tool_calls: calls,
            usage: Usage {
                prompt_tokens: n("prompt_eval_count"),
                completion_tokens: n("eval_count"),
            },
        })
    }
}

#[async_trait::async_trait]
impl LlmProvider for OllamaProvider {
    fn name(&self) -> &str {
        "ollama"
    }
    fn supports_tools(&self) -> bool {
        self.cfg.tools
    }
    async fn chat(&self, req: ChatRequest) -> Result<ChatResponse, ProviderError> {
        let resp = self
            .http
            .post_json(&self.url(), &[], &self.body(&req))
            .await?;
        if resp.status >= 400 {
            return Err(crate::http::status_error(&resp, None));
        }
        Self::parse(&resp.body)
    }
}
