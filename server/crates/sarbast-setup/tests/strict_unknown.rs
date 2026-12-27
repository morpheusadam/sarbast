//! An unknown input field on a setup capability is refused before the handler runs.

use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn setup_capabilities_refuse_unknown_fields() {
    let Some(h) = harness!() else { return };
    let cases = [
        ("sb_setup.settings.get", json!({ "bogus_field": 1 })),
        (
            "sb_setup.settings.save",
            json!({ "section": "company", "value": {}, "bogus_field": 1 }),
        ),
        (
            "sb_setup.attachment.check",
            json!({ "sha256s": [], "bogus_field": 1 }),
        ),
        (
            "sb_setup.inbox.resolve",
            json!({ "id": "x", "decision": "done", "bogus_field": 1 }),
        ),
        ("sb_setup.backup.auto", json!({ "bogus_field": 1 })),
    ];
    for (cap, input) in cases {
        let e = h
            .exec(&h.admin, cap, input)
            .await
            .expect_err("unknown field must be refused");
        assert_eq!(e.code.as_str(), "validation", "{cap}");
        assert_eq!(e.errors[0].path, "bogus_field", "{cap}");
        assert_eq!(e.errors[0].code, "unknown_field", "{cap}");
    }
}
