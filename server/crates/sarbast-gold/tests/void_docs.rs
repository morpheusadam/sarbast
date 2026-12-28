//! Gold documents that had no void: fixing and wholesale. A void posts a reversing entry (the
//! original is never edited), marks the document `void`, and answering twice is harmless
//! (needs the test database).

use sarbast_gold::common::key_balance;
use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};

async fn exec(h: &Harness, a: &Actor, cap: &str, input: Value) -> Value {
    h.exec(a, cap, input)
        .await
        .unwrap_or_else(|e| panic!("{cap}: {e} {:?}", e.errors))
}

#[tokio::test]
async fn void_fixing_and_wholesale_reverse_and_mark_void() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    for (app, model, v) in [
        (
            "setup",
            "module_flag",
            json!({"key": "gold", "enabled": true}),
        ),
        (
            "party",
            "party",
            json!({"code": "V1", "name": "Party V1", "kind": "supplier"}),
        ),
    ] {
        st::create(&ctx, app, model, &st::rec(v), &[])
            .await
            .expect("seed");
    }
    let party = st::list(&ctx, "party", "party", None, &[], 1)
        .await
        .expect("party")
        .remove(0);
    let party = st::id_of(&party).expect("id");
    let ap = key_balance(&ctx, "ap", "IQD", Some(party))
        .await
        .expect("bal");

    let tx = exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": party, "direction": "receive", "weight": "100", "karat": 21,
               "wage_minor": "20000"}),
    )
    .await;
    let after_tx = key_balance(&ctx, "ap", "IQD", Some(party))
        .await
        .expect("bal");
    assert_ne!(after_tx, ap);
    let tx_id = tx["id"].as_str().expect("wholesale id").to_string();
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.void",
        json!({"reason": "wrong entry", "id": tx_id}),
    )
    .await;
    // second call: same answer, no second reversal
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.void",
        json!({"reason": "wrong entry", "id": tx_id}),
    )
    .await;
    assert_eq!(
        key_balance(&ctx, "ap", "IQD", Some(party))
            .await
            .expect("bal"),
        ap
    );
    let row = st::get(&ctx, "gold", "wholesale_tx", tx_id.parse().expect("uuid"))
        .await
        .expect("row");
    assert_eq!(st::str_of(&row, "state"), Some("void"));

    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": party, "direction": "receive", "weight": "100", "karat": 21,
               "wage_minor": "0"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": party, "grams_21": "10", "rate_minor": "90000"}),
    )
    .await;
    let fx = st::list(&ctx, "gold", "fixing", None, &[], 5)
        .await
        .expect("fixing")
        .remove(0);
    let before = key_balance(&ctx, "ap", "IQD", Some(party))
        .await
        .expect("bal");
    let fx_id = st::id_of(&fx).expect("id").to_string();
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.void",
        json!({"reason": "wrong entry", "id": fx_id}),
    )
    .await;
    assert_ne!(
        key_balance(&ctx, "ap", "IQD", Some(party))
            .await
            .expect("bal"),
        before
    );
    let row = st::get(&ctx, "gold", "fixing", fx_id.parse().expect("uuid"))
        .await
        .expect("row");
    assert_eq!(st::str_of(&row, "state"), Some("void"));
}

/// Asked from outside, a void must say why; the check comes before the document is looked up.
#[tokio::test]
async fn a_void_without_a_reason_is_refused() {
    let Some(h) = harness!() else { return };
    let id = "00000000-0000-7000-8000-000000000001";
    for cap in [
        "sb_gold.sale.void",
        "sb_gold.voucher.void",
        "sb_gold.coin.void",
    ] {
        let e = h
            .call(&h.admin, cap, json!({"id": id, "reason": "  "}))
            .await
            .expect_err("no reason");
        assert_eq!(e.status.as_u16(), 422, "{cap}: {e}");
        assert!(format!("{e:?}").contains("reason"), "{cap}: {e:?}");
    }
}
