//! `sarbast-agent`: the in-app assistant's brain (spec AI-Assistant-and-MCP, sections 5, 7, 8).
//!
//! - [`types::LlmProvider`] with three providers: [`ollama`], [`openai`] (OpenAI-compatible, off by
//!   default, the user's own key) and [`fake`] (deterministic, for CI).
//! - [`agent::run_agent`]: the tool-calling loop (6 steps, retry budget, forced-shape fallback).
//! - [`guard`]: prompt-injection guard and the confirm policy.
//! - [`plugin`]: the kernel plugin with `sb_assist.chat.send`.
//!
//! Tools (`sb_assist.text.parse`, `draft.*`, `*.find`) are built elsewhere; this crate calls them
//! by name through the kernel with `Door::Ai`.
pub mod agent;
pub mod fake;
pub mod guard;
pub mod http;
pub mod ollama;
pub mod openai;
pub mod plugin;
pub mod prompt;
pub mod types;
pub mod validate;

pub use agent::{AgentConfig, AgentOutcome, ShapeMode, StopReason, ToolExecutor, run_agent};
pub use plugin::{AgentRuntime, ID, POLICIES, Plugin, Profile, ProviderResolver, StaticResolver};
pub use types::{
    ChatRequest, ChatResponse, LlmProvider, Message, ProviderError, ToolCall, ToolSpec,
};
pub use validate::ToolError;
