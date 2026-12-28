//! Regression tests for the ledger review fixes: a voided purchase restores the item's moving
//! average, and the multi-step document operations are all-or-nothing and retry-safe.

use rust_decimal::Decimal;
use sarbast_posting::st;
use sarbast_stock::item::on_hand;
use sarbast_testkit::fixtures::{Books, basic_books};
use sarbast_testkit::harness;
use serde_json::{Value, json};
use sotun_kernel::Ctx;

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .expect("create");
    st::id_of(&r).expect("id").to_string()
}

async fn party(ctx: &Ctx, code: &str, kind: &str) -> String {
    make(
        ctx,
        "party",
        "party",
        json!({"code": code, "name": format!("Party {code}"), "kind": kind}),
    )
    .await
}

async fn item(ctx: &Ctx, code: &str, price: i64) -> String {
    make(
        ctx,
        "stock",
        "item",
        json!({"code": code, "name": format!("Item {code}"), "kind": "goods", "uom": "pcs",
               "sale_price_minor": price.to_string(), "track_stock": true}),
    )
    .await
}

/// Debit minus credit over every journal line of an account (reversals included).
async fn bal(ctx: &Ctx, books: &Books, key: &str) -> i128 {
    st::list_all(
        ctx,
        "ledger",
        "journal_line",
        Some(json!({"account": books.account(key).to_string()})),
        &[],
    )
    .await
    .expect("lines")
    .iter()
    .map(|l| st::minor_of(l, "debit_minor") - st::minor_of(l, "credit_minor"))
    .sum()
}

async fn stock(ctx: &Ctx, it: &str) -> Decimal {
    on_hand(ctx, it.parse().expect("uuid"))
        .await
        .expect("on hand")
}

async fn cost(ctx: &Ctx, it: &str) -> i128 {
    let r = st::get(ctx, "stock", "item", it.parse().expect("uuid"))
        .await
        .expect("item");
    st::minor_of(&r, "cost_minor")
}

fn doc(kind: &str, party: &str, item: &str, qty: &str, price: Option<i64>) -> Value {
    let mut l = json!({"item_id": item, "qty": qty});
    if let Some(p) = price {
        l["unit_price_minor"] = json!(p.to_string());
    }
    json!({"kind": kind, "party_id": party, "date": "2026-03-01", "lines": [l], "post": true})
}

#[tokio::test]
async fn voiding_a_purchase_restores_the_moving_average() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let customer = party(&ctx, "C-1", "customer").await;
    let ring = item(&ctx, "RING", 500).await;

    let first = h
        .call(
            a,
            "sb_trade.invoice.save",
            doc("purchase", &supplier, &ring, "10", Some(100)),
        )
        .await
        .expect("first purchase");
    let second = h
        .call(
            a,
            "sb_trade.invoice.save",
            doc("purchase", &supplier, &ring, "10", Some(200)),
        )
        .await
        .expect("second purchase");
    assert_eq!(cost(&ctx, &ring).await, 150);
    assert_eq!(bal(&ctx, &books, "inventory").await, 3_000);

    // void the second purchase: stock and value go back to the first purchase alone
    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": second["id"]}),
    )
    .await
    .expect("void second");
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(10));
    assert_eq!(bal(&ctx, &books, "inventory").await, 1_000);
    assert_eq!(cost(&ctx, &ring).await, 100, "the average must be restored");

    // selling all 10 books the restored cost and empties the inventory account
    h.call(
        a,
        "sb_trade.invoice.save",
        doc("sale", &customer, &ring, "10", None),
    )
    .await
    .expect("sale");
    assert_eq!(bal(&ctx, &books, "cogs").await, 1_000);
    assert_eq!(bal(&ctx, &books, "inventory").await, 0);
    assert_eq!(stock(&ctx, &ring).await, Decimal::ZERO);
    let _ = first;
}

#[tokio::test]
async fn voiding_the_older_purchase_leaves_the_newer_cost_and_ledger_in_step() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let customer = party(&ctx, "C-1", "customer").await;
    let ring = item(&ctx, "RING", 500).await;

    let first = h
        .call(
            a,
            "sb_trade.invoice.save",
            doc("purchase", &supplier, &ring, "10", Some(100)),
        )
        .await
        .expect("first purchase");
    h.call(
        a,
        "sb_trade.invoice.save",
        doc("purchase", &supplier, &ring, "10", Some(200)),
    )
    .await
    .expect("second purchase");
    // 5 sold at the average of 150 (cost 750), then the older purchase is voided
    h.call(
        a,
        "sb_trade.invoice.save",
        doc("sale", &customer, &ring, "5", None),
    )
    .await
    .expect("sale");
    assert_eq!(bal(&ctx, &books, "inventory").await, 2_250);
    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": first["id"]}),
    )
    .await
    .expect("void first");
    // 5 units are left and the inventory account holds exactly their value
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(5));
    let value = bal(&ctx, &books, "inventory").await;
    assert_eq!(value, 1_250);
    assert_eq!(
        cost(&ctx, &ring).await * 5,
        value,
        "item value equals the account"
    );
}

#[tokio::test]
async fn a_purchase_whose_stock_partly_sold_cannot_be_voided_and_keeps_its_cost() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let customer = party(&ctx, "C-1", "customer").await;
    let ring = item(&ctx, "RING", 500).await;

    h.call(
        a,
        "sb_trade.invoice.save",
        doc("purchase", &supplier, &ring, "10", Some(100)),
    )
    .await
    .expect("first purchase");
    let second = h
        .call(
            a,
            "sb_trade.invoice.save",
            doc("purchase", &supplier, &ring, "10", Some(200)),
        )
        .await
        .expect("second purchase");
    h.call(
        a,
        "sb_trade.invoice.save",
        doc("sale", &customer, &ring, "15", None),
    )
    .await
    .expect("sale");
    let err = h
        .call(
            a,
            "sb_trade.invoice.void",
            json!({"reason": "wrong entry", "id": second["id"]}),
        )
        .await
        .expect_err("void partly sold");
    assert_eq!(err.code, "insufficient_stock", "{err}");
    // nothing moved: the average, the stock and the books are as before the attempt
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(5));
    assert_eq!(cost(&ctx, &ring).await, 150);
    assert_eq!(bal(&ctx, &books, "inventory").await, 750);
}

// ---- all-or-nothing and retry-safe document operations (A1-1, A1-2) ------------------------

/// Make every update of a `trade_invoice` row whose new state is `state` fail, until dropped.
async fn fail_invoice_state(h: &sarbast_testkit::Harness, ctx: &Ctx, name: &str, state: &str) {
    let table = sarbast_posting::sql::table(ctx, "trade", "invoice").expect("table");
    for sql in [
        format!(
            "create function public.{name}() returns trigger language plpgsql as $$ begin \
             if new.state = '{state}' then raise exception 'injected failure'; end if; \
             return new; end $$"
        ),
        format!(
            "create trigger {name} before update on {table} for each row \
             execute function public.{name}()"
        ),
    ] {
        sqlx::query(sqlx::AssertSqlSafe(sql))
            .execute(&h.owner)
            .await
            .expect("inject failure");
    }
}

async fn heal_invoice(h: &sarbast_testkit::Harness, ctx: &Ctx, name: &str) {
    let table = sarbast_posting::sql::table(ctx, "trade", "invoice").expect("table");
    for sql in [
        format!("drop trigger {name} on {table}"),
        format!("drop function public.{name}()"),
    ] {
        sqlx::query(sqlx::AssertSqlSafe(sql))
            .execute(&h.owner)
            .await
            .expect("heal");
    }
}

async fn count(ctx: &Ctx, app: &str, model: &str) -> usize {
    st::list_all(ctx, app, model, None, &[])
        .await
        .expect("list")
        .len()
}

#[tokio::test]
async fn a_failed_invoice_post_leaves_nothing_behind_and_can_be_retried() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let ring = item(&ctx, "RING", 500).await;

    // the invoice cannot reach `posted`: everything the save did before that must go with it
    fail_invoice_state(&h, &ctx, "rv_fail_post", "posted").await;
    let err = h
        .call(
            a,
            "sb_trade.invoice.save",
            doc("purchase", &supplier, &ring, "10", Some(100)),
        )
        .await
        .expect_err("save fails");
    assert!(!err.code.is_empty());
    assert_eq!(count(&ctx, "trade", "invoice").await, 0, "no invoice row");
    assert_eq!(
        count(&ctx, "ledger", "journal_line").await,
        0,
        "no journal line"
    );
    assert_eq!(count(&ctx, "stock", "stock_move").await, 0, "no stock move");
    assert_eq!(stock(&ctx, &ring).await, Decimal::ZERO);
    assert_eq!(bal(&ctx, &books, "inventory").await, 0);
    assert_eq!(cost(&ctx, &ring).await, 0, "the average was not touched");

    // once the fault is gone the same save goes through, exactly once
    heal_invoice(&h, &ctx, "rv_fail_post").await;
    h.call(
        a,
        "sb_trade.invoice.save",
        doc("purchase", &supplier, &ring, "10", Some(100)),
    )
    .await
    .expect("retry");
    assert_eq!(count(&ctx, "trade", "invoice").await, 1);
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(10));
    assert_eq!(bal(&ctx, &books, "inventory").await, 1_000);
}

#[tokio::test]
async fn a_failed_invoice_void_changes_nothing_and_can_be_retried() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let ring = item(&ctx, "RING", 500).await;
    let inv = h
        .call(
            a,
            "sb_trade.invoice.save",
            doc("purchase", &supplier, &ring, "10", Some(100)),
        )
        .await
        .expect("purchase");

    // the void fails at its last step, after the journal entry was reversed
    fail_invoice_state(&h, &ctx, "rv_fail_void", "void").await;
    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": inv["id"]}),
    )
    .await
    .expect_err("void fails");
    let lines = count(&ctx, "ledger", "journal_line").await;
    assert_eq!(lines, 2, "no reversal entry survived the failed void");
    assert_eq!(
        stock(&ctx, &ring).await,
        Decimal::from(10),
        "stock still there"
    );
    assert_eq!(bal(&ctx, &books, "inventory").await, 1_000);

    // the retry completes the void: one mirror entry, no stock, an empty inventory account
    heal_invoice(&h, &ctx, "rv_fail_void").await;
    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": inv["id"]}),
    )
    .await
    .expect("retry void");
    assert_eq!(
        count(&ctx, "ledger", "journal_line").await,
        4,
        "original + one mirror"
    );
    assert_eq!(stock(&ctx, &ring).await, Decimal::ZERO);
    assert_eq!(bal(&ctx, &books, "inventory").await, 0);
}

#[tokio::test]
async fn a_void_resumes_after_a_legacy_half_done_reversal() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let ring = item(&ctx, "RING", 500).await;
    let inv = h
        .call(
            a,
            "sb_trade.invoice.save",
            doc("purchase", &supplier, &ring, "10", Some(100)),
        )
        .await
        .expect("purchase");
    // the state an older, non-atomic void could leave: entry reversed, invoice still posted
    let id: uuid::Uuid = inv["id"].as_str().expect("id").parse().expect("uuid");
    let rec = st::get(&ctx, "trade", "invoice", id)
        .await
        .expect("invoice");
    let entry = st::uuid_of(&rec, "journal_entry").expect("entry");
    sarbast_posting::reverse(&ctx, entry, "2026-03-02", Some("half done"))
        .await
        .expect("reverse");

    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": inv["id"]}),
    )
    .await
    .expect("void resumes");
    assert_eq!(
        count(&ctx, "ledger", "journal_line").await,
        4,
        "exactly one mirror"
    );
    assert_eq!(stock(&ctx, &ring).await, Decimal::ZERO);
    assert_eq!(bal(&ctx, &books, "inventory").await, 0);
    let after = st::get(&ctx, "trade", "invoice", id)
        .await
        .expect("invoice");
    assert_eq!(st::str_of(&after, "state"), Some("void"));
}

#[tokio::test]
async fn an_invoice_told_in_dollars_freezes_the_rate_and_books_base_money() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let customer = party(&ctx, "C-1", "customer").await;
    let ring = item(&ctx, "RING", 1_310_000).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    h.call(
        a,
        "sb_trade.invoice.save",
        doc("purchase", &supplier, &ring, "5", Some(1_000)),
    )
    .await
    .expect("stock in");

    let mut input = doc("sale", &customer, &ring, "1", Some(1_310_000));
    input["doc_unit"] = json!("usd");
    input["rate"] = json!("1310");
    let saved = h
        .call(a, "sb_trade.invoice.save", input)
        .await
        .expect("save in dollars");
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": saved["id"]}))
        .await
        .expect("get");
    // the books stay in the base unit; the document also tells the total in dollars
    assert_eq!(got["total"]["minor"], "1310000");
    assert_eq!(got["doc_unit"], "USD");
    assert_eq!(got["rate"], "1310");
    assert_eq!(got["rate_source"], "manual");
    assert_eq!(got["doc_total"]["unit"], "USD");
    assert_eq!(got["doc_total"]["minor"], "100000");
    assert_eq!(bal(&ctx, &books, "ar").await, 1_310_000);

    // a base-currency invoice carries no document currency
    let plain = h
        .call(
            a,
            "sb_trade.invoice.save",
            doc("sale", &customer, &ring, "1", Some(1_310_000)),
        )
        .await
        .expect("plain");
    let plain = h
        .call(a, "sb_trade.invoice.get", json!({"id": plain["id"]}))
        .await
        .expect("get plain");
    assert!(plain.get("doc_unit").is_none());

    // an unknown currency is refused on its field
    let mut bad = doc("sale", &customer, &ring, "1", Some(1_310_000));
    bad["doc_unit"] = json!("XXX");
    let err = h
        .call(a, "sb_trade.invoice.save", bad)
        .await
        .expect_err("unknown currency");
    assert!(format!("{err:?}").contains("doc_unit"));
}
