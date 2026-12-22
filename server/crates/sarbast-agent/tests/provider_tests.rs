//! Provider conformance over recorded fixtures. No real network is used.
use std::sync::Arc;

use sarbast_agent::http::FixtureTransport;
use sarbast_agent::ollama::{OllamaConfig, OllamaProvider};
use sarbast_agent::openai::{OpenAiCompatProvider, OpenAiConfig, Secret};
use sarbast_agent::{ChatRequest, LlmProvider, Message, ProviderError, ToolSpec};
use serde_json::json;

fn fx(text: &str) -> Arc<FixtureTransport> {
    Arc::new(FixtureTransport::from_json(text).expect("fixture"))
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

fn ollama(f: &Arc<FixtureTransport>) -> OllamaProvider {
    OllamaProvider::with_transport(OllamaConfig::new("qwen3:8b"), f.clone())
}

fn openai_cfg() -> OpenAiConfig {
    let mut c = OpenAiConfig::new("http://localhost:1234", "local-model");
    c.enabled = true;
    c.api_key = Some(Secret::new("sk-test-123"));
    c
}

#[tokio::test]
async fn ollama_tool_call() {
    let f = fx(include_str!("fixtures/ollama_tool_call.json"));
    let r = ollama(&f).chat(req()).await.unwrap();
    assert_eq!(r.tool_calls.len(), 1);
    assert_eq!(r.tool_calls[0].name, "sb_assist__text__parse");
    assert_eq!(r.tool_calls[0].args_json["text"], "paid 50 for fuel");
    assert_eq!(r.usage.prompt_tokens, 120);
    let seen = f.requests();
    assert_eq!(seen[0].body["think"], json!(false));
    assert_eq!(seen[0].body["stream"], json!(false));
    assert!(seen[0].url.ends_with("/api/chat"));
    assert!(seen[0].body["tools"].is_array());
}

#[tokio::test]
async fn ollama_text_and_schema_format() {
    let f = fx(include_str!("fixtures/ollama_forced_shape.json"));
    let mut r = req();
    r.tools.clear();
    r.response_schema = Some(json!({"type": "object", "required": ["tool", "args"]}));
    let out = ollama(&f).chat(r).await.unwrap();
    assert!(out.text.unwrap().contains("final"));
    assert_eq!(f.requests()[0].body["format"]["required"][0], "tool");

    let f = fx(include_str!("fixtures/ollama_text.json"));
    let out = ollama(&f).chat(req()).await.unwrap();
    assert_eq!(out.text.as_deref(), Some("Draft ready for review."));
    assert!(out.tool_calls.is_empty());
}

#[tokio::test]
async fn ollama_http_error_is_status() {
    let f = fx(include_str!("fixtures/ollama_error_500.json"));
    let e = ollama(&f).chat(req()).await.unwrap_err();
    assert!(matches!(e, ProviderError::Status { status: 500, .. }));
    assert!(e.is_retryable());
}

#[tokio::test]
async fn openai_tool_call_sends_bearer_and_parses() {
    let f = fx(include_str!("fixtures/openai_tool_call.json"));
    let p = OpenAiCompatProvider::with_transport(openai_cfg(), f.clone()).unwrap();
    let r = p.chat(req()).await.unwrap();
    assert_eq!(r.tool_calls[0].name, "sb_assist__text__parse");
    assert_eq!(r.tool_calls[0].args_json["text"], "paid 50 for fuel");
    assert_eq!(r.usage.completion_tokens, 18);
    let seen = f.requests();
    assert!(seen[0].url.ends_with("/v1/chat/completions"));
    assert!(
        seen[0]
            .headers
            .iter()
            .any(|(k, v)| k.eq_ignore_ascii_case("authorization") && v == "Bearer sk-test-123")
    );
}

#[tokio::test]
async fn openai_text_and_429() {
    let f = fx(include_str!("fixtures/openai_text.json"));
    let p = OpenAiCompatProvider::with_transport(openai_cfg(), f).unwrap();
    assert_eq!(
        p.chat(req()).await.unwrap().text.as_deref(),
        Some("Draft ready for review.")
    );

    let f = fx(include_str!("fixtures/openai_error_429.json"));
    let p = OpenAiCompatProvider::with_transport(openai_cfg(), f).unwrap();
    let e = p.chat(req()).await.unwrap_err();
    assert!(matches!(e, ProviderError::Status { status: 429, .. }));
}

#[test]
fn openai_is_off_by_default_and_needs_egress_ack() {
    let f = fx(r#"{"fixtures":[]}"#);
    let off = OpenAiConfig::new("http://localhost:1234", "m");
    assert!(!off.enabled);
    assert!(matches!(
        OpenAiCompatProvider::with_transport(off, f.clone()),
        Err(ProviderError::Disabled(_))
    ));
    let mut hosted = OpenAiConfig::new("https://api.example.com", "m");
    hosted.enabled = true;
    assert!(matches!(
        OpenAiCompatProvider::with_transport(hosted.clone(), f.clone()),
        Err(ProviderError::Disabled(_))
    ));
    assert!(sarbast_agent::openai::egress_warning("https://api.example.com").is_some());
    assert!(sarbast_agent::openai::egress_warning("http://localhost:1234").is_none());
    hosted.egress_acknowledged = true;
    assert!(OpenAiCompatProvider::with_transport(hosted, f).is_ok());
}

#[test]
fn secret_never_prints() {
    let s = Secret::new("sk-live-abcdef");
    assert!(!format!("{s:?}").contains("abcdef"));
    assert!(!format!("{:?}", openai_cfg()).contains("sk-test-123"));
}

#[test]
fn is_local_base_parses_the_url() {
    use sarbast_agent::openai::is_local_base;
    for ok in [
        "http://localhost:1234",
        "http://LOCALHOST:1234/v1",
        "http://localhost./v1",
        "https://127.0.0.1",
        "http://127.0.0.1:8080/x",
        "http://127.1.2.3/",
        "http://[::1]:11434/",
        "http://[0:0:0:0:0:0:0:1]/",
        "",
    ] {
        assert!(is_local_base(ok), "{ok} should be local");
    }
    for bad in [
        "http://localhost@evil.example/",
        "http://127.0.0.1@evil.example/",
        "http://user:pw@localhost/",
        "http://127.0.0.1.evil.example/",
        "http://localhost.evil.example/",
        "http://evil.example/localhost",
        "http://evil.example?x=localhost",
        "http://localhost\\@evil.example/",
        "ftp://localhost/",
        "https://api.example.com",
        "http://[2001:db8::1]/",
        "http://0x7f.0.0.1/",
    ] {
        assert!(!is_local_base(bad), "{bad} must not be local");
    }
}

#[test]
fn validate_base_url_rejects_bad_urls() {
    use sarbast_agent::openai::validate_base_url;
    for ok in [
        "",
        "http://localhost:1234",
        "https://api.example.com/v1",
        "http://[::1]:11434",
    ] {
        assert!(validate_base_url(ok).is_ok(), "{ok}");
    }
    for bad in [
        "localhost:1234",
        "file:///etc/passwd",
        "ftp://example.com",
        "http://user:pw@example.com",
        "http://localhost@evil.example/",
        "https://",
        "http:///path",
        "http://exa mple.com",
        "javascript://x",
    ] {
        assert!(validate_base_url(bad).is_err(), "{bad} must be refused");
    }
}
