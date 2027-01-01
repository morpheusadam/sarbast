//! Hosted LLM providers as data (spec 7.1). One entry per host: wire format, URL, auth header,
//! default model, a free flag and the docs link. Nothing here is a secret.
//!
//! Model ids and free-tier limits were read from each vendor's own docs on 2026-12-21 (see
//! `docs/ai/providers.md`). Free ids rotate, so the UI also accepts any custom model id; an id
//! that could not be confirmed is marked `models_verified: false`.
use serde::Serialize;

use crate::openai::OpenAiConfig;
use crate::secret::Secret;

/// Which request/response format a host speaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Wire {
    /// `POST .../chat/completions` with `choices[0].message` (OpenAI and look-alikes).
    OpenAiCompat,
    /// Google `generateContent` with `functionDeclarations`.
    Gemini,
    /// Anthropic `messages` with `tool_use` / `tool_result` blocks.
    Anthropic,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Preset {
    pub id: &'static str,
    pub label: &'static str,
    pub wire: Wire,
    /// Scheme and host (plus any fixed path prefix), no trailing slash.
    pub base_url: &'static str,
    /// Appended to `base_url` for OpenAI-compatible hosts (Gemini and Anthropic build their own).
    pub chat_path: &'static str,
    pub auth_header: &'static str,
    /// Put before the key in the auth header.
    pub auth_scheme: &'static str,
    pub default_model: &'static str,
    /// Suggested ids for the picker (a custom id is always allowed).
    pub models: &'static [&'static str],
    /// A usable free tier exists (limits apply, free tiers may train on prompts).
    pub free: bool,
    /// False when the default id could not be confirmed against the vendor docs.
    pub models_verified: bool,
    pub docs_url: &'static str,
    /// Where the user creates a key.
    pub key_url: &'static str,
    /// `<ENV>_API_KEY` / `<ENV>_API_KEY_FILE` on the server.
    pub env: &'static str,
    /// Fixed extra headers.
    pub extra_headers: &'static [(&'static str, &'static str)],
}

/// The recommended chain, free first (spec 7.1, docs/ai/providers.md).
pub const PRESETS: &[Preset] = &[
    Preset {
        id: "gemini",
        label: "Google Gemini (native)",
        wire: Wire::Gemini,
        base_url: "https://generativelanguage.googleapis.com",
        chat_path: "",
        auth_header: "x-goog-api-key",
        auth_scheme: "",
        default_model: "gemini-3.1-flash-lite",
        models: &[
            "gemini-3.1-flash-lite",
            "gemini-3.5-flash-lite",
            "gemini-3.8-flash",
        ],
        free: true,
        models_verified: true,
        docs_url: "https://ai.google.dev/gemini-api/docs/pricing",
        key_url: "https://aistudio.google.com/apikey",
        env: "GEMINI",
        extra_headers: &[],
    },
    Preset {
        id: "openrouter",
        label: "OpenRouter (free models)",
        wire: Wire::OpenAiCompat,
        base_url: "https://openrouter.ai/api",
        chat_path: "/v1/chat/completions",
        auth_header: "Authorization",
        auth_scheme: "Bearer ",
        default_model: "google/gemma-4-31b-it:free",
        models: &[
            "google/gemma-4-31b-it:free",
            "google/gemma-4-26b-a4b-it:free",
            "z-ai/glm-5.3:free",
            "nvidia/nemotron-3-ultra-550b-a55b:free",
        ],
        free: true,
        models_verified: true,
        docs_url: "https://openrouter.ai/docs/api-reference/overview",
        key_url: "https://openrouter.ai/keys",
        env: "OPENROUTER",
        extra_headers: &[("X-Title", "Zmeryar Desktop")],
    },
    Preset {
        id: "groq",
        label: "Groq",
        wire: Wire::OpenAiCompat,
        base_url: "https://api.groq.com/openai",
        chat_path: "/v1/chat/completions",
        auth_header: "Authorization",
        auth_scheme: "Bearer ",
        default_model: "openai/gpt-oss-120b",
        models: &[
            "openai/gpt-oss-120b",
            "openai/gpt-oss-20b",
            "qwen/qwen3.8-27b",
        ],
        free: true,
        models_verified: true,
        docs_url: "https://console.groq.com/docs/rate-limits",
        key_url: "https://console.groq.com/keys",
        env: "GROQ",
        extra_headers: &[],
    },
    Preset {
        id: "cerebras",
        label: "Cerebras",
        wire: Wire::OpenAiCompat,
        base_url: "https://api.cerebras.ai",
        chat_path: "/v1/chat/completions",
        auth_header: "Authorization",
        auth_scheme: "Bearer ",
        default_model: "gpt-oss-120b",
        models: &["gpt-oss-120b", "qwen-3.8-27b"],
        free: true,
        models_verified: true,
        docs_url: "https://inference-docs.cerebras.ai/support/rate-limits",
        key_url: "https://cloud.cerebras.ai",
        env: "CEREBRAS",
        extra_headers: &[],
    },
    Preset {
        id: "github",
        label: "GitHub Models",
        wire: Wire::OpenAiCompat,
        base_url: "https://models.github.ai/inference",
        chat_path: "/chat/completions",
        auth_header: "Authorization",
        auth_scheme: "Bearer ",
        default_model: "openai/gpt-4.1-mini",
        models: &["openai/gpt-4.1-mini"],
        free: true,
        models_verified: false,
        docs_url: "https://docs.github.com/en/github-models",
        key_url: "https://github.com/settings/personal-access-tokens",
        env: "GITHUB_MODELS",
        extra_headers: &[],
    },
    Preset {
        id: "gemini_openai",
        label: "Google Gemini (OpenAI-compatible endpoint)",
        wire: Wire::OpenAiCompat,
        base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
        chat_path: "/chat/completions",
        auth_header: "Authorization",
        auth_scheme: "Bearer ",
        default_model: "gemini-3.1-flash-lite",
        models: &["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"],
        free: true,
        models_verified: true,
        docs_url: "https://ai.google.dev/gemini-api/docs/openai",
        key_url: "https://aistudio.google.com/apikey",
        env: "GEMINI",
        extra_headers: &[],
    },
    Preset {
        id: "mistral",
        label: "Mistral (API is paid)",
        wire: Wire::OpenAiCompat,
        base_url: "https://api.mistral.ai",
        chat_path: "/v1/chat/completions",
        auth_header: "Authorization",
        auth_scheme: "Bearer ",
        default_model: "mistral-small-latest",
        models: &["mistral-small-latest", "mistral-medium-latest"],
        free: false,
        models_verified: true,
        docs_url: "https://docs.mistral.ai/getting-started/models/",
        key_url: "https://console.mistral.ai/api-keys",
        env: "MISTRAL",
        extra_headers: &[],
    },
    Preset {
        id: "deepseek",
        label: "DeepSeek (paid)",
        wire: Wire::OpenAiCompat,
        base_url: "https://api.deepseek.com",
        chat_path: "/chat/completions",
        auth_header: "Authorization",
        auth_scheme: "Bearer ",
        default_model: "deepseek-flash",
        models: &["deepseek-flash", "deepseek-v4-pro"],
        free: false,
        models_verified: true,
        docs_url: "https://api-docs.deepseek.com/quick_start/pricing",
        key_url: "https://platform.deepseek.com/api_keys",
        env: "DEEPSEEK",
        extra_headers: &[],
    },
    Preset {
        id: "openai",
        label: "OpenAI GPT (paid)",
        wire: Wire::OpenAiCompat,
        base_url: "https://api.openai.com",
        chat_path: "/v1/chat/completions",
        auth_header: "Authorization",
        auth_scheme: "Bearer ",
        default_model: "gpt-6-luna",
        models: &["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol"],
        free: false,
        models_verified: true,
        docs_url: "https://platform.openai.com/docs/models",
        key_url: "https://platform.openai.com/api-keys",
        env: "OPENAI",
        extra_headers: &[],
    },
    Preset {
        id: "anthropic",
        label: "Anthropic Claude (paid)",
        wire: Wire::Anthropic,
        base_url: "https://api.anthropic.com",
        chat_path: "",
        auth_header: "x-api-key",
        auth_scheme: "",
        default_model: "claude-haiku-5-5",
        models: &["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
        free: false,
        models_verified: true,
        docs_url: "https://docs.anthropic.com/en/docs/about-claude/models",
        key_url: "https://console.anthropic.com/settings/keys",
        env: "ANTHROPIC",
        extra_headers: &[("anthropic-version", "2023-06-01")],
    },
];

/// The default chain order when a tenant has not chosen one: free hosts only, never a paid one.
pub const DEFAULT_CHAIN: &[&str] = &["gemini", "openrouter", "groq", "cerebras"];

pub fn preset(id: &str) -> Option<&'static Preset> {
    PRESETS.iter().find(|p| p.id == id)
}

/// A chain slot: a hosted preset, or the local Ollama (which needs no key and sends nothing out).
pub fn is_chain_id(id: &str) -> bool {
    id == "ollama" || preset(id).is_some()
}

impl Preset {
    /// The OpenAI-compatible config for this host, enabled and acknowledged (the caller has
    /// already checked the tenant's switch and egress consent). `None` for native wires.
    pub fn openai_config(&self, model: &str, key: Secret) -> Option<OpenAiConfig> {
        if self.wire != Wire::OpenAiCompat {
            return None;
        }
        let mut cfg = OpenAiConfig::new(self.base_url, model);
        cfg.enabled = true;
        cfg.egress_acknowledged = true;
        cfg.api_key = Some(key);
        cfg.label = self.id.to_string();
        cfg.chat_path = self.chat_path.to_string();
        cfg.auth_header = self.auth_header.to_string();
        cfg.auth_scheme = self.auth_scheme.to_string();
        cfg.extra_headers = self
            .extra_headers
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        Some(cfg)
    }
}
