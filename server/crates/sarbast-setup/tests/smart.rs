//! The quick helpers of a shop against the real kernel: every kind of plain-word question runs its
//! query, odd entries show up once in the inbox and stay dismissed, and instalments, the pay
//! terminal and the customer club answer for an inventory company.

use sarbast_posting::st;
use sarbast_testkit::harness;
use serde_json::{Value, json};

#[tokio::test]
async fn a_shop_asks_checks_and_collects() {
    let Some(h) = harness!() else { return };
    let a = h.actor("smartshop").await;
    let call = |cap: &'static str, input: Value| {
        let (h, a) = (&h, &a);
        async move {
            h.call(a, cap, input)
                .await
                .unwrap_or_else(|e| panic!("{cap}: {e}"))
        }
    };
    let id = |v: &Value| v["id"].as_str().expect("id").to_string();

    call(
        "sb_setup.setup.complete",
        json!({
            "company": { "name": "Shop" },
            "profile": { "preset": "iran", "currency": "IRT", "rounding_minor": "1" },
            "edition_profile": "inventory",
        }),
    )
    .await;
    let pot = id(&call(
        "sb_stock.item.create",
        json!({
            "name": "قابلمه", "code": "P1", "category": "", "unit": "piece",
            "price_minor": "500000", "cost_minor": "400000", "reorder_level": "0",
            "opening_qty": "20",
        }),
    )
    .await);
    let buyer = id(&call(
        "sb_party.party.create",
        json!({ "name": "احمدی", "kind": "customer" }),
    )
    .await);
    let supplier = id(&call(
        "sb_party.party.create",
        json!({ "name": "رضایی", "kind": "supplier" }),
    )
    .await);
    let invoice = |kind: &str, party: &str, price: &str| {
        json!({
            "kind": kind, "party_id": party, "post": true,
            "lines": [{ "item_id": pot, "qty": "1", "unit_price_minor": price }],
        })
    };
    call(
        "sb_trade.invoice.save",
        invoice("purchase", &supplier, "400000"),
    )
    .await;
    let sale = id(&call("sb_trade.invoice.save", invoice("sale", &buyer, "500000")).await);
    call("sb_trade.invoice.save", invoice("sale", &buyer, "500000")).await;
    call("sb_trade.invoice.save", invoice("sale", &buyer, "900000")).await;

    for (question, key) in [
        ("امروز چقدر فروختم؟", "sales_today"),
        ("دیروز چقدر خرید کردم", "purchases"),
        ("سود این ماه", "profit"),
        ("هزینه‌های این هفته", "expenses"),
        ("کی بیشتر از همه بدهکاره؟", "top_debtor"),
        ("به کی بیشتر از همه بدهکارم", "payable"),
        ("حساب احمدی", "person_owes"),
        ("از قابلمه چند تا مونده؟", "item_stock"),
        ("قیمت قابلمه چنده", "item_price"),
    ] {
        let r = call("sb_setup.assistant.ask", json!({ "question": question })).await;
        assert_eq!(r["key"], key, "{question}: {r}");
    }
    // The rest only have to run their query; what they answer depends on what the shop has.
    for question in [
        "چی تموم شده",
        "کدوم کالاها کم شده",
        "ارزش موجودی انبار",
        "پرفروش‌ترین کالا",
        "بهترین مشتری‌ها",
        "کالاهای راکد",
        "چک‌های هفته بعد",
        "چک‌هایی که باید پرداخت کنم",
        "قسط‌های این هفته",
        "فاکتورهای تسویه نشده",
        "موجودی صندوق",
        "موجودی بانک",
        "امروز چقدر دریافت داشتم",
        "امروز چقدر پرداخت کردم",
        "آخرین فروش‌ها",
        "چند تا کالا دارم",
        "چند مشتری دارم",
    ] {
        call("sb_setup.assistant.ask", json!({ "question": question })).await;
    }

    let inbox = call("sb_setup.inbox.list", json!({})).await;
    let odd = |code: &str| {
        inbox
            .as_array()
            .expect("inbox")
            .iter()
            .find(|i| i["code"] == code)
            .map(id)
            .unwrap_or_else(|| panic!("no {code} in {inbox}"))
    };
    odd("odd_price");
    let double = odd("double_invoice");
    call(
        "sb_setup.inbox.resolve",
        json!({ "id": double, "decision": "rejected" }),
    )
    .await;
    let after = call("sb_setup.inbox.list", json!({})).await;
    assert!(
        !after
            .as_array()
            .expect("inbox")
            .iter()
            .any(|i| i["code"] == "double_invoice" && i["status"] == "open"),
        "{after}"
    );

    call(
        "sb_money.instalment.create",
        json!({ "invoice_id": sale, "count": 3 }),
    )
    .await;
    let accounts = call("sb_money.account.list", json!({})).await;
    let till = accounts
        .as_array()
        .expect("accounts")
        .iter()
        .find(|v| v["kind"] == "cash")
        .map(id)
        .expect("cash box");
    let provider = id(&call(
        "sb_money.paylink.provider_save",
        json!({
            "code": "desk", "label": "Desk terminal", "kind": "pos", "adapter": "manual",
            "cash_account_id": till,
        }),
    )
    .await);
    call(
        "sb_money.paylink.start",
        json!({ "provider_id": provider, "party_id": buyer, "amount_minor": "100000" }),
    )
    .await;
    call(
        "sb_party.club.add_points",
        json!({ "id": buyer, "points": 10 }),
    )
    .await;

    // Two equal sales to the walk-in customer are an ordinary day at the counter.
    let walk_in = json!({
        "kind": "sale", "walk_in": true, "post": true,
        "lines": [{ "item_id": pot, "qty": "1", "unit_price_minor": "700000" }],
        "payments": [{ "account_id": till, "amount_minor": "700000", "method": "cash" }],
    });
    call("sb_trade.invoice.save", walk_in.clone()).await;
    call("sb_trade.invoice.save", walk_in).await;
    let inbox = call("sb_setup.inbox.list", json!({})).await;
    assert!(
        !inbox
            .as_array()
            .expect("inbox")
            .iter()
            .any(|i| i["code"] == "double_invoice" && i["status"] == "open"),
        "{inbox}"
    );

    // Goods priced in dollars answer in home money, and not at all without a rate.
    let scale = id(&call(
        "sb_stock.item.create",
        json!({
            "name": "ترازو", "code": "U1", "category": "", "unit": "piece",
            "price_minor": "1000", "price_unit": "USD",
            "cost_minor": "800",
            "reorder_level": "0", "opening_qty": "2",
        }),
    )
    .await);
    // A shop converts a dollar buy price as it is typed, so only a record from elsewhere
    // still carries its cost in dollars.
    let ctx = h.ctx(&a);
    let row = st::get(&ctx, "stock", "item", scale.parse().expect("id"))
        .await
        .expect("item");
    st::update(
        &ctx,
        "stock",
        "item",
        scale.parse().expect("id"),
        st::version_of(&row),
        &st::rec(json!({ "cost_unit": "USD" })),
        &[],
    )
    .await
    .expect("dollar cost");
    let ask = |q: &'static str| call("sb_setup.assistant.ask", json!({ "question": q }));
    assert_eq!(ask("قیمت ترازو چنده").await["key"], "item_price_no_rate");
    assert_eq!(ask("ارزش موجودی انبار").await["key"], "stock_value_partial");
    call(
        "sb_money.rate.set",
        json!({ "code": "USD", "rate": "60000" }),
    )
    .await;
    // 10.00 dollars at 60000.
    assert_eq!(ask("قیمت ترازو چنده").await["params"]["amount"], "600000");
    assert_eq!(ask("ارزش موجودی انبار").await["key"], "stock_value");

    // Cost of goods sold is not a shop expense, but it still comes off the profit.
    assert_eq!(ask("هزینه‌های این ماه").await["params"]["amount"], "0");
    assert_ne!(ask("سود این ماه").await["params"]["cost"], "0");

    // A dismissed empty cash box warns again once its balance moves.
    let spend = || {
        call(
            "sb_money.expense.save",
            json!({ "kind": "expense", "reason": "rent", "account_id": till, "amount_minor": "9000000" }),
        )
    };
    spend().await;
    let cash = |inbox: &Value| {
        inbox
            .as_array()
            .expect("inbox")
            .iter()
            .find(|i| i["code"] == "negative_cash" && i["status"] == "open")
            .map(id)
    };
    let first = cash(&call("sb_setup.inbox.list", json!({})).await).expect("cash warning");
    call(
        "sb_setup.inbox.resolve",
        json!({ "id": first, "decision": "rejected" }),
    )
    .await;
    assert!(cash(&call("sb_setup.inbox.list", json!({})).await).is_none());
    spend().await;
    assert!(cash(&call("sb_setup.inbox.list", json!({})).await).is_some());
}
