//! An unknown input field on a ledger capability is refused before the handler runs.

use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn ledger_capabilities_refuse_unknown_fields() {
    let Some(h) = harness!() else { return };
    let cases = [
        ("sb_ledger.account.list", json!({ "bogus_field": 1 })),
        (
            "sb_ledger.account.save",
            json!({ "code": "1", "name": "x", "type": "asset", "bogus_field": 1 }),
        ),
        (
            "sb_ledger.journal.post",
            json!({ "date": "2026-01-01", "lines": [], "bogus_field": 1 }),
        ),
        (
            "sb_ledger.report.trial_balance",
            json!({ "from": "2026-01-01", "to": "2026-01-02", "bogus_field": 1 }),
        ),
        ("sb_ledger.close.day", json!({ "bogus_field": 1 })),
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
