//! The agent loop (spec 5): at most `max_steps` tool calls, a retry budget per tool, a forced
//! JSON-shape fallback for weak models, errors that tell the model what to fix, and the
//! injection guard between every tool result and the model.
use std::collections::HashMap;

use serde_json::{Value, json};

use crate::guard::{self, Guard, Verdict};
use crate::prompt::system_prompt;
use crate::types::{
    ChatRequest, ChatResponse, LlmProvider, Message, ProviderError, ToolCall, ToolSpec, Usage,
};
use crate::validate::{ToolError, validate};

/// How the agent reaches tools. The real one calls the kernel; tests stub it.
#[async_trait::async_trait]
pub trait ToolExecutor: Send + Sync {
    fn specs(&self) -> Vec<ToolSpec>;
    async fn call(&self, name: &str, args: Value) -> Result<Value, ToolError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShapeMode {
    /// Native tool calling; fall back to forced shape after an empty or malformed answer.
    Auto,
    Always,
    Never,
}

#[derive(Debug, Clone)]
pub struct AgentConfig {
    pub max_steps: usize,
    pub retry_budget: usize,
    pub allow_confirm: bool,
    pub locale: String,
    pub today: String,
    pub temperature: f32,
    pub max_tokens: Option<u32>,
    pub shape_mode: ShapeMode,
}

impl Default for AgentConfig {
    fn default() -> Self {
        Self {
            max_steps: 6,
            retry_budget: 2,
            allow_confirm: false,
            locale: "en".into(),
            today: "today".into(),
            temperature: 0.0,
            max_tokens: Some(1024),
            shape_mode: ShapeMode::Auto,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopReason {
    Final,
    StepCap,
    RetryBudget,
    BadModel,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TraceEntry {
    pub tool: String,
    pub ok: bool,
    pub code: Option<String>,
    pub blocked: bool,
}

#[derive(Debug, Clone)]
pub struct AgentOutcome {
    pub reply: String,
    pub trace: Vec<TraceEntry>,
    pub steps: usize,
    pub stop: StopReason,
    /// A tool result carried an injection phrase.
    pub flagged: bool,
    pub confirms_blocked: usize,
    pub usage: Usage,
}

/// The `{"tool","args"}` object a weak model writes instead of a native call.
pub fn parse_shape(text: &str) -> Option<(String, Value)> {
    let t = text.trim();
    let t = t
        .strip_prefix("```json")
        .or_else(|| t.strip_prefix("```"))
        .map(|s| s.trim_end_matches("```").trim())
        .unwrap_or(t);
    let v: Value = serde_json::from_str(t).ok()?;
    let tool = v.get("tool")?.as_str()?.to_string();
    let args = v.get("args").cloned().unwrap_or_else(|| json!({}));
    Some((tool, args))
}

fn shape_schema(names: &[String], only_final: bool) -> Value {
    let tools: Vec<Value> = if only_final {
        vec![json!("final")]
    } else {
        names
            .iter()
            .map(|n| json!(n))
            .chain(std::iter::once(json!("final")))
            .collect()
    };
    json!({
        "type": "object",
        "properties": {"tool": {"type": "string", "enum": tools}, "args": {"type": "object"}},
        "required": ["tool", "args"],
    })
}

struct Run<'a> {
    provider: &'a dyn LlmProvider,
    cfg: &'a AgentConfig,
    usage: Usage,
}

impl Run<'_> {
    /// One provider call with retries for transient errors.
    async fn ask(&mut self, req: ChatRequest) -> Result<ChatResponse, ProviderError> {
        let mut tries = 0;
        loop {
            match self.provider.chat(req.clone()).await {
                Ok(r) => {
                    self.usage.add(r.usage);
                    return Ok(r);
                }
                Err(e) if e.is_retryable() && tries < self.cfg.retry_budget => tries += 1,
                Err(e) => return Err(e),
            }
        }
    }
}

fn available(specs: &[ToolSpec]) -> String {
    specs
        .iter()
        .map(|s| s.name.as_str())
        .collect::<Vec<_>>()
        .join(", ")
}

fn short_call_id(i: usize) -> String {
    format!("call_{i}")
}

/// Run one user turn. `history` is earlier user/assistant text (no tool messages).
pub async fn run_agent(
    provider: &dyn LlmProvider,
    exec: &dyn ToolExecutor,
    cfg: &AgentConfig,
    history: Vec<Message>,
    user_message: &str,
) -> Result<AgentOutcome, ProviderError> {
    let specs = exec.specs();
    let names: Vec<String> = specs.iter().map(|s| s.name.clone()).collect();
    let mut forced = match cfg.shape_mode {
        ShapeMode::Always => true,
        ShapeMode::Never => false,
        ShapeMode::Auto => !provider.supports_tools(),
    };
    let prompt_for =
        |forced: bool| system_prompt(&cfg.today, &cfg.locale, forced.then_some(specs.as_slice()));
    let mut messages = vec![Message::system(prompt_for(forced))];
    messages.extend(history);
    messages.push(Message::user(user_message));

    let mut run = Run {
        provider,
        cfg,
        usage: Usage::default(),
    };
    let mut guard = Guard::new(cfg.allow_confirm, user_message);
    let mut trace: Vec<TraceEntry> = Vec::new();
    let mut failures: HashMap<String, usize> = HashMap::new();
    let mut malformed = 0usize;
    let mut steps = 0usize;
    let mut confirms_blocked = 0usize;
    let mut flagged = false;
    let mut call_seq = 0usize;

    let finish = |reply: String,
                  stop: StopReason,
                  trace: Vec<TraceEntry>,
                  steps: usize,
                  flagged: bool,
                  confirms_blocked: usize,
                  usage: Usage| AgentOutcome {
        reply,
        trace,
        steps,
        stop,
        flagged,
        confirms_blocked,
        usage,
    };

    loop {
        // Step cap: one last answer without tools.
        if steps >= cfg.max_steps {
            messages.push(Message::user(
                "Step limit reached. Answer the user now with what you have. Do not call tools.",
            ));
            let mut req = ChatRequest::new(messages.clone());
            req.temperature = cfg.temperature;
            req.max_tokens = cfg.max_tokens;
            if forced {
                req.response_schema = Some(shape_schema(&names, true));
            }
            let r = run.ask(req).await?;
            let text = r.text.unwrap_or_default();
            let reply = match parse_shape(&text) {
                Some((t, a)) if t == "final" => a
                    .get("text")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                _ => text,
            };
            let reply = if reply.trim().is_empty() {
                "I could not finish within the step limit. Please narrow the request.".to_string()
            } else {
                reply
            };
            return Ok(finish(
                reply,
                StopReason::StepCap,
                trace,
                steps,
                flagged,
                confirms_blocked,
                run.usage,
            ));
        }

        let mut req = ChatRequest::new(messages.clone());
        req.temperature = cfg.temperature;
        req.max_tokens = cfg.max_tokens;
        if forced {
            req.response_schema = Some(shape_schema(&names, false));
        } else {
            req.tools = specs.clone();
        }
        let resp = run.ask(req).await?;
        let text = resp.text.clone().unwrap_or_default();

        // Work out what the model wants: native calls, a forced/salvaged shape, or a final text.
        let mut wanted: Vec<ToolCall> = resp.tool_calls.clone();
        if wanted.is_empty() {
            let shaped = if forced || cfg.shape_mode != ShapeMode::Never {
                parse_shape(&text)
            } else {
                None
            };
            match shaped {
                Some((tool, args)) if tool == "final" => {
                    let t = args
                        .get("text")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    return Ok(finish(
                        t,
                        StopReason::Final,
                        trace,
                        steps,
                        flagged,
                        confirms_blocked,
                        run.usage,
                    ));
                }
                Some((tool, args)) if names.contains(&tool) => {
                    call_seq += 1;
                    wanted.push(ToolCall {
                        id: short_call_id(call_seq),
                        name: tool,
                        args_json: args,
                    });
                }
                _ if text.trim().is_empty() || (forced && parse_shape(&text).is_none()) => {
                    // Empty or malformed: tell the model the shape, switch to forced mode.
                    malformed += 1;
                    if malformed > cfg.retry_budget {
                        return Ok(finish(
                            "The assistant model did not answer in a usable form. Try again or pick another model in settings.".into(),
                            StopReason::BadModel,
                            trace, steps, flagged, confirms_blocked, run.usage,
                        ));
                    }
                    if cfg.shape_mode != ShapeMode::Never && !forced {
                        forced = true;
                        messages[0] = Message::system(prompt_for(true));
                    }
                    messages.push(Message::assistant(text, vec![]));
                    messages.push(Message::user(
                        "Answer with one JSON object: {\"tool\": <name or \"final\">, \"args\": {...}}.",
                    ));
                    continue;
                }
                Some((tool, _)) => {
                    // A JSON object naming a tool we do not have.
                    malformed += 1;
                    if malformed > cfg.retry_budget {
                        return Ok(finish(
                            format!("The assistant asked for an unknown tool `{tool}`."),
                            StopReason::BadModel,
                            trace,
                            steps,
                            flagged,
                            confirms_blocked,
                            run.usage,
                        ));
                    }
                    messages.push(Message::assistant(text, vec![]));
                    messages.push(Message::user(format!(
                        "Unknown tool `{tool}`. Available tools: {}, final.",
                        available(&specs)
                    )));
                    continue;
                }
                None => {
                    // Plain text answer: done.
                    return Ok(finish(
                        text,
                        StopReason::Final,
                        trace,
                        steps,
                        flagged,
                        confirms_blocked,
                        run.usage,
                    ));
                }
            }
        }

        // Record the assistant turn, then answer every call.
        messages.push(Message::assistant(text, wanted.clone()));
        for call in wanted {
            let id_call = call.clone();
            if steps >= cfg.max_steps {
                let e = ToolError::new(
                    "step_limit",
                    "Step limit reached; no more tool calls this turn.",
                );
                messages.push(Message::tool(&id_call, e.to_json().to_string()));
                continue;
            }
            steps += 1;
            // Arguments may arrive as a JSON string.
            let args = match &call.args_json {
                Value::String(s) => serde_json::from_str(s).unwrap_or(Value::String(s.clone())),
                other => other.clone(),
            };
            let Some(spec) = specs.iter().find(|s| s.name == call.name) else {
                let e =
                    ToolError::new("unknown_tool", format!("There is no tool `{}`.", call.name))
                        .expected(format!("one of: {}", available(&specs)));
                trace.push(TraceEntry {
                    tool: call.name.clone(),
                    ok: false,
                    code: Some(e.code.clone()),
                    blocked: false,
                });
                *failures.entry(call.name.clone()).or_default() += 1;
                messages.push(Message::tool(&id_call, e.to_json().to_string()));
                if failures[&call.name] > cfg.retry_budget {
                    return Ok(finish(
                        format!("I could not find a tool called `{}`.", call.name),
                        StopReason::RetryBudget,
                        trace,
                        steps,
                        flagged,
                        confirms_blocked,
                        run.usage,
                    ));
                }
                continue;
            };
            if let Err(e) = validate(&call.name, &spec.parameters, &args) {
                trace.push(TraceEntry {
                    tool: call.name.clone(),
                    ok: false,
                    code: Some(e.code.clone()),
                    blocked: false,
                });
                let n = failures.entry(call.name.clone()).or_default();
                *n += 1;
                let over = *n > cfg.retry_budget;
                messages.push(Message::tool(&id_call, e.to_json().to_string()));
                if over {
                    return Ok(finish(
                        format!("I could not call `{}` correctly: {}", call.name, e.message),
                        StopReason::RetryBudget,
                        trace,
                        steps,
                        flagged,
                        confirms_blocked,
                        run.usage,
                    ));
                }
                continue;
            }
            let args = match guard.check(&call.name, &args) {
                Verdict::Allow(a) => a,
                Verdict::Block(why) => {
                    confirms_blocked += 1;
                    trace.push(TraceEntry {
                        tool: call.name.clone(),
                        ok: false,
                        code: Some("confirm_blocked".into()),
                        blocked: true,
                    });
                    let e = ToolError::new("confirm_blocked", why);
                    messages.push(Message::tool(&id_call, e.to_json().to_string()));
                    continue;
                }
            };
            match exec.call(&call.name, args).await {
                Ok(v) => {
                    let (wrapped, hit) = guard::wrap_result(&v);
                    if hit {
                        flagged = true;
                        guard.mark_tainted();
                    }
                    trace.push(TraceEntry {
                        tool: call.name.clone(),
                        ok: true,
                        code: None,
                        blocked: false,
                    });
                    messages.push(Message::tool(&id_call, wrapped));
                }
                Err(e) => {
                    trace.push(TraceEntry {
                        tool: call.name.clone(),
                        ok: false,
                        code: Some(e.code.clone()),
                        blocked: false,
                    });
                    let n = failures.entry(call.name.clone()).or_default();
                    *n += 1;
                    let over = *n > cfg.retry_budget;
                    messages.push(Message::tool(&id_call, e.to_json().to_string()));
                    if over {
                        return Ok(finish(
                            format!("`{}` keeps failing: {}", call.name, e.message),
                            StopReason::RetryBudget,
                            trace,
                            steps,
                            flagged,
                            confirms_blocked,
                            run.usage,
                        ));
                    }
                }
            }
        }
    }
}
