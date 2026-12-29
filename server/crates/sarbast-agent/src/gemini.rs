//! Native Google Gemini provider: `POST {base}/v1beta/models/{model}:generateContent` with the key
//! in the `x-goog-api-key` header (never in the URL, so a transport error cannot leak it).
//!
//! Wire format from Google's public docs (function calling, structured output, safety). Tools map
//! to `functionDeclarations`; the model's `functionCall` parts come back as [`ToolCall`]s and our
//! tool results go out as `functionResponse` parts. A forced answer shape uses
//! `responseMimeType` + `responseSchema`. Gemini 3 models return a `thoughtSignature` with a
//! function call that must be sent back with it; the provider keeps those per call id.
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{Map, Value, json};

use crate::http::{HttpTransport, ReqwestTransport, status_error};
use crate::secret::Secret;
use crate::types::{
    ChatRequest, ChatResponse, LlmProvider, Message, ProviderError, Role, ToolCall, Usage,
};

pub const DEFAULT_BASE: &str = "https://generativelanguage.googleapis.com";

#[derive(Debug, Clone)]
pub struct GeminiConfig {
    pub model: String,
    pub api_key: Secret,
    pub base_url: String,
}

impl GeminiConfig {
    pub fn new(model: impl Into<String>, api_key: Secret) -> Self {
        Self {
            model: model.into(),
            api_key,
            base_url: DEFAULT_BASE.to_string(),
        }
    }
}

pub struct GeminiProvider {
    cfg: GeminiConfig,
    http: Arc<dyn HttpTransport>,
    /// `thoughtSignature` per generated call id, replayed with the matching `functionCall`.
    signatures: Mutex<HashMap<String, String>>,
    counter: AtomicU64,
}

/// Finish reasons that mean the host refused the content.
const BLOCKED: &[&str] = &[
    "SAFETY",
    "RECITATION",
    "BLOCKLIST",
    "PROHIBITED_CONTENT",
    "SPII",
    "IMAGE_SAFETY",
    "LANGUAGE",
];

/// Gemini accepts an OpenAPI subset of JSON Schema: drop the keywords it rejects.
fn clean_schema(v: &Value) -> Value {
    match v {
        Value::Object(m) => {
            let mut out = Map::new();
            for (k, val) in m {
                if matches!(
                    k.as_str(),
                    "additionalProperties" | "$schema" | "$id" | "$defs"
                ) {
                    continue;
                }
                out.insert(k.clone(), clean_schema(val));
            }
            Value::Object(out)
        }
        Value::Array(a) => Value::Array(a.iter().map(clean_schema).collect()),
        other => other.clone(),
    }
}

fn has_properties(schema: &Value) -> bool {
    schema
        .get("properties")
        .and_then(Value::as_object)
        .is_some_and(|p| !p.is_empty())
}

impl GeminiProvider {
    pub fn new(cfg: GeminiConfig) -> Self {
        Self::with_transport(cfg, Arc::new(ReqwestTransport::default()))
    }

    pub fn with_transport(cfg: GeminiConfig, http: Arc<dyn HttpTransport>) -> Self {
        Self {
            cfg,
            http,
            signatures: Mutex::new(HashMap::new()),
            counter: AtomicU64::new(0),
        }
    }

    pub fn url(&self) -> String {
        let model = self.cfg.model.trim_start_matches("models/");
        format!(
            "{}/v1beta/models/{model}:generateContent",
            self.cfg.base_url.trim_end_matches('/')
        )
    }

    fn push(contents: &mut Vec<Value>, role: &str, parts: Vec<Value>) {
        if parts.is_empty() {
            return;
        }
        if let Some(last) = contents.last_mut()
            && last["role"] == role
            && let Some(arr) = last["parts"].as_array_mut()
        {
            arr.extend(parts);
            return;
        }
        contents.push(json!({"role": role, "parts": parts}));
    }

    fn tool_response(m: &Message) -> Value {
        let parsed: Value =
            serde_json::from_str(&m.content).unwrap_or_else(|_| Value::String(m.content.clone()));
        let response = match parsed {
            Value::Object(o) => Value::Object(o),
            other => json!({"result": other}),
        };
        json!({"functionResponse": {
            "name": m.tool_name.clone().unwrap_or_default(),
            "response": response,
        }})
    }

    pub fn body(&self, req: &ChatRequest) -> Value {
        let sigs = self.signatures.lock().expect("signature lock");
        let mut system: Vec<&str> = Vec::new();
        let mut contents: Vec<Value> = Vec::new();
        for m in &req.messages {
            match m.role {
                Role::System => system.push(&m.content),
                Role::User => {
                    let mut parts = vec![json!({"text": m.content})];
                    if let Some(i) = &m.image {
                        parts.push(json!({"inlineData": {"mimeType": i.mime, "data": i.base64}}));
                    }
                    Self::push(&mut contents, "user", parts);
                }
                Role::Assistant => {
                    let mut parts = Vec::new();
                    if !m.content.trim().is_empty() {
                        parts.push(json!({"text": m.content}));
                    }
                    for c in &m.tool_calls {
                        let mut part =
                            json!({"functionCall": {"name": c.name, "args": c.args_json}});
                        if let Some(sig) = sigs.get(&c.id) {
                            part["thoughtSignature"] = json!(sig);
                        }
                        parts.push(part);
                    }
                    Self::push(&mut contents, "model", parts);
                }
                Role::Tool => Self::push(&mut contents, "user", vec![Self::tool_response(m)]),
            }
        }
        if contents.is_empty() {
            contents.push(json!({"role": "user", "parts": [{"text": "."}]}));
        }
        let mut body = json!({"contents": contents});
        if !system.is_empty() {
            body["systemInstruction"] = json!({"parts": [{"text": system.join("\n\n")}]});
        }
        let mut gen_cfg = json!({"temperature": req.temperature});
        if let Some(n) = req.max_tokens {
            gen_cfg["maxOutputTokens"] = json!(n);
        }
        if let Some(schema) = &req.response_schema {
            gen_cfg["responseMimeType"] = json!("application/json");
            gen_cfg["responseSchema"] = clean_schema(schema);
        }
        body["generationConfig"] = gen_cfg;
        if !req.tools.is_empty() {
            let decls: Vec<Value> = req
                .tools
                .iter()
                .map(|t| {
                    let mut d = json!({"name": t.name, "description": t.description});
                    if has_properties(&t.parameters) {
                        d["parameters"] = clean_schema(&t.parameters);
                    }
                    d
                })
                .collect();
            body["tools"] = json!([{"functionDeclarations": decls}]);
        }
        body
    }

    pub fn parse(&self, body: &str) -> Result<ChatResponse, ProviderError> {
        let v: Value =
            serde_json::from_str(body).map_err(|e| ProviderError::Decode(e.to_string()))?;
        if let Some(reason) = v
            .pointer("/promptFeedback/blockReason")
            .and_then(Value::as_str)
        {
            return Err(ProviderError::Blocked(format!("prompt blocked: {reason}")));
        }
        let cand = v
            .pointer("/candidates/0")
            .ok_or_else(|| ProviderError::Decode("no candidate in the answer".into()))?;
        let finish = cand
            .get("finishReason")
            .and_then(Value::as_str)
            .unwrap_or("");
        if BLOCKED.contains(&finish) {
            return Err(ProviderError::Blocked(format!("finish reason {finish}")));
        }
        if finish == "MALFORMED_FUNCTION_CALL" || finish == "UNEXPECTED_TOOL_CALL" {
            return Err(ProviderError::Decode(format!("finish reason {finish}")));
        }
        let mut text = String::new();
        let mut calls = Vec::new();
        if let Some(parts) = cand.pointer("/content/parts").and_then(Value::as_array) {
            for p in parts {
                if let Some(fc) = p.get("functionCall") {
                    let name = fc.get("name").and_then(Value::as_str).ok_or_else(|| {
                        ProviderError::Decode("functionCall without a name".into())
                    })?;
                    let args = fc.get("args").cloned().unwrap_or_else(|| json!({}));
                    let n = self.counter.fetch_add(1, Ordering::Relaxed);
                    let id = format!("gemini_call_{n}");
                    if let Some(sig) = p.get("thoughtSignature").and_then(Value::as_str) {
                        self.signatures
                            .lock()
                            .expect("signature lock")
                            .insert(id.clone(), sig.to_string());
                    }
                    calls.push(ToolCall {
                        id,
                        name: name.to_string(),
                        args_json: args,
                    });
                } else if p.get("thought").and_then(Value::as_bool) != Some(true)
                    && let Some(t) = p.get("text").and_then(Value::as_str)
                {
                    text.push_str(t);
                }
            }
        }
        let tokens = |ptr: &str| v.pointer(ptr).and_then(Value::as_u64).unwrap_or(0);
        let usage = Usage {
            prompt_tokens: tokens("/usageMetadata/promptTokenCount"),
            completion_tokens: tokens("/usageMetadata/candidatesTokenCount")
                + tokens("/usageMetadata/thoughtsTokenCount"),
        };
        Ok(ChatResponse {
            text: (!text.trim().is_empty()).then_some(text),
            tool_calls: calls,
            usage,
        })
    }
}

#[async_trait::async_trait]
impl LlmProvider for GeminiProvider {
    fn name(&self) -> &str {
        "gemini"
    }

    fn supports_tools(&self) -> bool {
        true
    }

    async fn chat(&self, req: ChatRequest) -> Result<ChatResponse, ProviderError> {
        let headers = vec![(
            "x-goog-api-key".to_string(),
            self.cfg.api_key.expose().to_string(),
        )];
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
