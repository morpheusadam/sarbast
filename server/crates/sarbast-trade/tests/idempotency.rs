//! The invoice save honours the `Idempotency-Key` header: the same key returns the same document
//! (one invoice, one set of ledger entries), a different key makes a new one, and a key is scoped
//! to its own tenant.
use axum::http::Method;
use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::{Actor, Harness, harness};
use serde_json::{Value, json};
use sotun_kernel::Ctx;

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .expect("create");
    st::id_of(&r).expect("id").to_string()
}
async fn count(ctx: &Ctx, app: &str, model: &str) -> usize {
    st::list_all(ctx, app, model, None, &[])
        .await
        .expect("list")
        .len()
}
/// Books, a customer and a stocked item for tenant `a`; returns the sale body.
async fn sale_body(h: &Harness, a: &Actor) -> Value {
    let ctx = h.ctx(a);
    let _books = basic_books(&ctx).await;
    let cust = make(
        &ctx,
        "party",
        "party",
        json!({"code": "C-1", "name": "Customer", "kind": "customer"}),
    )
    .await;
    let item = make(
        &ctx,
        "stock",
        "item",
        json!({"code": "RING", "name": "Ring", "kind": "service", "uom": "pcs",
               "sale_price_minor": "500"}),
    )
    .await;
    json!({"kind": "sale", "party_id": cust, "date": "2026-03-01", "post": true,
           "lines": [{"item_id": item, "qty": "2", "unit_price_minor": "500"}]})
}
async fn save(h: &Harness, a: &Actor, body: &Value, key: Option<&str>) -> Value {
    let path = format!("/api/v1/t/{}/cap/sb_trade.invoice.save", a.slug);
    let hdrs: Vec<(&str, String)> = key
        .map(|k| vec![("Idempotency-Key", k.to_string())])
        .unwrap_or_default();
    h.send(a, Method::POST, &path, Some(body.clone()), &hdrs)
        .await
        .expect("save")
        .2
}

#[tokio::test]
async fn the_same_key_returns_the_same_invoice_and_posts_once() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let body = sale_body(&h, a).await;
    let first = save(&h, a, &body, Some("inv-key-1")).await;
    let entries = count(&ctx, "ledger", "journal_entry").await;
    let lines = count(&ctx, "ledger", "journal_line").await;
    let replay = save(&h, a, &body, Some("inv-key-1")).await;
    assert_eq!(first["id"], replay["id"], "same id on replay");
    assert_eq!(first["number"], replay["number"], "same number on replay");
    assert_eq!(count(&ctx, "trade", "invoice").await, 1, "one invoice");
    assert_eq!(count(&ctx, "trade", "invoice_line").await, 1, "one line");
    assert_eq!(count(&ctx, "ledger", "journal_entry").await, entries);
    assert_eq!(count(&ctx, "ledger", "journal_line").await, lines);
}

#[tokio::test]
async fn a_different_key_or_no_key_makes_a_new_invoice() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let body = sale_body(&h, a).await;
    let one = save(&h, a, &body, Some("inv-key-a")).await;
    let two = save(&h, a, &body, Some("inv-key-b")).await;
    let three = save(&h, a, &body, None).await;
    assert_ne!(one["id"], two["id"]);
    assert_ne!(two["id"], three["id"]);
    assert_eq!(count(&ctx, "trade", "invoice").await, 3);
}

#[tokio::test]
async fn the_same_key_in_another_tenant_does_not_collide() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let b = h.actor("idem-b").await;
    let body_a = sale_body(&h, a).await;
    let body_b = sale_body(&h, &b).await;
    let ia = save(&h, a, &body_a, Some("shared-key")).await;
    let ib = save(&h, &b, &body_b, Some("shared-key")).await;
    assert_ne!(ia["id"], ib["id"], "each tenant gets its own invoice");
    assert_eq!(count(&h.ctx(a), "trade", "invoice").await, 1);
    assert_eq!(count(&h.ctx(&b), "trade", "invoice").await, 1);
    // and each tenant's own replay still finds its own document
    let ra = save(&h, a, &body_a, Some("shared-key")).await;
    assert_eq!(ra["id"], ia["id"]);
}
