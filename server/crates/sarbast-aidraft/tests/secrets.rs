//! Integration secrets: stored in the key store, never returned, never in the audit row.

use std::sync::Arc;

use sarbast_agent::{EnvKeys, Keys, MemoryKeyStore};
use sarbast_aidraft::hosted::install_test_hooks;
use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn a_secret_is_stored_masked_and_cleared() {
    let Some(h) = harness!() else { return };
    install_test_hooks(
        Keys::new(
            Arc::new(MemoryKeyStore::new()),
            EnvKeys::with_lookup(|_| None),
        ),
        Arc::new(sarbast_agent::http::ReqwestTransport::default()),
    );
    let st = h
        .exec(&h.admin, "sb_assist.secrets.status", json!({}))
        .await
        .expect("status");
    assert_eq!(st["slots"]["credit_pay.password"], false);
    let e = h
        .exec(
            &h.admin,
            "sb_assist.secrets.set",
            json!({"slot": "nope", "value": "x"}),
        )
        .await
        .expect_err("unknown slot");
    assert_eq!(e.code, "secret.unknown_slot");
    let set = h
        .exec(
            &h.admin,
            "sb_assist.secrets.set",
            json!({"slot": "credit_pay.password", "value": "hunter2-very-secret"}),
        )
        .await
        .expect("set");
    assert_eq!(set["slots"]["credit_pay.password"], true);
    assert_eq!(set["slots"]["credit_pay.client_secret"], false);
    assert!(!set.to_string().contains("hunter2"));
    let cleared = h
        .exec(
            &h.admin,
            "sb_assist.secrets.set",
            json!({"slot": "credit_pay.password", "value": ""}),
        )
        .await
        .expect("clear");
    assert_eq!(cleared["slots"]["credit_pay.password"], false);
}
