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
        .expect_err("removing the owner must be refused");
    assert_eq!(e.status.as_u16(), 403, "{e} {}", e.body);
}

async fn party(h: &Harness, code: &str, name: &str, kind: &str) -> String {
    let r = st::create(
        &h.ctx(&h.admin),
        "party",
        "party",
        &st::rec(json!({"code": code, "name": name, "kind": kind, "active": true})),
        &[],
    )
    .await
    .expect("party");
    st::id_of(&r).expect("id").to_string()
}

/// A shop with one item, a supplier and a party that both sells to us and buys from us, each with a
/// posted purchase.
async fn traded(h: &Harness) -> (Value, String, String, Value) {
    let books = basic_books(&h.ctx(&h.admin)).await;
    st::create(
        &h.ctx(&h.admin),
        "money",
        "cash_account",
        &st::rec(json!({"code": "C1", "name": "Till", "kind": "cash",
                        "unit": books.iqd.to_string(), "account": books.account("cash").to_string()})),
        &[],
    )
    .await
    .expect("till");
    let item = call(
        h,
        &h.admin,
        "sb_stock.item.create",
        json!({"name": "Cup", "cost_minor": "400", "price_minor": "1000"}),
    )
    .await;
    let supplier = party(h, "S-1", "Wholesale Co", "supplier").await;
    let both = party(h, "B-1", "Both Co", "both").await;
    let mut bought = Value::Null;
    for p in [&supplier, &both] {
        bought = call(
            h,
            &h.admin,
            "sb_trade.invoice.save",
            json!({"kind": "purchase", "party_id": p, "date": "2026-03-01", "post": true,
                   "lines": [{"item_id": item["id"], "qty": "5", "unit_price_minor": "400"}]}),
        )
        .await;
    }
    (item, supplier, both, bought)
}

#[tokio::test]
async fn a_seller_cannot_take_back_or_rewrite_a_posted_sale() {
    let Some(h) = harness!() else { return };
    let (item, _, both, _) = traded(&h).await;
    let seller = h.as_role("shop.seller").await;
    let line = json!({"item_id": item["id"], "qty": "1", "unit_price_minor": "1000"});
    let mut sale = json!({"kind": "sale", "party_id": both, "date": "2026-03-01",
                          "lines": [line], "post": true});
    let posted = call(&h, &seller, "sb_trade.invoice.save", sale.clone()).await;
    let id = json!({"id": posted["id"]});
    refused(&h, &seller, "sb_trade.invoice.convert", id.clone()).await;
    sale["replaces"] = posted["id"].clone();
    refused(&h, &seller, "sb_trade.invoice.save", sale.clone()).await;
    let kept = call(&h, &h.admin, "sb_trade.invoice.get", id).await;
    assert_eq!(kept["status"], "posted", "{kept}");

    // a proforma is still the seller's to edit and to post
    sale["post"] = json!(false);
    sale.as_object_mut().expect("object").remove("replaces");
    let draft = call(&h, &seller, "sb_trade.invoice.save", sale.clone()).await;
    sale["replaces"] = draft["id"].clone();
    let again = call(&h, &seller, "sb_trade.invoice.save", sale).await;
    call(
        &h,
        &seller,
        "sb_trade.invoice.convert",
        json!({"id": again["id"]}),
    )
    .await;
}

#[tokio::test]
async fn a_seller_sees_nothing_of_what_the_shop_bought_or_holds() {
    let Some(h) = harness!() else { return };
    let (item, supplier, both, bought) = traded(&h).await;
    for (p, amount) in [(&supplier, "900"), (&both, "800")] {
        call(
            &h,
            &h.admin,
            "sb_money.payment.save",
            json!({"kind": "payment", "party_id": p, "date": "2026-03-02", "amount_minor": amount,
                   "account_id": call(&h, &h.admin, "sb_money.account.list", json!({})).await[0]["id"]}),
        )
        .await;
    }
    let seller = h.as_role("shop.seller").await;
    call(
        &h,
        &seller,
        "sb_trade.invoice.save",
        json!({"kind": "sale", "party_id": both, "date": "2026-03-03", "post": true,
               "lines": [{"item_id": item["id"], "qty": "1", "unit_price_minor": "1000"}]}),
    )
    .await;

    refused(
        &h,
        &seller,
        "sb_party.party.statement",
        json!({"id": supplier}),
    )
    .await;
    let statement = call(&h, &seller, "sb_party.party.statement", json!({"id": both})).await;
    let lines = statement["lines"].as_array().expect("lines");
    assert_eq!(lines.len(), 1, "only the sale: {statement}");
    assert_eq!(
        statement["party"]["balance"]["minor"], "1000",
        "{statement}"
    );

    for cap in [
        "sb_party.party.list",
        "sb_party.party.search",
        "sb_party.party.balances_by_unit",
    ] {
        let out = call(&h, &seller, cap, json!({})).await.to_string();
        assert!(
            !out.contains("Wholesale Co") && !out.contains(&supplier),
            "{cap}: {out}"
        );
        assert!(!out.contains("\"-"), "{cap} shows a debt of ours: {out}");
    }
    let paid = call(&h, &seller, "sb_money.payment.list", json!({})).await;
    assert_eq!(paid.as_array().expect("payments").len(), 0, "{paid}");
    for account in call(&h, &seller, "sb_money.account.list", json!({}))
        .await
        .as_array()
        .expect("accounts")
    {
        assert_eq!(account["balance"]["minor"], "0", "{account}");
    }
    for cap in ["sb_setup.attachment.list", "sb_setup.attachment.counts"] {
        let input = if cap.ends_with("list") {
            json!({"owner_kind": "invoice", "owner_id": bought["id"]})
        } else {
            json!({"owner_kind": "invoice", "owner_ids": [bought["id"]]})
        };
        refused(&h, &seller, cap, input).await;
    }
}

#[tokio::test]
async fn the_desk_keeps_the_shop_money_from_staff() {
    let Some(h) = harness!() else { return };
    let (item, _, both, _) = traded(&h).await;
    call(
        &h,
        &h.admin,
        "sb_trade.invoice.save",
        json!({"kind": "sale", "party_id": both, "date": "2026-03-01", "post": true,
               "lines": [{"item_id": item["id"], "qty": "1", "unit_price_minor": "1000"}]}),
    )
    .await;
    for role in ["shop.seller", "shop.keeper"] {
        let who = h.as_role(role).await;
        let desk = call(&h, &who, "sb_setup.home.desk", json!({})).await;
        for field in ["cash_on_hand", "receivables_due"] {
            assert_eq!(desk[field]["minor"], "0", "{role} {field}: {desk}");
        }
        if role == "shop.keeper" {
            assert_eq!(desk["sales_today"]["minor"], "0", "{desk}");
            assert_eq!(desk["sales_today_count"], "0", "{desk}");
        }
    }
    let keeper = h.as_role("shop.keeper").await;
    refused(
        &h,
        &keeper,
        "sb_stock.item.create",
        json!({"name": "Bowl", "opening_qty": "3"}),
    )
    .await;
}

/// What a seller's and a storekeeper's screens ask, on one shop with a purchase behind it: each
/// call of the job answers, none of the answers carries the cost or the supplier, and the calls
/// beside the job are refused.
#[tokio::test]
async fn each_job_reads_its_screens_and_nothing_beside_them() {
    let Some(h) = harness!() else { return };
    let books = basic_books(&h.ctx(&h.admin)).await;
    let item = call(
        &h,
        &h.admin,
        "sb_stock.item.create",
        json!({"name": "Cup", "cost_minor": "7919", "price_minor": "9000", "opening_qty": "5"}),
    )
    .await;
    st::create(
        &h.ctx(&h.admin),
        "money",
        "cash_account",
        &st::rec(json!({"code": "T1", "name": "Till", "kind": "cash",
                        "unit": books.iqd.to_string(),
                        "account": books.account("cash").to_string()})),
        &[],
    )
    .await
    .expect("till");
    let supplier = party(&h, "S-1", "Zqsupplier", "supplier").await;
    let customer = party(&h, "C-1", "Buyer", "customer").await;
    call(
        &h,
        &h.admin,
        "sb_trade.invoice.save",
        json!({"kind": "purchase", "party_id": supplier, "post": true,
               "lines": [{"item_id": item["id"], "qty": "2", "unit_price_minor": "7919"}]}),
    )
    .await;
    let clean = |cap: &str, out: &Value| {
        let text = out.to_string();
        assert!(
            !text.contains("\"7919\"") && !text.contains("Zqsupplier"),
            "{cap}: {text}"
        );
    };

    let seller = h.as_role("shop.seller").await;
    let accounts = call(&h, &seller, "sb_money.account.list", json!({})).await;
    let till = accounts
        .as_array()
        .expect("accounts")
        .iter()
        .find(|a| a["name"] == "Till")
        .expect("the cash box by name")
        .clone();
    clean("sb_money.account.list", &accounts);
    for (cap, input) in [
        ("sb_stock.item.query", json!({})),
        ("sb_stock.item.get", json!({"id": item["id"]})),
        ("sb_stock.price.levels", json!({})),
        ("sb_party.party.page", json!({})),
        ("sb_party.party.card", json!({"id": customer})),
        ("sb_party.party.documents", json!({"id": customer})),
        ("sb_party.party.statement", json!({"id": customer})),
        ("sb_party.party.next_code", json!({"kind": "customer"})),
        (
            "sb_party.party.create",
            json!({"name": "Walk", "kind": "customer"}),
        ),
        (
            "sb_money.payment.record",
            json!({"kind": "receipt", "party_id": customer, "account_id": till["id"],
                   "amount_minor": "1000"}),
        ),
        ("sb_money.payment.page", json!({})),
        ("sb_money.payment.list", json!({})),
        ("sb_money.instalment.list", json!({})),
    ] {
        let out = call(&h, &seller, cap, input).await;
        clean(cap, &out);
    }
    for (cap, input) in [
        ("sb_party.party.card", json!({"id": supplier})),
        ("sb_party.party.documents", json!({"id": supplier})),
        ("sb_party.party.statement", json!({"id": supplier})),
        (
            "sb_party.party.create",
            json!({"name": "Other", "kind": "supplier"}),
        ),
        (
            "sb_money.payment.record",
            json!({"kind": "payment", "party_id": supplier, "account_id": till["id"],
                   "amount_minor": "1"}),
        ),
        (
            "sb_money.payment.record",
            json!({"kind": "receipt", "party_id": supplier, "account_id": till["id"],
                   "amount_minor": "1"}),
        ),
        ("sb_stock.item.create", json!({"name": "Mine"})),
        ("sb_stock.warehouse.goods", json!({"id": item["id"]})),
    ] {
        refused(&h, &seller, cap, input).await;
    }

    let keeper = h.as_role("shop.keeper").await;
    let places = call(&h, &keeper, "sb_stock.warehouse.list", json!({})).await;
    for (cap, input) in [
        ("sb_stock.item.query", json!({})),
        ("sb_stock.item.get", json!({"id": item["id"]})),
        ("sb_stock.stock.journal", json!({"item_id": item["id"]})),
        ("sb_stock.warehouse.goods", json!({"id": places[0]["id"]})),
        ("sb_stock.barcode.assign", json!({"ids": [item["id"]]})),
        (
            "sb_stock.count.quick",
            json!({"item_id": item["id"], "change": "1", "reason": "found"}),
        ),
    ] {
        let out = call(&h, &keeper, cap, input).await;
        clean(cap, &out);
    }
    let people = call(&h, &seller, "sb_party.party.page", json!({})).await;
    assert_eq!(people["we_owe"], json!([]), "{people}");
    for cap in [
        "sb_party.party.page",
        "sb_money.payment.page",
        "sb_trade.invoice.get",
    ] {
        refused(&h, &keeper, cap, json!({})).await;
    }
}
