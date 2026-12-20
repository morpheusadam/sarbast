//! `sb_assist.chat.send` through the real kernel and the settings resolver (needs the test
//! database). Only the Fake provider runs; there is no network call.
use sarbast_testkit::harness;
use serde_json::{Value, json};

async fn settings(h: &sarbast_testkit::Harness, v: Value) {
    h.exec(
        &h.admin,
        "sb_assist.settings.save",
        json!({ "settings": v }),
    )
    .await
    .expect("settings save");
}

#[tokio::test]
async fn chat_send_resolver_and_no_posting() {
    let Some(h) = harness!() else { return };
    let msg = json!({"message": "received 500 from Ali", "locale": "en"});

    // default: no provider configured -> setup state, nothing runs
    let e = h
        .exec(&h.admin, "sb_assist.chat.send", msg.clone())
        .await
        .expect_err("no provider");
    assert_eq!(e.code, "assistant.no_provider");

    // a hosted endpoint without the egress warning accepted is refused (no network)
    settings(
        &h,
        json!({"ai.provider": "openai_compat", "ai.base_url": "https://api.example.com"}),
    )
    .await;
    let e = h
        .exec(&h.admin, "sb_assist.chat.send", msg.clone())
        .await
        .expect_err("egress");
    assert_eq!(e.code, "assistant.provider_disabled");

    // bad provider name is refused by the settings validator
    assert!(
        h.exec(
            &h.admin,
            "sb_assist.settings.save",
            json!({"settings": {"ai.provider": "gpt"}})
        )
        .await
        .is_err()
    );

    // Fake provider
    settings(&h, json!({"ai.provider": "fake", "ai.model": "fake-1"})).await;
    let got = h
        .exec(&h.admin, "sb_assist.settings.get", json!({}))
        .await
        .unwrap();
    assert_eq!(got["settings"]["ai.provider"], "fake");
    assert_eq!(got["settings"]["ai.allow_confirm"], false);
    assert_eq!(got["settings"]["ai.retention_days"], 30);
    let r = h
        .exec(&h.admin, "sb_assist.chat.send", msg.clone())
        .await
        .expect("fake chat");
    assert_eq!(r["provider"], "fake");
    assert!(r["reply"].is_string());
    assert_eq!(r["confirms_blocked"], 0);

    // chat never posts: confirm is not offered while ai.allow_confirm is OFF
    let trace = r["tool_trace"].as_array().unwrap();
    assert!(
        trace
            .iter()
            .all(|t| t["tool"] != "sb_assist__draft__confirm")
    );

    // validation at the edge
    let e = h
        .exec(&h.admin, "sb_assist.chat.send", json!({"message": "  "}))
        .await
        .expect_err("empty");
    assert!(e.code.contains("bad_message") || e.status == 400);
    let e = h
        .exec(
            &h.admin,
            "sb_assist.chat.send",
            json!({"message": "hi", "locale": "xx"}),
        )
        .await
        .expect_err("locale");
    assert!(e.status == 400);

    // no AI draft was confirmed by chatting
    let l = h
        .exec(
            &h.admin,
            "sb_assist.draft.list",
            json!({"status": "confirmed"}),
        )
        .await
        .map(|v| v.to_string())
        .unwrap_or_default();
    assert!(!l.contains("\"status\":\"confirmed\""));
    // the NLU tools are part of the same plugin and read only
    let p = h
        .exec(
            &h.admin,
            "sb_assist.text.parse",
            json!({"text": "received 50000 from Ali"}),
        )
        .await
        .expect("parse");
    assert!(p.is_object());
    let c = h
        .exec(&h.admin, "sb_assist.context.get", json!({}))
        .await
        .expect("context");
    assert!(c.is_object());
}
