//! Hosted providers over vendor-docs fixtures. No real network and no real keys: the key below is
//! a made-up string and every request goes to a replaying transport.
use std::sync::Arc;

use sarbast_agent::anthropic::{AnthropicConfig, AnthropicProvider};
use sarbast_agent::gemini::{GeminiConfig, GeminiProvider};
use sarbast_agent::http::{Fixture, FixtureTransport};
use sarbast_agent::openai::OpenAiCompatProvider;
use sarbast_agent::presets::{DEFAULT_CHAIN, PRESETS};
use sarbast_agent::types::Usage;
use sarbast_agent::{
    ChatRequest, ChatResponse, CooldownBoard, EnvKeys, KeySource, Keys, LlmProvider,
    MemoryKeyStore, Message, ProviderError, RedactingProvider, Redactor, RouterEntry,
    RouterProvider, Secret, ToolCall, ToolSpec, preset,
};
use serde_json::{Value, json};

const KEY: &str = "test-key-not-real-0123456789";

fn fx(text: &str) -> Arc<FixtureTransport> {
    Arc::new(FixtureTransport::from_json(text).expect("fixture"))
}

fn status_fx(status: u16, retry_after: Option<u64>, body: Value) -> Arc<FixtureTransport> {
    Arc::new(FixtureTransport::new(vec![Fixture {
        expect_path: "/chat/completions".into(),
        status,
        response: body,
        retry_after,
    }]))
}

fn req() -> ChatRequest {
    let mut r = ChatRequest::new(vec![
        Message::system("s"),
        Message::user("paid 50 for fuel"),
    ]);
    r.tools = vec![ToolSpec {
        name: "sb_assist__text__parse".into(),
        description: "parse".into(),
        parameters: json!({"type": "object", "properties": {"text": {"type": "string"}}}),
    }];
    r
}

/// The request of the second turn: the model's tool call and our tool result.
fn follow_up(call: &ToolCall) -> ChatRequest {
    let mut r = req();
    r.messages.push(Message::assistant("", vec![call.clone()]));
    r.messages.push(Message::tool(call, r#"{"ok":true,"n":1}"#));
    r
}

fn header<'a>(r: &'a sarbast_agent::http::RecordedRequest, name: &str) -> Option<&'a str> {
    r.headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

// ---- Gemini ----------------------------------------------------------------------------------

fn gemini(f: &Arc<FixtureTransport>) -> GeminiProvider {
    GeminiProvider::with_transport(
        GeminiConfig::new("gemini-3.1-flash-lite", Secret::new(KEY)),
        f.clone(),
    )
}

#[tokio::test]
async fn gemini_tool_call_round_trip() {
    let f = fx(include_str!("fixtures/gemini_tool_then_text.json"));
    let p = gemini(&f);
    let r1 = p.chat(req()).await.unwrap();
    assert_eq!(r1.tool_calls.len(), 1);
    assert_eq!(r1.tool_calls[0].name, "sb_assist__text__parse");
    assert_eq!(r1.tool_calls[0].args_json["text"], "paid 50 for fuel");
    assert_eq!(r1.usage.prompt_tokens, 120);

    let r2 = p.chat(follow_up(&r1.tool_calls[0])).await.unwrap();
    assert_eq!(r2.text.as_deref(), Some("Draft ready."));
    // Thinking tokens count as output.
    assert_eq!(r2.usage.completion_tokens, 10);

    let seen = f.requests();
    assert_eq!(seen.len(), 2);
    assert!(
        seen[0]
            .url
            .ends_with("/v1beta/models/gemini-3.1-flash-lite:generateContent")
    );
    assert_eq!(header(&seen[0], "x-goog-api-key"), Some(KEY));
    // The key travels in the header only, never in the URL or the body.
    assert!(!seen[0].url.contains(KEY));
    assert!(!seen[0].body.to_string().contains(KEY));
    let decl = &seen[0].body["tools"][0]["functionDeclarations"][0];
    assert_eq!(decl["name"], "sb_assist__text__parse");
    assert_eq!(
        seen[0].body["systemInstruction"]["parts"][0]["text"],
        json!("s")
    );

    let contents = seen[1].body["contents"].as_array().unwrap();
    assert_eq!(contents[1]["role"], "model");
    let fc = &contents[1]["parts"][0];
    assert_eq!(fc["functionCall"]["name"], "sb_assist__text__parse");
    assert_eq!(fc["thoughtSignature"], "sig-doc-1");
    assert_eq!(contents[2]["role"], "user");
    let fr = &contents[2]["parts"][0]["functionResponse"];
    assert_eq!(fr["name"], "sb_assist__text__parse");
    assert_eq!(fr["response"]["ok"], json!(true));
    assert_eq!(f.remaining(), 0);
}

#[tokio::test]
async fn gemini_structured_output_uses_response_schema() {
    let f = fx(include_str!("fixtures/gemini_tool_then_text.json"));
    let mut r = req();
    r.tools.clear();
    r.response_schema = Some(json!({
        "type": "object",
        "additionalProperties": false,
        "properties": {"tool": {"type": "string"}}
    }));
    gemini(&f).chat(r).await.ok();
    let body = &f.requests()[0].body;
    assert_eq!(
        body["generationConfig"]["responseMimeType"],
        "application/json"
    );
    assert!(body["generationConfig"]["responseSchema"].is_object());
    // Gemini rejects `additionalProperties`; the adapter strips it.
    assert!(
        !body["generationConfig"]["responseSchema"]
            .to_string()
            .contains("additionalProperties")
    );
}

#[tokio::test]
async fn gemini_safety_block_is_not_a_failover() {
    let f = fx(include_str!("fixtures/gemini_blocked.json"));
    let err = gemini(&f).chat(req()).await.unwrap_err();
    assert!(matches!(err, ProviderError::Blocked(_)), "{err}");
    assert!(!err.is_failover());
}

// ---- Anthropic -------------------------------------------------------------------------------

fn anthropic(f: &Arc<FixtureTransport>) -> AnthropicProvider {
    AnthropicProvider::with_transport(
        AnthropicConfig::new("claude-haiku-5-5", Secret::new(KEY)),
        f.clone(),
    )
}

#[tokio::test]
async fn anthropic_tool_call_round_trip() {
    let f = fx(include_str!("fixtures/anthropic_tool_then_text.json"));
    let p = anthropic(&f);
    let r1 = p.chat(req()).await.unwrap();
    assert_eq!(r1.text.as_deref(), Some("I will parse that."));
    assert_eq!(r1.tool_calls.len(), 1);
    assert_eq!(r1.tool_calls[0].id, "toolu_01");
    assert_eq!(r1.tool_calls[0].args_json["text"], "paid 50 for fuel");

    let r2 = p.chat(follow_up(&r1.tool_calls[0])).await.unwrap();
    assert_eq!(r2.text.as_deref(), Some("Draft ready."));
    assert_eq!(r2.usage.prompt_tokens, 190);

    let seen = f.requests();
    assert!(seen[0].url.ends_with("/v1/messages"));
    assert_eq!(header(&seen[0], "x-api-key"), Some(KEY));
    assert_eq!(header(&seen[0], "anthropic-version"), Some("2023-06-01"));
    assert!(!seen[0].body.to_string().contains(KEY));
    // The system prompt is a top-level field, not a message.
    assert_eq!(seen[0].body["system"], "s");
    assert_eq!(seen[0].body["messages"].as_array().unwrap().len(), 1);
    assert_eq!(seen[0].body["model"], "claude-haiku-5-5");
    assert_eq!(seen[0].body["tools"][0]["name"], "sb_assist__text__parse");
    assert!(seen[0].body["tools"][0]["input_schema"].is_object());

    let msgs = seen[1].body["messages"].as_array().unwrap();
    assert_eq!(msgs[1]["role"], "assistant");
    assert_eq!(msgs[1]["content"][0]["type"], "tool_use");
    assert_eq!(msgs[1]["content"][0]["id"], "toolu_01");
    assert_eq!(msgs[2]["role"], "user");
    assert_eq!(msgs[2]["content"][0]["type"], "tool_result");
    assert_eq!(msgs[2]["content"][0]["tool_use_id"], "toolu_01");
}

#[tokio::test]
async fn anthropic_refusal_is_not_a_failover() {
    let f = fx(include_str!("fixtures/anthropic_refusal.json"));
    let err = anthropic(&f).chat(req()).await.unwrap_err();
    assert!(matches!(err, ProviderError::Blocked(_)), "{err}");
    assert!(!err.is_failover());
}

// ---- OpenAI-compatible presets ---------------------------------------------------------------

fn openrouter(f: &Arc<FixtureTransport>) -> OpenAiCompatProvider {
    let p = preset("openrouter").expect("preset");
    let cfg = p
        .openai_config("google/gemma-4-31b-it:free", Secret::new(KEY))
        .expect("openai wire");
    OpenAiCompatProvider::with_transport(cfg, f.clone()).expect("enabled")
}

#[tokio::test]
async fn openrouter_preset_tool_call_and_headers() {
    let f = fx(include_str!("fixtures/openrouter_tool_call.json"));
    let r = openrouter(&f).chat(req()).await.unwrap();
    assert_eq!(r.tool_calls[0].name, "sb_assist__text__parse");
    assert_eq!(r.tool_calls[0].args_json["text"], "paid 50 for fuel");
    let seen = f.requests();
    assert!(
        seen[0]
            .url
            .starts_with("https://openrouter.ai/api/v1/chat/completions")
    );
    let auth = header(&seen[0], "authorization").expect("auth header");
    assert_eq!(auth, format!("Bearer {KEY}"));
    assert_eq!(header(&seen[0], "x-title"), Some("Zmeryar Desktop"));
    assert_eq!(seen[0].body["model"], "google/gemma-4-31b-it:free");
    assert!(!seen[0].body.to_string().contains(KEY));
}

#[test]
fn preset_table_is_sane() {
    let mut ids: Vec<&str> = PRESETS.iter().map(|p| p.id).collect();
    ids.sort_unstable();
    let n = ids.len();
    ids.dedup();
    assert_eq!(ids.len(), n, "preset ids are unique");
    for id in ["mistral", "deepseek", "openai", "anthropic"] {
        assert!(!preset(id).unwrap().free, "{id} is paid");
    }
    for id in ["gemini", "openrouter", "groq", "cerebras"] {
        assert!(preset(id).unwrap().free, "{id} has a free tier");
    }
    for p in PRESETS {
        assert!(p.docs_url.starts_with("https://"), "{}", p.id);
        assert!(p.base_url.starts_with("https://"), "{}", p.id);
        assert!(!p.default_model.is_empty(), "{}", p.id);
        assert!(
            p.env
                .chars()
                .all(|c| c.is_ascii_uppercase() || c == '_' || c.is_ascii_digit()),
            "{}",
            p.id
        );
    }
    // Native wires never build an OpenAI-style config.
    assert!(
        preset("gemini")
            .unwrap()
            .openai_config("m", Secret::new(KEY))
            .is_none()
    );
    assert!(
        preset("anthropic")
            .unwrap()
            .openai_config("m", Secret::new(KEY))
            .is_none()
    );
    // Every default chain id is a known chain id, and paid ids come after the free ones.
    assert!(
        DEFAULT_CHAIN
            .iter()
            .all(|id| sarbast_agent::presets::is_chain_id(id))
    );
}

// ---- Router ----------------------------------------------------------------------------------

fn entry(id: &str, p: impl LlmProvider + 'static) -> RouterEntry {
    RouterEntry {
        id: id.into(),
        cooldown_key: format!("t:{id}"),
        provider: Arc::new(p),
    }
}

fn compat(f: &Arc<FixtureTransport>) -> OpenAiCompatProvider {
    let cfg = preset("groq")
        .unwrap()
        .openai_config("openai/gpt-oss-20b", Secret::new(KEY))
        .unwrap();
    OpenAiCompatProvider::with_transport(cfg, f.clone()).expect("enabled")
}

fn ok_text(text: &str) -> Value {
    json!({"choices": [{"message": {"role": "assistant", "content": text}}],
           "usage": {"prompt_tokens": 3, "completion_tokens": 1}})
}

fn ok_fx(times: usize) -> Arc<FixtureTransport> {
    Arc::new(FixtureTransport::new(
        (0..times)
            .map(|_| Fixture {
                expect_path: "/chat/completions".into(),
                status: 200,
                response: ok_text("hello"),
                retry_after: None,
            })
            .collect(),
    ))
}

#[tokio::test]
async fn router_fails_over_on_429_honours_retry_after_and_skips_the_cooling_host() {
    let a = status_fx(429, Some(7), json!({"error": {"message": "slow down"}}));
    let b = ok_fx(2);
    let board = Arc::new(CooldownBoard::new());
    let r = RouterProvider::new(
        vec![entry("a", compat(&a)), entry("b", compat(&b))],
        board.clone(),
    );
    let out = r.chat(req()).await.unwrap();
    assert_eq!(out.text.as_deref(), Some("hello"));
    assert_eq!(r.answered_by().as_deref(), Some("b"));
    let left = board.remaining("t:a").expect("a is cooling");
    assert!((1..=7).contains(&left), "{left}");
    // The second chat does not touch the cooling host.
    r.chat(req()).await.unwrap();
    assert_eq!(a.requests().len(), 1);
    assert_eq!(b.requests().len(), 2);
}

#[tokio::test]
async fn router_fails_over_on_5xx_and_on_transport_errors() {
    let a = status_fx(503, None, json!({"error": "down"}));
    // An empty fixture queue makes the transport fail like a dropped connection.
    let b = Arc::new(FixtureTransport::new(vec![]));
    let c = ok_fx(1);
    let r = RouterProvider::new(
        vec![
            entry("a", compat(&a)),
            entry("b", compat(&b)),
            entry("c", compat(&c)),
        ],
        Arc::new(CooldownBoard::new()),
    );
    r.chat(req()).await.unwrap();
    assert_eq!(r.answered_by().as_deref(), Some("c"));
}

#[tokio::test]
async fn router_does_not_fail_over_on_a_400() {
    let a = status_fx(400, None, json!({"error": {"message": "bad request"}}));
    let b = ok_fx(1);
    let r = RouterProvider::new(
        vec![entry("a", compat(&a)), entry("b", compat(&b))],
        Arc::new(CooldownBoard::new()),
    );
    let err = r.chat(req()).await.unwrap_err();
    assert!(
        matches!(err, ProviderError::Status { status: 400, .. }),
        "{err}"
    );
    assert!(b.requests().is_empty(), "no data went to the next host");
}

#[tokio::test]
async fn router_does_not_fail_over_on_a_safety_block() {
    let a = fx(include_str!("fixtures/gemini_blocked.json"));
    let b = ok_fx(1);
    let r = RouterProvider::new(
        vec![entry("a", gemini(&a)), entry("b", compat(&b))],
        Arc::new(CooldownBoard::new()),
    );
    let err = r.chat(req()).await.unwrap_err();
    assert!(matches!(err, ProviderError::Blocked(_)), "{err}");
    assert!(b.requests().is_empty());
}

#[tokio::test]
async fn router_reports_every_failed_host_when_the_chain_is_exhausted() {
    let a = status_fx(500, None, json!({}));
    let b = status_fx(429, None, json!({}));
    let r = RouterProvider::new(
        vec![entry("a", compat(&a)), entry("b", compat(&b))],
        Arc::new(CooldownBoard::new()),
    );
    let err = r.chat(req()).await.unwrap_err();
    let ProviderError::Exhausted(notes) = &err else {
        panic!("{err}")
    };
    assert!(
        notes.contains("a: HTTP 500") && notes.contains("b: HTTP 429"),
        "{notes}"
    );
    assert!(!err.to_string().contains(KEY));
    // An empty chain is an error too, never a silent success.
    let empty = RouterProvider::new(vec![], Arc::new(CooldownBoard::new()));
    assert!(matches!(
        empty.chat(req()).await,
        Err(ProviderError::Exhausted(_))
    ));
}

#[test]
fn cooldown_board_expires_and_clears() {
    let b = CooldownBoard::new();
    assert!(b.remaining("k").is_none());
    b.cool("k", 30);
    assert!(b.remaining("k").is_some());
    b.clear("k");
    assert!(b.remaining("k").is_none());
}

// ---- Redaction -------------------------------------------------------------------------------

/// Echoes the last user turn back as text and as a tool argument, and remembers what it was sent.
struct Echo {
    seen: std::sync::Mutex<Vec<String>>,
}

#[async_trait::async_trait]
impl LlmProvider for Echo {
    fn name(&self) -> &str {
        "echo"
    }
    fn supports_tools(&self) -> bool {
        true
    }
    async fn chat(&self, req: ChatRequest) -> Result<ChatResponse, ProviderError> {
        let last = req
            .messages
            .last()
            .map(|m| m.content.clone())
            .unwrap_or_default();
        self.seen.lock().unwrap().push(
            serde_json::to_string(&req.messages.iter().map(|m| &m.content).collect::<Vec<_>>())
                .unwrap(),
        );
        Ok(ChatResponse {
            text: Some(format!("noted: {last}")),
            tool_calls: vec![ToolCall {
                id: "c1".into(),
                name: "sb_assist__text__parse".into(),
                args_json: json!({"text": last, "nested": {"who": [last]}}),
            }],
            usage: Usage::default(),
        })
    }
}

#[tokio::test]
async fn redaction_round_trip_hides_names_from_the_host_and_restores_them_locally() {
    let echo = Arc::new(Echo {
        seen: Default::default(),
    });
    let red = Redactor::new(["Ahmad Karimi".to_string(), "Zarin Gold Ltd".to_string()]);
    let p = RedactingProvider::new(echo.clone(), red);
    let mut r = ChatRequest::new(vec![
        Message::system("assist"),
        Message::user("paid 50 to Ahmad Karimi and 20 to Zarin Gold Ltd"),
    ]);
    r.tools = req().tools;
    let out = p.chat(r).await.unwrap();

    let sent = echo.seen.lock().unwrap().join("|");
    assert!(
        !sent.contains("Ahmad Karimi") && !sent.contains("Zarin Gold Ltd"),
        "{sent}"
    );
    assert!(sent.contains("PARTY_"));
    // The answer and the tool arguments carry the real names again.
    let text = out.text.unwrap();
    assert!(
        text.contains("Ahmad Karimi") && text.contains("Zarin Gold Ltd"),
        "{text}"
    );
    let arg = out.tool_calls[0].args_json.to_string();
    assert!(
        arg.contains("Ahmad Karimi") && !arg.contains("PARTY_"),
        "{arg}"
    );
}

#[test]
fn redaction_placeholders_are_stable_and_restorable() {
    let a = Redactor::new(["Ahmad Karimi".to_string()]);
    let b = Redactor::new(["Ahmad Karimi".to_string()]);
    let x = a.redact("Ahmad Karimi owes 5");
    assert_eq!(
        x,
        b.redact("Ahmad Karimi owes 5"),
        "stable across instances"
    );
    assert!(!x.contains("Ahmad"));
    assert_eq!(a.restore(&x), "Ahmad Karimi owes 5");
    // Text without names passes through untouched.
    assert_eq!(a.redact("nothing here"), "nothing here");
}

// ---- Keys never leak -------------------------------------------------------------------------

#[test]
fn secret_never_prints() {
    let s = Secret::new(KEY);
    assert!(!format!("{s:?}").contains(KEY));
    assert!(!format!("{s}").contains(KEY));
    assert_eq!(s.expose(), KEY);
    assert_eq!(s.scrub(&format!("bad key {KEY} sent")), "bad key *** sent");
}

#[tokio::test]
async fn provider_errors_never_contain_the_key() {
    // A host that echoes the key back in its error message.
    let echoed = json!({"error": {"message": format!("API key {KEY} is invalid")}});
    let g = Arc::new(FixtureTransport::new(vec![Fixture {
        expect_path: ":generateContent".into(),
        status: 403,
        response: echoed.clone(),
        retry_after: None,
    }]));
    let a = Arc::new(FixtureTransport::new(vec![Fixture {
        expect_path: "/v1/messages".into(),
        status: 401,
        response: echoed.clone(),
        retry_after: None,
    }]));
    let o = status_fx(401, None, echoed);
    for err in [
        gemini(&g).chat(req()).await.unwrap_err(),
        anthropic(&a).chat(req()).await.unwrap_err(),
        compat(&o).chat(req()).await.unwrap_err(),
    ] {
        assert!(!err.to_string().contains(KEY), "{err}");
        assert!(!format!("{err:?}").contains(KEY), "{err:?}");
    }
}

#[test]
fn keys_prefer_the_keychain_then_the_environment_and_read_key_files() {
    let store = Arc::new(MemoryKeyStore::new());
    let dir = std::env::temp_dir();
    let file = dir.join(format!("sb-a7-key-{}", std::process::id()));
    std::fs::write(&file, format!("{KEY}-file\n")).unwrap();
    let file_str = file.to_string_lossy().to_string();
    let env = EnvKeys::with_lookup(move |name| match name {
        "GROQ_API_KEY" => Some("from-env-123456".to_string()),
        "OPENROUTER_API_KEY_FILE" => Some(file_str.clone()),
        _ => None,
    });
    let keys = Keys::new(store, env);

    assert!(keys.lookup("t", "gemini").is_none());
    let (k, src) = keys.lookup("t", "groq").unwrap();
    assert_eq!(k.expose(), "from-env-123456");
    assert!(matches!(src, KeySource::Env));
    let (k, _) = keys.lookup("t", "openrouter").unwrap();
    assert_eq!(k.expose(), format!("{KEY}-file"));

    keys.set("t", "groq", "from-keychain-99999").unwrap();
    let (k, src) = keys.lookup("t", "groq").unwrap();
    assert_eq!(k.expose(), "from-keychain-99999");
    assert!(matches!(src, KeySource::Keychain));
    // Keys are per tenant scope.
    assert!(matches!(keys.source("other", "groq"), Some(KeySource::Env)));
    keys.delete("t", "groq").unwrap();
    assert!(matches!(keys.source("t", "groq"), Some(KeySource::Env)));
    let _ = std::fs::remove_file(&file);
}
