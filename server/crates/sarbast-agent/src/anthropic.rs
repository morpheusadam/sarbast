//! Native Anthropic provider: `POST {base}/v1/messages` with `x-api-key` and
//! `anthropic-version: 2023-06-01`.
//!
//! Wire format from Anthropic's public docs (Messages API, tool use). The system prompt goes in
//! the top-level `system` field, tools use `input_schema`, the model's `tool_use` blocks come
//! back as [`ToolCall`]s and our tool results go out as `tool_result` blocks in a user turn.
//! Anthropic has no response-schema switch, so a forced answer shape is described in the system
//! prompt instead.
use std::sync::Arc;

use serde_json::{Value, json};

use crate::http::{HttpTransport, ReqwestTransport, status_error};
use crate::secret::Secret;
use crate::types::{ChatRequest, ChatResponse, LlmProvider, ProviderError, Role, ToolCall, Usage};

pub const DEFAULT_BASE: &str = "https://api.anthropic.com";
pub const VERSION: &str = "2023-06-01";
const DEFAULT_MAX_TOKENS: u32 = 4096;

#[derive(Debug, Clone)]
pub struct AnthropicConfig {
    pub model: String,
    pub api_key: Secret,
    pub base_url: String,
}

impl AnthropicConfig {
    pub fn new(model: impl Into<String>, api_key: Secret) -> Self {
        Self {
            model: model.into(),
            api_key,
            base_url: DEFAULT_BASE.to_string(),
        }
    }
}

pub struct AnthropicProvider {
    cfg: AnthropicConfig,
    http: Arc<dyn HttpTransport>,
}

impl AnthropicProvider {
    pub fn new(cfg: AnthropicConfig) -> Self {
        Self::with_transport(cfg, Arc::new(ReqwestTransport::default()))
    }

    pub fn with_transport(cfg: AnthropicConfig, http: Arc<dyn HttpTransport>) -> Self {
        Self { cfg, http }
    }

    pub fn url(&self) -> String {
        format!("{}/v1/messages", self.cfg.base_url.trim_end_matches('/'))
    }

    /// Append blocks to the last turn when it has the same role (the API wants alternating roles,
    /// and several tool results belong in one user turn).
    fn push(messages: &mut Vec<Value>, role: &str, blocks: Vec<Value>) {
        if blocks.is_empty() {
            return;
        }
        if let Some(last) = messages.last_mut()
            && last["role"] == role
            && let Some(arr) = last["content"].as_array_mut()
        {
            arr.extend(blocks);
            return;
        }
        messages.push(json!({"role": role, "content": blocks}));
    }

    pub fn body(&self, req: &ChatRequest) -> Value {
        let mut system: Vec<String> = Vec::new();
        let mut messages: Vec<Value> = Vec::new();
        for m in &req.messages {
            match m.role {
                Role::System => system.push(m.content.clone()),
                Role::User => {
                    let mut blocks = Vec::new();
                    if let Some(i) = &m.image {
                        blocks.push(json!({"type": "image", "source": {
                            "type": "base64", "media_type": i.mime, "data": i.base64}}));
                    }
                    blocks.push(json!({"type": "text", "text": m.content}));
                    Self::push(&mut messages, "user", blocks);
                }
                Role::Assistant => {
                    let mut blocks = Vec::new();
                    if !m.content.trim().is_empty() {
                        blocks.push(json!({"type": "text", "text": m.content}));
                    }
                    for c in &m.tool_calls {
                        blocks.push(json!({
                            "type": "tool_use", "id": c.id, "name": c.name, "input": c.args_json
                        }));
                    }
                    Self::push(&mut messages, "assistant", blocks);
                }
                Role::Tool => Self::push(
                    &mut messages,
                    "user",
                    vec![json!({
                        "type": "tool_result",
                        "tool_use_id": m.tool_call_id.clone().unwrap_or_default(),
                        "content": m.content,
                    })],
                ),
            }
        }
        if messages.is_empty() {
            messages.push(json!({"role": "user", "content": [{"type": "text", "text": "."}]}));
        }
        if let Some(schema) = &req.response_schema {
            system.push(format!(
                "Answer with one JSON object only, no prose, matching this JSON Schema: {schema}"
            ));
        }
        let mut body = json!({
            "model": self.cfg.model,
            "max_tokens": req.max_tokens.unwrap_or(DEFAULT_MAX_TOKENS),
            "temperature": req.temperature,
            "messages": messages,
        });
        if !system.is_empty() {
            body["system"] = json!(system.join("\n\n"));
        }
        if !req.tools.is_empty() {
            let tools: Vec<Value> = req
                .tools
                .iter()
                .map(|t| {
                    json!({
                        "name": t.name,
                        "description": t.description,
                        "input_schema": t.parameters,
                    })
                })
                .collect();
            body["tools"] = json!(tools);
        }
        body
    }

    pub fn parse(&self, body: &str) -> Result<ChatResponse, ProviderError> {
        let v: Value =
            serde_json::from_str(body).map_err(|e| ProviderError::Decode(e.to_string()))?;
        if v.get("stop_reason").and_then(Value::as_str) == Some("refusal") {
            return Err(ProviderError::Blocked(
                "the model declined the request".into(),
            ));
        }
        let blocks = v
            .get("content")
            .and_then(Value::as_array)
            .ok_or_else(|| ProviderError::Decode("no content in the answer".into()))?;
        let mut text = String::new();
        let mut calls = Vec::new();
        for b in blocks {
            match b.get("type").and_then(Value::as_str) {
                Some("text") => {
                    if let Some(t) = b.get("text").and_then(Value::as_str) {
                        text.push_str(t);
                    }
                }
                Some("tool_use") => {
                    let name = b
                        .get("name")
                        .and_then(Value::as_str)
                        .ok_or_else(|| ProviderError::Decode("tool_use without a name".into()))?;
                    calls.push(ToolCall {
                        id: b
                            .get("id")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string(),
                        name: name.to_string(),
                        args_json: b.get("input").cloned().unwrap_or_else(|| json!({})),
                    });
                }
                _ => {}
            }
        }
        let tokens = |ptr: &str| v.pointer(ptr).and_then(Value::as_u64).unwrap_or(0);
        let usage = Usage {
            prompt_tokens: tokens("/usage/input_tokens"),
            completion_tokens: tokens("/usage/output_tokens"),
        };
        Ok(ChatResponse {
            text: (!text.trim().is_empty()).then_some(text),
            tool_calls: calls,
            usage,
        })
    }
}

#[async_trait::async_trait]
impl LlmProvider for AnthropicProvider {
    fn name(&self) -> &str {
        "anthropic"
    }

    fn supports_tools(&self) -> bool {
        true
    }

    async fn chat(&self, req: ChatRequest) -> Result<ChatResponse, ProviderError> {
        let headers = vec![
            (
                "x-api-key".to_string(),
                self.cfg.api_key.expose().to_string(),
            ),
            ("anthropic-version".to_string(), VERSION.to_string()),
        ];
        let resp = self
            .http
            .post_json(&self.url(), &headers, &self.body(&req))
            .await?;
        if resp.status >= 400 {
            return Err(status_error(&resp, Some(&self.cfg.api_key)));
        }
        self.parse(&resp.body)
    }
}
