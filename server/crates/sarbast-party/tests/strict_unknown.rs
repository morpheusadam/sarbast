//! An unknown input field on a party capability is refused before the handler runs.

use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn party_capabilities_refuse_unknown_fields() {
    let Some(h) = harness!() else { return };
    for cap in [
        "sb_party.party.list",
        "sb_party.party.create",
        "sb_party.club.rules_save",
        "sb_party.sms.queue",
    ] {
        let e = h
            .exec(&h.admin, cap, json!({ "bogus_field": 1 }))
            .await
            .expect_err("unknown field must be refused");
        assert_eq!(e.code.as_str(), "validation", "{cap}");
        assert_eq!(e.errors[0].path, "bogus_field", "{cap}");
        assert_eq!(e.errors[0].code, "unknown_field", "{cap}");
    }
}
