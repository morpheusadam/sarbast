//! The kernel plugin: `sb_assist.chat.send` plus the tool bridge that lets the agent loop call
//! other `sb_assist.*` capabilities (draft, parse, find tools of A2/A3) through the normal
//! dispatch with `Door::Ai`. This crate knows those tools only by name and schema.
use std::sync::Arc;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sotun_kernel::{CapabilityDescriptor, Ctx, Kernel, Manifest, Registrar, Tier, handler};
use sotun_types::{Door, Error, Principal, Result};

use crate::agent::{AgentConfig, ToolExecutor, run_agent};
use crate::types::{LlmProvider, Message, ProviderError, ToolSpec};
use crate::validate::ToolError;

/// The plugin id; every capability of this crate starts with `sb_assist.`.
pub const ID: &str = "sb_assist";
/// Policy rules for `sb_assist.chat.*` (merged by `sarbast-server`).
pub const POLICIES: &str = include_str!("../policies.yaml");

const MAX_MESSAGE_CHARS: usize = 2000;
const MAX_HISTORY: usize = 20;

/// Tool subsets (spec 2.2): weak models get fewer tools.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Profile {
    Minimal,
    #[default]
    Entry,
    Full,
}

const MINIMAL: &[&str] = &[
    "context.get",
    "party.find",
    "item.find",
    "text.parse",
    "draft.create_receipt_payment",
    "draft.create_expense",
    "draft.preview",
    "draft.confirm",
];
const ENTRY_EXTRA: &[&str] = &[
    "draft.create_invoice",
    "draft.create_gold_voucher",
    "draft.update",
    "draft.discard",
];

impl Profile {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "minimal" => Some(Self::Minimal),
            "entry" => Some(Self::Entry),
            "full" => Some(Self::Full),
            _ => None,
        }
    }
    /// `short` is the id without the `sb_assist.` prefix.
    pub fn allows(self, short: &str) -> bool {
        match self {
            Self::Full => true,
            Self::Minimal => MINIMAL.contains(&short),
            Self::Entry => MINIMAL.contains(&short) || ENTRY_EXTRA.contains(&short),
        }
    }
}

/// Picks the provider for a call (tenant settings, keychain). Wired by the server/A5.
#[async_trait::async_trait]
pub trait ProviderResolver: Send + Sync {
    async fn resolve(&self, ctx: &Ctx) -> Result<Option<Arc<dyn LlmProvider>>>;
    /// Whether the AI may confirm drafts (`ai.allow_confirm`); OFF unless a resolver says so.
    async fn allow_confirm(&self, _ctx: &Ctx) -> Result<bool> {
        Ok(false)
    }
}

/// A resolver that always returns one provider (tests, local Ollama default).
pub struct StaticResolver(pub Arc<dyn LlmProvider>);

#[async_trait::async_trait]
impl ProviderResolver for StaticResolver {
    async fn resolve(&self, _ctx: &Ctx) -> Result<Option<Arc<dyn LlmProvider>>> {
        Ok(Some(self.0.clone()))
    }
}

/// Kernel resource that configures the assistant. Without it `chat.send` answers
/// `assistant.no_provider`.
#[derive(Clone, Default)]
pub struct AgentRuntime {
    pub resolver: Option<Arc<dyn ProviderResolver>>,
    pub profile: Profile,
    /// Tenant setting "AI may confirm"; off by default (spec 8).
    pub allow_confirm: bool,
}

/// `ToolExecutor` over the kernel's capability registry.
pub struct KernelTools {
    kernel: Kernel,
    principal: Principal,
    request_id: String,
    profile: Profile,
    allow_confirm: bool,
}

impl KernelTools {
    pub fn new(ctx: &Ctx, profile: Profile, allow_confirm: bool) -> Self {
        Self {
            kernel: ctx.kernel().clone(),
            principal: ctx.principal.clone(),
            request_id: ctx.request_id.clone(),
            profile,
            allow_confirm,
        }
    }

    fn visible(&self, id: &str) -> bool {
        let Some(short) = id.strip_prefix("sb_assist.") else {
            return false;
        };
        !short.starts_with("chat.")
            && self.profile.allows(short)
            && (self.allow_confirm || short != "draft.confirm")
    }
}

#[async_trait::async_trait]
impl ToolExecutor for KernelTools {
    fn specs(&self) -> Vec<ToolSpec> {
        let mut out: Vec<ToolSpec> = self
            .kernel
            .capabilities(Door::Ai)
            .into_iter()
            .filter(|c| self.visible(&c.id))
            .map(|c| ToolSpec {
                name: c.id.replace('.', "__"),
                description: if c.description.is_empty() {
                    c.title.clone()
                } else {
                    format!("{} {}", c.title, c.description)
                },
                parameters: c.input_schema.clone(),
            })
            .collect();
        out.sort_by(|a, b| a.name.cmp(&b.name));
        out
    }

    async fn call(&self, name: &str, args: Value) -> std::result::Result<Value, ToolError> {
        let id = name.replace("__", ".");
        if !self.visible(&id) {
            return Err(ToolError::new(
                "unknown_tool",
                format!("There is no tool `{name}`."),
            ));
        }
        let mut h = Sha256::new();
        h.update(self.request_id.as_bytes());
        h.update(id.as_bytes());
        h.update(args.to_string().as_bytes());
        let key = format!("ai-{}", hex_prefix(&h.finalize()));
        let ctx = Ctx::new(&self.kernel, self.principal.clone(), Door::Ai)
            .with_idempotency_key(Some(key));
        self.kernel
            .execute(ctx, &id, args)
            .await
            .map_err(kernel_error)
    }
}

fn hex_prefix(bytes: &[u8]) -> String {
    bytes.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// Turn a kernel error into what the model reads: a code and what to fix.
fn kernel_error(e: Error) -> ToolError {
    let msg = e.detail.clone().unwrap_or_else(|| e.code.clone());
    let mut te = ToolError::new(e.code.clone(), msg);
    if !e.errors.is_empty()
        && let Ok(v) = serde_json::to_value(&e.errors)
    {
        te = te.expected(format!("fix these fields: {v}"));
    }
    te
}

fn provider_error(e: ProviderError) -> Error {
    match e {
        ProviderError::Disabled(m) => Error::new(409, "assistant.provider_disabled").detail(m),
        ProviderError::BudgetExceeded(n) => Error::new(429, "assistant.budget_exceeded")
            .detail(format!("daily cap of {n} tokens reached")),
        ProviderError::Blocked(m) => Error::new(422, "assistant.provider_blocked").detail(m),
        other => Error::new(502, "assistant.provider_error").detail(other.to_string()),
    }
}

fn parse_history(v: Option<&Value>) -> Result<Vec<Message>> {
    let Some(v) = v.filter(|v| !v.is_null()) else {
        return Ok(vec![]);
    };
    let arr = v.as_array().ok_or_else(|| {
        Error::new(400, "assistant.bad_history").detail("history must be an array")
    })?;
    if arr.len() > MAX_HISTORY {
        return Err(Error::new(400, "assistant.bad_history")
            .detail(format!("history may hold at most {MAX_HISTORY} turns")));
    }
    let mut out = Vec::new();
    for t in arr {
        let text: String = t
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or("")
            .chars()
            .take(MAX_MESSAGE_CHARS)
            .collect();
        match t.get("role").and_then(Value::as_str) {
            Some("user") => out.push(Message::user(text)),
            Some("assistant") => out.push(Message::assistant(text, vec![])),
            _ => {
                return Err(Error::new(400, "assistant.bad_history")
                    .detail("each history turn needs role user or assistant"));
            }
        }
    }
    Ok(out)
}

async fn chat_send(ctx: Ctx, input: Value) -> Result<Value> {
    let message = input
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if message.is_empty() || message.chars().count() > MAX_MESSAGE_CHARS {
        return Err(Error::new(400, "assistant.bad_message").detail(format!(
            "message must be 1 to {MAX_MESSAGE_CHARS} characters"
        )));
    }
    let locale = match input.get("locale").and_then(Value::as_str) {
        None => "en",
        Some(l @ ("en" | "fa" | "ckb" | "ar" | "tr" | "fr")) => l,
        Some(_) => {
            return Err(Error::new(400, "assistant.bad_locale")
                .detail("locale must be one of en, fa, ckb, ar, tr, fr"));
        }
    };
    let history = parse_history(input.get("history"))?;

    let runtime = ctx.resource::<AgentRuntime>().ok();
    let provider = match &runtime {
        Some(rt) => match &rt.resolver {
            Some(r) => r.resolve(&ctx).await?,
            None => None,
        },
        None => None,
    };
    let (Some(rt), Some(provider)) = (runtime, provider) else {
        return Err(Error::new(409, "assistant.no_provider").detail(
            "No AI provider is set up. Turn on a local model or add your own key in Settings, Assistant.",
        ));
    };

    let allow_confirm = match &rt.resolver {
        Some(r) => rt.allow_confirm || r.allow_confirm(&ctx).await?,
        None => rt.allow_confirm,
    };
    let tools = KernelTools::new(&ctx, rt.profile, allow_confirm);
    let cfg = AgentConfig {
        allow_confirm,
        locale: locale.into(),
        today: time::OffsetDateTime::now_utc().date().to_string(),
        ..AgentConfig::default()
    };
    let out = run_agent(provider.as_ref(), &tools, &cfg, history, &message)
        .await
        .map_err(provider_error)?;
    tracing::info!(
        provider = %provider.answered_by().unwrap_or_else(|| provider.name().to_string()),
        steps = out.steps,
        flagged = out.flagged,
        confirms_blocked = out.confirms_blocked,
        tokens = out.usage.total(),
        "sb_assist.chat.send"
    );
    Ok(json!({
        "reply": out.reply,
        "provider": provider.answered_by().unwrap_or_else(|| provider.name().to_string()),
        "steps": out.steps,
        "stop": format!("{:?}", out.stop).to_lowercase(),
        "flagged": out.flagged,
        "confirms_blocked": out.confirms_blocked,
        "tool_trace": out.trace.iter().map(|t| json!({
            "tool": t.tool, "ok": t.ok, "code": t.code, "blocked": t.blocked,
        })).collect::<Vec<_>>(),
        "tokens": {"prompt": out.usage.prompt_tokens, "completion": out.usage.completion_tokens},
    }))
}

/// The kernel plugin of this crate. Registered by `sarbast-server`.
pub struct Plugin;

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast assistant".into(),
            depends_on: vec![],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        register_chat(r)
    }
}

/// Registers `sb_assist.chat.send`. `sarbast-aidraft`'s plugin calls this so that ONE `sb_assist`
/// plugin owns draft, settings and chat capabilities; `Plugin` above is for this crate's own tests.
pub fn register_chat(r: &mut Registrar) -> Result<()> {
    {
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.chat.send",
                "Ask the assistant",
                Tier::Draft,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["message"],
                    "properties": {
                        "message": {"type": "string", "minLength": 1, "maxLength": MAX_MESSAGE_CHARS},
                        "locale": {"type": "string", "enum": ["en", "fa", "ckb", "ar", "tr", "fr"]},
                        "history": {
                            "type": "array",
                            "maxItems": MAX_HISTORY,
                            "items": {
                                "type": "object",
                                "required": ["role", "text"],
                                "properties": {
                                    "role": {"type": "string", "enum": ["user", "assistant"]},
                                    "text": {"type": "string"}
                                }
                            }
                        }
                    }
                }),
            )
            .describe(
                "Send one chat message to the in-app assistant. It may read the books and create drafts \
                 for review; it never posts. Returns the reply and a trace of the tools it used.",
            )
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, input: Value| async move { chat_send(ctx, input).await }),
        );
    }
    Ok(())
}
