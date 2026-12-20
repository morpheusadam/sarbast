//! The provider resolver: reads the `ai.*` settings of the tenant and picks Ollama, an
//! OpenAI-compatible endpoint or the Fake provider. Nothing here reaches the network on its own;
//! Fake is a pure in-process rule-based model. The API key of a hosted endpoint is read from the
//! `SARBAST_AI_API_KEY` environment variable (stand-in for the OS keychain) and never stored.
use std::sync::Arc;

use async_trait::async_trait;
use sarbast_agent::fake::FakeProvider;
use sarbast_agent::ollama::{OllamaConfig, OllamaProvider};
use sarbast_agent::openai::{OpenAiCompatProvider, OpenAiConfig, Secret};
use sarbast_agent::{AgentRuntime, LlmProvider, Profile, ProviderResolver};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};

use crate::{hosted, settings};

/// Resolver backed by the `ai.*` settings rows.
pub struct SettingsResolver;

#[async_trait]
impl ProviderResolver for SettingsResolver {
    async fn resolve(&self, ctx: &Ctx) -> Result<Option<Arc<dyn LlmProvider>>> {
        let s = settings::load(ctx).await?;
        let model = if s.model.is_empty() {
            "qwen3:8b"
        } else {
            s.model.as_str()
        };
        match s.provider.as_str() {
            "fake" => Ok(Some(Arc::new(FakeProvider::rule_based()))),
            "ollama" => {
                let mut c = OllamaConfig::new(model);
                if !s.base_url.is_empty() {
                    c.base_url = s.base_url.clone();
                }
                Ok(Some(Arc::new(OllamaProvider::new(c))))
            }
            "openai_compat" => {
                if s.base_url.is_empty() {
                    return Ok(None);
                }
                let mut c = OpenAiConfig::new(s.base_url.clone(), model);
                c.enabled = true;
                c.egress_acknowledged = s.egress_ack;
                c.api_key = std::env::var("SARBAST_AI_API_KEY").ok().map(Secret::new);
                if s.daily_token_cap > 0 {
                    c.daily_token_cap = Some(s.daily_token_cap);
                }
                let p = OpenAiCompatProvider::new(c).map_err(|e| {
                    Error::new(409, "assistant.provider_disabled").detail(e.to_string())
                })?;
                Ok(Some(Arc::new(p)))
            }
            "router" => hosted::router_for(ctx, &s).await,
            _ => Ok(None),
        }
    }

    async fn allow_confirm(&self, ctx: &Ctx) -> Result<bool> {
        Ok(settings::load(ctx).await?.allow_confirm)
    }
}

/// The kernel resource `sarbast-server` installs so `sb_assist.chat.send` finds its provider.
pub fn assistant_runtime() -> AgentRuntime {
    AgentRuntime {
        resolver: Some(Arc::new(SettingsResolver)),
        profile: Profile::Entry,
        allow_confirm: false,
    }
}
