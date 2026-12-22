//! The tenant-typed AI endpoint: URL validation on save, and a remote URL is a hosted endpoint
//! (explicit egress acknowledgement, the tenant's own key) whatever the provider is called.
//! No network call happens: every case is refused before a provider is built.
use sarbast_testkit::harness;
use serde_json::{Value, json};

async fn save(h: &sarbast_testkit::Harness, v: Value) -> Result<Value, sotun_types::Error> {
    h.exec(
        &h.admin,
        "sb_assist.settings.save",
        json!({ "settings": v }),
    )
    .await
}

#[tokio::test]
async fn bad_base_urls_are_refused_on_save() {
    let Some(h) = harness!() else { return };
    for bad in [
        "ftp://example.com",
        "https://user:pw@example.com",
        "https://",
        "example.com",
        "javascript:alert(1)",
        "https://exa mple.com",
    ] {
        let e = save(&h, json!({ "ai.base_url": bad }))
            .await
            .expect_err(bad);
        assert!((400..500).contains(&e.status), "{bad}: {e}");
    }
    save(&h, json!({ "ai.base_url": "http://localhost:11434" }))
        .await
        .expect("a local URL is fine");
    save(&h, json!({ "ai.base_url": "https://api.example.com/v1" }))
        .await
        .expect("a remote https URL is fine to store");
}

#[tokio::test]
async fn remote_urls_are_hosted_whatever_the_provider_is_called() {
    let Some(h) = harness!() else { return };
    let msg = json!({ "message": "hello", "locale": "en" });

    // "ollama" pointing at a remote host needs the egress acknowledgement first
    save(
        &h,
        json!({ "ai.provider": "ollama", "ai.base_url": "https://remote.example.com" }),
    )
    .await
    .expect("save");
    let e = h
        .exec(&h.admin, "sb_assist.chat.send", msg.clone())
        .await
        .expect_err("remote ollama without egress ack");
    assert_eq!(e.code, "assistant.provider_disabled", "{e}");

    // a userinfo URL that only looks local is not local (and is refused on save)
    let e = save(
        &h,
        json!({ "ai.provider": "ollama", "ai.base_url": "http://localhost@evil.example:11434" }),
    )
    .await
    .expect_err("userinfo");
    assert!((400..500).contains(&e.status), "{e}");

    // openai_compat, acknowledged, but no key of the tenant's own: refused, never the env key
    save(
        &h,
        json!({ "ai.provider": "openai_compat", "ai.base_url": "https://api.example.com",
                "ai.egress_ack": true }),
    )
    .await
    .expect("save");
    let e = h
        .exec(&h.admin, "sb_assist.chat.send", msg)
        .await
        .expect_err("remote endpoint without a tenant key");
    assert_eq!(e.code, "assistant.no_key", "{e}");
}
