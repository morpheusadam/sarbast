//! Strict inputs (FLOW-1.5): a money capability refuses a key its schema does not list.

use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn money_capabilities_refuse_unknown_fields() {
    let Some(h) = harness!() else { return };
    for (cap, input) in [
        ("sb_money.account.list", json!({ "bogus_field": 1 })),
        (
            "sb_money.bank.save",
            json!({ "name": "X", "bogus_field": 1 }),
        ),
        (
            "sb_money.rate.quote",
            json!({ "unit": "USD", "bogus_field": 1 }),
        ),
        (
            "sb_money.payment.void",
            json!({ "reason": "wrong entry", "id": "x", "bogus_field": 1 }),
        ),
        ("sb_money.cheque.list", json!({ "bogus_field": 1 })),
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
