//! Wire-neutral types shared by every provider and the agent loop (spec 7).
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    System,
    User,
    Assistant,
    Tool,
}

/// One tool call asked for by the model. `id` is generated when the provider has none.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub args_json: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Message {
    pub role: Role,
    pub content: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_calls: Vec<ToolCall>,
    /// Set on `Role::Tool` messages: the call this message answers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    /// A picture sent with a user message (a photo of a paper); only vision models read it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<Image>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Image {
    pub mime: String,
    pub base64: String,
}

impl Message {
    fn base(role: Role, content: impl Into<String>) -> Self {
        Self {
            role,
            content: content.into(),
            tool_calls: Vec::new(),
            tool_call_id: None,
            tool_name: None,
            image: None,
        }
    }
    pub fn system(content: impl Into<String>) -> Self {
        Self::base(Role::System, content)
    }
    pub fn user(content: impl Into<String>) -> Self {
        Self::base(Role::User, content)
    }
    pub fn assistant(content: impl Into<String>, tool_calls: Vec<ToolCall>) -> Self {
        Self {
            tool_calls,
            ..Self::base(Role::Assistant, content)
        }
    }
    pub fn tool(call: &ToolCall, content: impl Into<String>) -> Self {
        Self {
            tool_call_id: Some(call.id.clone()),
            tool_name: Some(call.name.clone()),
            ..Self::base(Role::Tool, content)
        }
    }
}

/// A tool the model may call. `name` is the provider-safe form (`sb_assist__party__find`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    /// JSON Schema of the arguments.
    pub parameters: Value,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ChatRequest {
    pub messages: Vec<Message>,
    pub tools: Vec<ToolSpec>,
    /// Forces the answer into this JSON shape (Ollama `format`, OpenAI `response_format`).
    pub response_schema: Option<Value>,
    pub temperature: f32,
    pub max_tokens: Option<u32>,
}

impl ChatRequest {
    pub fn new(messages: Vec<Message>) -> Self {
        Self {
            messages,
            tools: Vec::new(),
            response_schema: None,
            temperature: 0.0,
            max_tokens: None,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Usage {
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
}

impl Usage {
    pub fn total(&self) -> u64 {
        self.prompt_tokens + self.completion_tokens
    }
    pub fn add(&mut self, other: Usage) {
        self.prompt_tokens += other.prompt_tokens;
        self.completion_tokens += other.completion_tokens;
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ChatResponse {
    pub text: Option<String>,
    pub tool_calls: Vec<ToolCall>,
    pub usage: Usage,
}

#[derive(Debug, thiserror::Error)]
pub enum ProviderError {
    /// The provider is switched off or not acknowledged (hosted endpoint without egress OK).
    #[error("provider disabled: {0}")]
    Disabled(String),
    #[error("transport error: {0}")]
    Transport(String),
    #[error("provider answered HTTP {status}: {body}")]
    Status {
        status: u16,
        body: String,
        /// Seconds from the `Retry-After` header, when the host sent one.
        retry_after: Option<u64>,
    },
    /// The host refused the content (safety block, refusal). Never retried and never failed over:
    /// another host would be sent the same data.
    #[error("the provider blocked the request: {0}")]
    Blocked(String),
    /// Every provider of a chain failed or is cooling down. The text names providers, never keys.
    #[error("no provider in the chain could answer: {0}")]
    Exhausted(String),
    #[error("could not read the provider answer: {0}")]
    Decode(String),
    #[error("daily token cap reached ({0} tokens)")]
    BudgetExceeded(u64),
}

impl ProviderError {
    /// A retry can help (network blip, rate limit, server error).
    pub fn is_retryable(&self) -> bool {
        match self {
            ProviderError::Transport(_) => true,
            ProviderError::Status { status, .. } => *status == 429 || *status >= 500,
            _ => false,
        }
    }

    /// The next provider of a chain may be tried: the failure belongs to this provider (network,
    /// quota, rate limit, outage, its own key), not to the request. A 400-class validation error
    /// is never failed over, and neither is a safety block.
    pub fn is_failover(&self) -> bool {
        match self {
            ProviderError::Transport(_)
            | ProviderError::Decode(_)
            | ProviderError::BudgetExceeded(_) => true,
            ProviderError::Status { status, .. } => {
                matches!(status, 401 | 402 | 403 | 408 | 429) || *status >= 500
            }
            ProviderError::Disabled(_)
            | ProviderError::Blocked(_)
            | ProviderError::Exhausted(_) => false,
        }
    }

    /// Seconds to leave this provider alone after a failover-class failure.
    pub fn cooldown_secs(&self) -> u64 {
        match self {
            ProviderError::Status {
                retry_after: Some(s),
                ..
            } => (*s).clamp(1, 600),
            ProviderError::Status {
                status: 401 | 403, ..
            } => 600,
            ProviderError::BudgetExceeded(_) => 600,
            ProviderError::Status { status: 402, .. } => 300,
            _ => 30,
        }
    }
}

#[async_trait::async_trait]
pub trait LlmProvider: Send + Sync {
    fn name(&self) -> &str;
    /// False for models without reliable tool calling: the loop then uses the forced-shape path.
    fn supports_tools(&self) -> bool {
        true
    }
    async fn chat(&self, req: ChatRequest) -> Result<ChatResponse, ProviderError>;
    /// The id of the provider that produced the last answer. A router names the chain member that
    /// answered; every other provider returns `None` (use [`LlmProvider::name`]).
    fn answered_by(&self) -> Option<String> {
        None
    }
}
