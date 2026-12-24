//! The area plugin is loaded and answers over the real kernel (needs the test database).
use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn ping_answers() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ping").await;
    let out = h
        .call(&a, "sb_gold.health.ping", json!({}))
        .await
        .expect("ping");
    assert_eq!(out["ok"], json!(true));
    assert_eq!(out["area"], json!("gold"));
    assert_eq!(out["tenant_id"], json!(a.tenant_id.to_string()));
}

/// Every gold capability is strict: a key it does not declare is refused as `unknown_field`
/// instead of being silently dropped (FLOW-1.5).
#[tokio::test]
async fn unknown_field_is_refused() {
    let Some(h) = harness!() else { return };
    for (cap, input) in [
        ("sb_gold.health.ping", json!({ "bogus": 1 })),
        ("sb_gold.rate.set", json!({ "karats": [], "bogus": 1 })),
        ("sb_gold.tag.delete", json!({ "id": "x", "bogus": 1 })),
        ("sb_gold.report.stock_by_karat", json!({ "bogus": 1 })),
        ("sb_gold.settings.save", json!({ "bogus": 1 })),
    ] {
        let e = h
            .exec(&h.admin, cap, input)
            .await
            .expect_err("an unknown field must be refused");
        assert!(
            e.errors.iter().any(|f| f.code == "unknown_field"),
            "{cap}: {e:?}"
        );
    }
}
