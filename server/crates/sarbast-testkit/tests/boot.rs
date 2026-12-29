//! The server boots (kernel + router) and answers; all area pings respond.

use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn healthz_is_200() {
    let Some(h) = harness!() else { return };
    let (status, body) = h.get_anon("/healthz").await;
    assert_eq!(status.as_u16(), 200);
    assert_eq!(body["ok"], json!(true));
}

#[tokio::test]
async fn all_area_pings_respond() {
    let Some(h) = harness!() else { return };
    let areas = h.ping_all(&h.admin).await;
    assert_eq!(
        areas,
        [
            "party", "ledger", "setup", "stock", "trade", "money", "gold", "import", "portal"
        ]
    );
}

#[tokio::test]
async fn capability_list_has_pings_and_crud() {
    let Some(h) = harness!() else { return };
    let ids: Vec<String> = h
        .kernel
        .capabilities(sotun_types::Door::Http)
        .iter()
        .map(|c| c.id.to_string())
        .collect();
    for area in sarbast_server::AREAS {
        assert!(
            ids.contains(&format!("sb_{area}.health.ping")),
            "ping {area}"
        );
    }
    assert!(ids.iter().any(|i| i == "ledger.account.create"));
}
