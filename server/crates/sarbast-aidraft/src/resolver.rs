//! The provider resolver: reads the `ai.*` settings of the tenant and picks Ollama, an
//! OpenAI-compatible endpoint or the Fake provider. Nothing here reaches the network on its own;
//! Fake is a pure in-process rule-based model. The API key of a hosted endpoint is read from the
//! tenant's own stored key; the operator's `SARBAST_AI_API_KEY` is used only for the host named in
//! `SARBAST_AI_BASE_URL`. Keys are never stored in settings.
use std::sync::Arc;

use async_trait::async_trait;
use sarbast_agent::fake::FakeProvider;
use sarbast_agent::ollama::{OllamaConfig, OllamaProvider};
use sarbast_agent::openai::{OpenAiCompatProvider, OpenAiConfig, Secret, is_local_base};
use sarbast_agent::{AgentRuntime, LlmProvider, Profile, ProviderResolver};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};

use crate::{hosted, settings};

/// Origin of a URL for comparison: lower-cased scheme, host and port (default port filled in).
fn origin_of(url: &str) -> Option<(String, String, u16)> {
    let (scheme, rest) = url.trim().split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let authority = rest.split(['/', '?', '#']).next()?;
    if authority.contains('@') || authority.contains('\\') {
        return None;
    }
    let default = if scheme == "https" { 443 } else { 80 };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if !h.ends_with(':') && !p.is_empty() => (h, p.parse().ok()?),
        _ => (authority, default),
    };
    let host = host.to_ascii_lowercase();
    let host = host.strip_suffix('.').unwrap_or(&host).to_string();
    (!host.is_empty()).then_some((scheme, host, port))
}

/// True when the tenant's URL points at the same origin the operator configured.
fn is_operator_host(operator_base: Option<&str>, tenant_base: &str) -> bool {
    match (operator_base, origin_of(tenant_base)) {
        (Some(o), Some(t)) => origin_of(o).is_some_and(|o| o == t),
        _ => false,
    }
}

/// The key for the generic OpenAI-compatible endpoint. The process-wide `SARBAST_AI_API_KEY` is
/// the operator's key: it goes only to the host the operator named in `SARBAST_AI_BASE_URL`,
/// never to a URL a tenant typed. Any other endpoint uses the tenant's own stored key, and a
/// non-local endpoint without one is refused.
fn api_key_for(ctx: &Ctx, base_url: &str) -> Result<Option<Secret>> {
    let operator = std::env::var("SARBAST_AI_BASE_URL").ok();
    if is_operator_host(operator.as_deref(), base_url) {
        if let Some(k) = std::env::var("SARBAST_AI_API_KEY")
            .ok()
            .filter(|k| !k.trim().is_empty())
        {
            return Ok(Some(Secret::new(k)));
        }
    }
    let own = hosted::keys().get(&hosted::scope(ctx), hosted::OPENAI_COMPAT_KEY);
    if own.is_none() && !is_local_base(base_url) {
        return Err(
            Error::new(409, "assistant.no_key").detail("Add your own key for this endpoint first.")
        );
    }
    Ok(own)
}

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
                    // A remote Ollama URL is a hosted endpoint whatever the provider is called.
                    if !is_local_base(&s.base_url) && !s.egress_ack {
                        return Err(Error::new(409, "assistant.provider_disabled").detail(
                            "a remote Ollama URL needs the egress warning accepted first",
                        ));
                    }
                    c.base_url = s.base_url.clone();
                }
                Ok(Some(Arc::new(OllamaProvider::new(c))))
            }
            "openai_compat" => {
                if s.base_url.is_empty() {
                    return Ok(None);
                }
                if !is_local_base(&s.base_url) && !s.egress_ack {
                    return Err(Error::new(409, "assistant.provider_disabled")
                        .detail("a hosted endpoint needs the egress warning accepted first"));
                }
                let mut c = OpenAiConfig::new(s.base_url.clone(), model);
                c.enabled = true;
                c.egress_acknowledged = s.egress_ack;
                c.api_key = api_key_for(ctx, &s.base_url)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn env_key_goes_only_to_the_operator_host() {
        let op = Some("https://llm.operator.example/v1");
        assert!(is_operator_host(op, "https://llm.operator.example/v1"));
        assert!(is_operator_host(
            op,
            "HTTPS://LLM.Operator.Example:443/other"
        ));
        assert!(is_operator_host(op, "https://llm.operator.example./v1"));
        // another host, port, scheme, a userinfo trick or a look-alike never gets the key
        assert!(!is_operator_host(op, "https://evil.example/v1"));
        assert!(!is_operator_host(
            op,
            "https://llm.operator.example:8443/v1"
        ));
        assert!(!is_operator_host(op, "http://llm.operator.example/v1"));
        assert!(!is_operator_host(
            op,
            "https://llm.operator.example@evil.example/v1"
        ));
        assert!(!is_operator_host(
            op,
            "https://llm.operator.example.evil.example/v1"
        ));
        // no operator endpoint configured: the env key is never used
        assert!(!is_operator_host(None, "https://llm.operator.example/v1"));
    }
}
