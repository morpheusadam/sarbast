//! Hosted providers through the real kernel: egress consent, keys, the one-call test button and
//! the router chain (needs the test database). No network and no real key: the key store is in
//! memory and every HTTP call is a fixture replay.
use std::sync::Arc;

use sarbast_agent::http::{Fixture, FixtureTransport};
use sarbast_agent::{EnvKeys, Keys, MemoryKeyStore};
use sarbast_aidraft::hosted::install_test_hooks;
use sarbast_posting::st;
use sarbast_testkit::harness;
use serde_json::{Value, json};

const KEY_A: &str = "test-key-gemini-not-real-0001";
const KEY_B: &str = "test-key-groq-not-real-0002";

fn fixture(path: &str, status: u16, retry_after: Option<u64>, response: Value) -> Fixture {
    Fixture {
        expect_path: path.into(),
        status,
        response,
        retry_after,
    }
}

fn gemini_text(t: &str) -> Value {
    json!({"candidates": [{"content": {"role": "model", "parts": [{"text": t}]},
                           "finishReason": "STOP"}],
           "usageMetadata": {"promptTokenCount": 5, "candidatesTokenCount": 1}})
}

fn openai_text(t: &str) -> Value {
    json!({"choices": [{"message": {"role": "assistant", "content": t}}],
           "usage": {"prompt_tokens": 5, "completion_tokens": 1}})
}

#[tokio::test]
async fn hosted_consent_keys_test_button_and_router_failover() {
    let Some(h) = harness!() else { return };
    let transport = Arc::new(FixtureTransport::new(vec![
        // 1: the "Test connection" click on Gemini
        fixture(":generateContent", 200, None, gemini_text("ok")),
        // 2: the chat; Gemini is rate limited ...
        fixture(
            ":generateContent",
            429,
            Some(5),
            json!({"error": {"message": "quota"}}),
        ),
        // 3: ... so Groq answers
        fixture(
            "/chat/completions",
            200,
            None,
            openai_text("Noted: 500 from Ali."),
        ),
    ]));
    install_test_hooks(
        Keys::new(
            Arc::new(MemoryKeyStore::new()),
            EnvKeys::with_lookup(|_| None),
        ),
        transport.clone(),
    );
    let save = |v: Value| h.exec(&h.admin, "sb_assist.settings.save", json!({"settings": v}));

    // A hosted provider cannot be enabled before the data-leaves-this-machine warning is accepted.
    assert!(
        save(json!({"ai.provider": "router",
            "ai.hosted": {"providers": {"gemini": {"enabled": true}}}}))
        .await
        .is_err()
    );
    // Unknown ids and fields are refused.
    assert!(
        save(json!({"ai.hosted": {"chain": ["gemini", "nope"]}}))
            .await
            .is_err()
    );
    save(json!({"ai.provider": "router",
    "ai.hosted": {
        "chain": ["gemini", "groq"],
        "providers": {
            "gemini": {"enabled": true, "egress_ack": true},
            "groq": {"enabled": true, "egress_ack": true}
        }}}))
    .await
    .expect("consent saved");

    // Enabled but no key yet: nothing can answer, nothing is sent.
    let msg = json!({"message": "received 500 from Ali", "locale": "en"});
    let e = h
        .exec(&h.admin, "sb_assist.chat.send", msg.clone())
        .await
        .expect_err("no key");
    assert_eq!(e.code, "assistant.no_provider");
    assert!(transport.requests().is_empty());

    // Keys: a bad one is refused, good ones go to the (memory) key store.
    let e = h
        .exec(
            &h.admin,
            "sb_assist.keys.set",
            json!({"provider": "gemini", "key": "short"}),
        )
        .await
        .expect_err("bad key");
    assert_eq!(e.code, "assistant.bad_key");
    for (id, k) in [("gemini", KEY_A), ("groq", KEY_B)] {
        h.exec(
            &h.admin,
            "sb_assist.keys.set",
            json!({"provider": id, "key": k}),
        )
        .await
        .expect("key set");
    }

    // The provider list never returns a key.
    let view = h
        .exec(&h.admin, "sb_assist.providers.get", json!({}))
        .await
        .unwrap();
    let list = view["providers"].as_array().unwrap();
    let row = |id: &str| list.iter().find(|p| p["id"] == id).unwrap().clone();
    assert_eq!(row("gemini")["has_key"], true);
    assert_eq!(row("gemini")["key_source"], "keychain");
    assert_eq!(row("gemini")["enabled"], true);
    assert_eq!(row("cerebras")["has_key"], false);
    assert_eq!(row("cerebras")["enabled"], false);
    assert_eq!(row("anthropic")["free"], false);
    assert_eq!(row("anthropic")["enabled"], false, "paid stays off");
    let dump = view.to_string();
    assert!(!dump.contains(KEY_A) && !dump.contains(KEY_B));

    // "Test connection" makes exactly one call, with the key in the header only.
    let t = h
        .exec(
            &h.admin,
            "sb_assist.providers.test",
            json!({"provider": "gemini"}),
        )
        .await
        .unwrap();
    assert_eq!(t["ok"], true);
    assert_eq!(transport.requests().len(), 1);
    let first = &transport.requests()[0];
    assert!(
        first
            .headers
            .iter()
            .any(|(k, v)| k == "x-goog-api-key" && v == KEY_A)
    );
    assert!(!first.url.contains(KEY_A));
    // No key, no call.
    let e = h
        .exec(
            &h.admin,
            "sb_assist.providers.test",
            json!({"provider": "cerebras"}),
        )
        .await
        .expect_err("no key");
    assert_eq!(e.code, "assistant.no_key");
    assert_eq!(transport.requests().len(), 1);

    // The chat fails over from the rate-limited Gemini to Groq, and says who answered.
    let r = h
        .exec(&h.admin, "sb_assist.chat.send", msg)
        .await
        .expect("router chat");
    assert_eq!(r["provider"], "groq");
    assert!(r["reply"].as_str().unwrap().contains("500"));
    assert_eq!(transport.requests().len(), 3);
    assert_eq!(transport.remaining(), 0);
    // Gemini now shows its cooldown from the Retry-After header.
    let view = h
        .exec(&h.admin, "sb_assist.providers.get", json!({}))
        .await
        .unwrap();
    let cool = view["providers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == "gemini")
        .unwrap()["cooldown_secs"]
        .as_u64()
        .unwrap_or(0);
    assert!((1..=5).contains(&cool), "{cool}");

    // No key text anywhere a user or an export could see it: settings, replies, audit rows.
    let settings = h
        .exec(&h.admin, "sb_assist.settings.get", json!({}))
        .await
        .unwrap();
    let ctx = h.ctx(&h.admin);
    let events = st::list_all(&ctx, "aidraft", "ai_draft_event", None, &[])
        .await
        .unwrap();
    let all = format!("{settings}{r}{events:?}");
    assert!(!all.contains(KEY_A) && !all.contains(KEY_B));
    assert!(
        events
            .iter()
            .any(|e| st::str_of(e, "capability") == Some("sb_assist.keys.set")),
        "key changes are audited"
    );

    // Deleting a stored key turns the provider off for the chain.
    let d = h
        .exec(
            &h.admin,
            "sb_assist.keys.delete",
            json!({"provider": "groq"}),
        )
        .await
        .unwrap();
    assert_eq!(d["has_key"], false);
}
