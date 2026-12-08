//! The area plugin is loaded and answers over the real kernel (needs the test database).
use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn ping_answers() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ping").await;
    let out = h
        .call(&a, "sb_ledger.health.ping", json!({}))
        .await
        .expect("ping");
    assert_eq!(out["ok"], json!(true));
    assert_eq!(out["area"], json!("ledger"));
    assert_eq!(out["tenant_id"], json!(a.tenant_id.to_string()));
}
