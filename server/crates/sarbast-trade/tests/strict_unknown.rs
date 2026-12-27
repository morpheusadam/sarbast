//! Strict inputs (FLOW-1.5): a trade capability refuses a key its schema does not list.

use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn trade_capabilities_refuse_unknown_fields() {
    let Some(h) = harness!() else { return };
    for (cap, input) in [
        (
            "sb_trade.invoice.list",
            json!({ "kind": "sale", "bogus_field": 1 }),
        ),
        ("sb_trade.invoice.save", json!({ "bogus_field": 1 })),
        ("sb_trade.einvoice.settings", json!({ "bogus_field": 1 })),
        (
            "sb_trade.einvoice.queue",
            json!({ "invoice_id": "x", "bogus_field": 1 }),
        ),
        (
            "sb_trade.report.sales_daily",
            json!({ "from": "2026-01-01", "to": "2026-01-31", "bogus_field": 1 }),
        ),
    ] {
        let e = h
            .exec(&h.admin, cap, input)
            .await
            .expect_err("an unknown field must be refused");
        assert_eq!(e.code.as_str(), "validation", "{cap}: {e}");
        assert_eq!(e.errors[0].code, "unknown_field", "{cap}: {e}");
        assert_eq!(e.errors[0].path, "bogus_field", "{cap}");
    }
}
