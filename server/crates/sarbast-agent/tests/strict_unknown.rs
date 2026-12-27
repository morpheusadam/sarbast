//! Strict inputs (FLOW-1.5): the assistant chat refuses a key its schema does not list.

use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn chat_send_refuses_unknown_fields() {
    let Some(h) = harness!() else { return };
    let e = h
        .exec(
            &h.admin,
            "sb_assist.chat.send",
            json!({ "message": "hi", "bogus_field": 1 }),
        )
        .await
        .expect_err("an unknown field must be refused");
    assert_eq!(e.code.as_str(), "validation", "{e}");
    assert_eq!(e.errors[0].code, "unknown_field", "{e}");
    assert_eq!(e.errors[0].path, "bogus_field");
}
