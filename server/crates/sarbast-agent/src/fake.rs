//! Deterministic provider for CI and offline use. Two modes:
//! - scripted: a queue of canned responses, one per call;
//! - rule-based: a tiny "model" that calls the parser tool on the user sentence, runs the
//!   `next_call` the parser returns, then answers with the last tool hint. No randomness.
use std::collections::VecDeque;
use std::sync::Mutex;

use serde_json::{Value, json};

use crate::types::{ChatRequest, ChatResponse, LlmProvider, ProviderError, Role, ToolCall};

pub const PARSE_TOOL: &str = "sb_assist__text__parse";

enum Mode {
    Scripted(Mutex<VecDeque<ChatResponse>>),
    Rules,
}

pub struct FakeProvider {
    mode: Mode,
    tools: bool,
    calls: Mutex<usize>,
}

impl FakeProvider {
    /// Answers each call with the next canned response; errors when the script runs out.
    pub fn scripted(script: Vec<ChatResponse>) -> Self {
        Self {
            mode: Mode::Scripted(Mutex::new(script.into())),
            tools: true,
            calls: Mutex::new(0),
        }
    }
    pub fn rule_based() -> Self {
        Self {
            mode: Mode::Rules,
            tools: true,
            calls: Mutex::new(0),
        }
    }
    /// Pretend to be a model without native tool calling (forces the forced-shape path).
    pub fn without_tools(mut self) -> Self {
        self.tools = false;
        self
    }
    pub fn call_count(&self) -> usize {
        *self.calls.lock().expect("fake lock")
    }

    fn rule_answer(req: &ChatRequest) -> ChatResponse {
        let forced = req.response_schema.is_some();
        let last_user = req.messages.iter().rposition(|m| m.role == Role::User);
        let Some(ui) = last_user else {
            return Self::final_text(forced, "Nothing to do.");
        };
        let utterance = req.messages[ui].content.clone();
        let results: Vec<&crate::types::Message> = req.messages[ui + 1..]
            .iter()
            .filter(|m| m.role == Role::Tool)
            .collect();
        let call = |name: &str, args: Value| -> ChatResponse {
            if forced {
                ChatResponse {
                    text: Some(json!({"tool": name, "args": args}).to_string()),
                    ..Default::default()
                }
            } else {
                ChatResponse {
                    tool_calls: vec![ToolCall {
                        id: format!("fake_{name}"),
                        name: name.to_string(),
                        args_json: args,
                    }],
                    ..Default::default()
                }
            }
        };
        let Some(last) = results.last() else {
            return call(PARSE_TOOL, json!({"text": utterance}));
        };
        let body: Value = serde_json::from_str(&last.content).unwrap_or(Value::Null);
        let env = body.get("untrusted_data").unwrap_or(&body);
        let data = env.get("data").unwrap_or(env);
        let called = |name: &str| results.iter().any(|m| m.tool_name.as_deref() == Some(name));
        if let Some(next) = data.get("next_call").filter(|v| !v.is_null()) {
            // The parser names tools with dots; the agent speaks the provider-safe double-underscore form.
            let tool = next
                .get("tool")
                .and_then(Value::as_str)
                .unwrap_or("")
                .replace(".", "__");
            if !tool.is_empty() && !called(&tool) {
                return call(&tool, next.get("args").cloned().unwrap_or(json!({})));
            }
        }
        if let Some(missing) = data.get("missing").and_then(Value::as_array)
            && !missing.is_empty()
        {
            let names: Vec<&str> = missing.iter().filter_map(Value::as_str).collect();
            return Self::final_text(forced, &format!("Missing: {}", names.join(", ")));
        }
        let hint = env
            .get("hint")
            .or_else(|| data.get("hint"))
            .and_then(Value::as_str)
            .unwrap_or("Done.");
        Self::final_text(forced, hint)
    }

    fn final_text(forced: bool, text: &str) -> ChatResponse {
        if forced {
            ChatResponse {
                text: Some(json!({"tool": "final", "args": {"text": text}}).to_string()),
                ..Default::default()
            }
        } else {
            ChatResponse {
                text: Some(text.to_string()),
                ..Default::default()
            }
        }
    }
}

#[async_trait::async_trait]
impl LlmProvider for FakeProvider {
    fn name(&self) -> &str {
        "fake"
    }
    fn supports_tools(&self) -> bool {
        self.tools
    }
    async fn chat(&self, req: ChatRequest) -> Result<ChatResponse, ProviderError> {
        *self.calls.lock().expect("fake lock") += 1;
        match &self.mode {
            Mode::Scripted(q) => q
                .lock()
                .expect("fake lock")
                .pop_front()
                .ok_or_else(|| ProviderError::Transport("fake script exhausted".into())),
            Mode::Rules => Ok(Self::rule_answer(&req)),
        }
    }
}
