//! Strict inputs (FLOW-1.5): a stock capability refuses a key its schema does not list.

use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn stock_capabilities_refuse_unknown_fields() {
    let Some(h) = harness!() else { return };
    for (cap, input) in [
        ("sb_stock.item.list", json!({ "bogus_field": 1 })),
        (
            "sb_stock.item.create",
            json!({ "name": "X", "bogus_field": 1 }),
        ),
        (
            "sb_stock.count.save",
            json!({ "lines": [], "bogus_field": 1 }),
        ),
        (
            "sb_stock.import.preview",
            json!({ "text": "", "bogus_field": 1 }),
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
