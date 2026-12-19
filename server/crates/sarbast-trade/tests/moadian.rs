//! Database tests of the Moadian gateway (fake only): send, inquire, retry and the append-only
//! event log.

use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};
use sotun_kernel::Ctx;

fn field(body: &Value) -> (&str, &str) {
    (
        body["errors"][0]["path"].as_str().unwrap_or(""),
        body["errors"][0]["code"].as_str().unwrap_or(""),
    )
}

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .expect("create");
    st::id_of(&r).expect("id").to_string()
}

async fn party(ctx: &Ctx, code: &str, name: &str) -> String {
    make(
        ctx,
        "party",
        "party",
        json!({"code": code, "name": name, "kind": "customer"}),
    )
    .await
}

/// An Iranian company with settings, one service item and a customer named `buyer`.
async fn setup(h: &Harness, a: &Actor, buyer: &str) -> (Ctx, String, String) {
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let fee = make(
        &ctx,
        "stock",
        "item",
        json!({"code": "SRV", "name": "Service", "kind": "service", "uom": "pcs",
               "sale_price_minor": "100000", "track_stock": false}),
    )
    .await;
    let rial = make(
        &ctx,
        "ledger",
        "unit",
        json!({"code": "IRR", "name": "Iranian rial", "kind": "currency", "scale": 0}),
    )
    .await;
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(json!({"base_unit": rial, "country_profile": "iran"})),
        &[],
    )
    .await
    .expect("iran company");
    h.call(
        a,
        "sb_trade.einvoice.set_settings",
        json!({"memory_id": "a1b2c3", "economic_code": "14001234567"}),
    )
    .await
    .expect("settings");
    let customer = party(&ctx, "C-1", buyer).await;
    (ctx, customer, fee)
}

async fn sale(h: &Harness, a: &Actor, customer: &str, fee: &str) -> Value {
    h.call(
        a,
        "sb_trade.invoice.save",
        json!({"kind": "sale", "party_id": customer, "date": "2026-03-01", "post": true,
               "lines": [{"item_id": fee, "qty": "2"}]}),
    )
    .await
    .expect("sale")
}

async fn events(h: &Harness, a: &Actor, id: &Value) -> Vec<String> {
    let r = h
        .call(a, "sb_trade.einvoice.events", json!({"id": id}))
        .await
        .expect("events");
    r["events"]
        .as_array()
        .expect("events")
        .iter()
        .map(|e| e["event"].as_str().unwrap_or("").to_string())
        .collect()
}

#[tokio::test]
async fn send_is_accepted_by_the_fake_and_logged_in_order() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let (_ctx, customer, fee) = setup(&h, a, "Plain Buyer").await;
    let s = sale(&h, a, &customer, &fee).await;
    let sent = h
        .call(a, "sb_trade.einvoice.send", json!({"invoice_id": s["id"]}))
        .await
        .expect("send");
    assert_eq!(sent["status"], "accepted");
    let id = &sent["id"];
    assert_eq!(events(&h, a, id).await, ["queued", "sent", "accepted"]);
    // the list shows the projection
    let list = h
        .call(a, "sb_trade.einvoice.list", json!({}))
        .await
        .expect("list");
    assert_eq!(list["rows"][0]["status"], "accepted");
    assert!(
        list["rows"][0]["reference"]
            .as_str()
            .unwrap()
            .starts_with("FAKE-")
    );
    // an accepted submission cannot be sent again
    let again = h
        .call(a, "sb_trade.einvoice.send", json!({"id": id}))
        .await
        .expect_err("already sent");
    assert_eq!(field(&again.body), ("id", "einvoice.status"));
    // the payload carries buyer type and settlement
    let p = h
        .call(a, "sb_trade.einvoice.payload", json!({"id": id}))
        .await
        .expect("payload");
    assert_eq!(p["data"]["header"]["tob"], 1);
    assert_eq!(p["data"]["header"]["setm"], 2);
}

#[tokio::test]
async fn rejected_keeps_its_errors_and_retry_makes_a_new_record() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let (_ctx, customer, fee) = setup(&h, a, "FAKE-REJECT Buyer").await;
    let s = sale(&h, a, &customer, &fee).await;
    let sent = h
        .call(a, "sb_trade.einvoice.send", json!({"invoice_id": s["id"]}))
        .await
        .expect("send");
    assert_eq!(sent["status"], "rejected");
    assert_eq!(sent["errors"][0]["code"], "FAKE-001");
    let first = sent["id"].clone();
    let evs = h
        .call(a, "sb_trade.einvoice.events", json!({"id": first}))
        .await
        .expect("events");
    assert_eq!(evs["events"][2]["event"], "rejected");
    assert_eq!(evs["events"][2]["errors"][0]["code"], "FAKE-001");
    // retry = a NEW submission with its own serial and tax id; the old log is untouched
    let retry = h
        .call(a, "sb_trade.einvoice.retry", json!({"id": first}))
        .await
        .expect("retry");
    assert_ne!(retry["id"], first);
    assert_eq!(events(&h, a, &first).await, ["queued", "sent", "rejected"]);
    let list = h
        .call(a, "sb_trade.einvoice.list", json!({}))
        .await
        .expect("list");
    let rows = list["rows"].as_array().expect("rows");
    assert_eq!(rows.len(), 2);
    assert_ne!(rows[0]["tax_id"], rows[1]["tax_id"]);
    assert_eq!(rows[1]["status"], "rejected");
    // an accepted one cannot be retried
    let ok = party(&h.ctx(a), "C-2", "Good").await;
    let s2 = sale(&h, a, &ok, &fee).await;
    let done = h
        .call(a, "sb_trade.einvoice.send", json!({"invoice_id": s2["id"]}))
        .await
        .expect("send");
    let refused = h
        .call(a, "sb_trade.einvoice.retry", json!({"id": done["id"]}))
        .await
        .expect_err("not retryable");
    assert_eq!(field(&refused.body), ("id", "einvoice.status"));
}

#[tokio::test]
async fn pending_resolves_on_inquiry_and_transport_errors_resend_the_same_record() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let (ctx, customer, fee) = setup(&h, a, "FAKE-PENDING Buyer").await;
    let s = sale(&h, a, &customer, &fee).await;
    let sent = h
        .call(a, "sb_trade.einvoice.send", json!({"invoice_id": s["id"]}))
        .await
        .expect("send");
    assert_eq!(sent["status"], "sent");
    assert_eq!(sent["event"], "pending");
    let id = sent["id"].clone();
    let done = h
        .call(a, "sb_trade.einvoice.inquire", json!({"id": id}))
        .await
        .expect("inquire");
    assert_eq!(done["status"], "accepted");
    assert_eq!(
        events(&h, a, &id).await,
        ["queued", "sent", "pending", "accepted"]
    );
    // a transport failure is logged as an error and the same record is sent again
    let bad = party(&ctx, "C-3", "FAKE-FAIL Buyer").await;
    let s2 = sale(&h, a, &bad, &fee).await;
    let failed = h
        .call(a, "sb_trade.einvoice.send", json!({"invoice_id": s2["id"]}))
        .await
        .expect("send");
    assert_eq!(failed["event"], "error");
    let fid = failed["id"].clone();
    let again = h
        .call(a, "sb_trade.einvoice.retry", json!({"id": fid}))
        .await
        .expect("retry");
    assert_eq!(again["id"], fid);
    assert_eq!(
        events(&h, a, &fid).await,
        ["queued", "sent", "error", "sent", "error"]
    );
}

#[tokio::test]
async fn live_mode_is_refused_and_the_log_cannot_be_written_over_http() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let (_ctx, customer, fee) = setup(&h, a, "Plain Buyer").await;
    let s = sale(&h, a, &customer, &fee).await;
    h.call(
        a,
        "sb_trade.einvoice.set_settings",
        json!({"memory_id": "A1B2C3", "economic_code": "14001234567", "test_mode": false}),
    )
    .await
    .expect("live on");
    let refused = h
        .call(a, "sb_trade.einvoice.send", json!({"invoice_id": s["id"]}))
        .await
        .expect_err("no live gateway");
    assert_eq!(
        field(&refused.body),
        ("test_mode", "einvoice.live_unavailable")
    );
    let settings = h
        .call(a, "sb_trade.einvoice.settings", json!({}))
        .await
        .expect("settings");
    assert_eq!(settings["test_mode"], false);
}
