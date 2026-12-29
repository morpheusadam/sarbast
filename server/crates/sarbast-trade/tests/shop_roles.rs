//! The staff roles of a shop: the server refuses what each role may not do, whatever the screens
//! show. Manager is `admin`, accountant the accounting roles, seller and storekeeper the two
//! `shop.*` roles, read-only the `*.viewer` roles.

use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, ApiError, Harness};
use serde_json::{Value, json};

const ACCOUNTANT: &[&str] = &[
    "ledger.accountant",
    "money.manager",
    "party.manager",
    "trade.manager",
    "stock.viewer",
    "setup.viewer",
];
const READ_ONLY: &[&str] = &[
    "trade.viewer",
    "stock.viewer",
    "money.viewer",
    "party.viewer",
    "ledger.clerk",
    "setup.viewer",
];

async fn call(h: &Harness, who: &Actor, cap: &str, input: Value) -> Value {
    h.call(who, cap, input)
        .await
        .unwrap_or_else(|e| panic!("{cap}: {e} {}", e.body))
}

async fn refused(h: &Harness, who: &Actor, cap: &str, input: Value) {
    let e: ApiError = h
        .call(who, cap, input)
        .await
        .err()
        .unwrap_or_else(|| panic!("{cap} must be refused"));
    assert_eq!(e.status.as_u16(), 403, "{cap}: {e} {}", e.body);
}

#[tokio::test]
async fn a_seller_sells_and_sees_no_cost_and_no_purchase() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let item = call(
        &h,
        &h.admin,
        "sb_stock.item.create",
        json!({"name": "Cup", "cost_minor": "400",
               "price_minor": "1000"}),
    )
    .await;
    let supplier = st::create(
        &h.ctx(&h.admin),
        "party",
        "party",
        &st::rec(json!({"code": "S-1", "name": "Supplier", "kind": "supplier", "active": true})),
        &[],
    )
    .await
    .expect("supplier");
    let supplier = st::id_of(&supplier).expect("id").to_string();
    let line = json!({"item_id": item["id"], "qty": "1", "unit_price_minor": "1000"});
    let purchase = json!({"kind": "purchase", "party_id": supplier, "date": "2026-03-01",
                          "lines": [line]});
    let bought = call(&h, &h.admin, "sb_trade.invoice.save", purchase.clone()).await;

    let seller = h.as_role("shop.seller").await;
    let customer = st::create(
        &h.ctx(&h.admin),
        "party",
        "party",
        &st::rec(json!({"code": "C-1", "name": "Customer", "kind": "customer", "active": true})),
        &[],
    )
    .await
    .expect("customer");
    let customer = st::id_of(&customer).expect("id").to_string();
    let sale = json!({"kind": "sale", "party_id": customer, "date": "2026-03-01",
                      "lines": [line]});
    call(&h, &seller, "sb_trade.invoice.save", sale).await;
    refused(&h, &seller, "sb_trade.invoice.save", purchase).await;
    refused(
        &h,
        &seller,
        "sb_trade.invoice.get",
        json!({"id": bought["id"]}),
    )
    .await;
    let page = call(&h, &seller, "sb_trade.invoice.page", json!({})).await;
    assert!(!page.to_string().contains("purchase"), "{page}");
    refused(
        &h,
        &seller,
        "sb_money.payment.save",
        json!({"kind": "payment", "amount_minor": "1"}),
    )
    .await;
    refused(
        &h,
        &seller,
        "sb_stock.item.update",
        json!({"id": item["id"]}),
    )
    .await;
    let items = call(&h, &seller, "sb_stock.item.list", json!({})).await;
    assert!(!items.to_string().contains("\"400\""), "{items}");
}

#[tokio::test]
async fn a_storekeeper_counts_goods_and_touches_no_money() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let keeper = h.as_role("shop.keeper").await;
    let made = call(
        &h,
        &keeper,
        "sb_stock.item.create",
        json!({"name": "Plate", "cost_minor": "700"}),
    )
    .await;
    assert!(!made.to_string().contains("\"700\""), "{made}");
    for cap in [
        "sb_money.account.list",
        "sb_money.payment.list",
        "sb_trade.invoice.page",
        "sb_party.party.list",
    ] {
        refused(&h, &keeper, cap, json!({})).await;
    }
}

#[tokio::test]
async fn an_accountant_does_not_change_goods_or_settings() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let accountant = h.member(&h.admin, "accountant", ACCOUNTANT).await;
    call(&h, &accountant, "sb_money.payment.list", json!({})).await;
    refused(
        &h,
        &accountant,
        "sb_stock.item.create",
        json!({"name": "x"}),
    )
    .await;
    refused(&h, &accountant, "sb_setup.settings.save", json!({})).await;
}

#[tokio::test]
async fn read_only_reads_and_writes_nothing() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let reader = h.member(&h.admin, "reader", READ_ONLY).await;
    call(&h, &reader, "sb_trade.invoice.page", json!({})).await;
    call(&h, &reader, "sb_stock.item.list", json!({})).await;
    for cap in [
        "sb_trade.invoice.save",
        "sb_stock.item.create",
        "sb_money.payment.save",
        "sb_party.party.create",
        "sb_setup.settings.save",
    ] {
        refused(&h, &reader, cap, json!({})).await;
    }
}

#[tokio::test]
async fn a_manager_cannot_take_the_shop_from_its_owner() {
    let Some(h) = harness!() else { return };
    let manager = h.as_role("admin").await;
    let owner = format!("/api/v1/t/{}/members/{}", manager.slug, h.admin.user_id);
    let e = h
        .send(&manager, axum::http::Method::DELETE, &owner, None, &[])
        .await
        .err()
        .expect("removing the owner must be refused");
    assert_eq!(e.status.as_u16(), 403, "{e} {}", e.body);
}
