//! Database tests of the trade area: invoices of every kind move stock and post one journal entry,
//! drafts move nothing, void reverses both, validation and stock checks, and the role rules.

use rust_decimal::Decimal;
use sarbast_posting::records::{self, INVOICE};
use sarbast_posting::st;
use sarbast_stock::item::on_hand;
use sarbast_testkit::fixtures::{Books, basic_books};
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use uuid::Uuid;

fn field(body: &Value) -> (&str, &str) {
    (
        body["errors"][0]["path"].as_str().unwrap_or(""),
        body["errors"][0]["code"].as_str().unwrap_or(""),
    )
}

fn id_of(v: &Value) -> Uuid {
    v["id"].as_str().expect("id").parse().expect("uuid")
}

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

async fn item(ctx: &Ctx, code: &str, kind: &str, price: i64) -> String {
    make(
        ctx,
        "stock",
        "item",
        json!({"code": code, "name": format!("Item {code}"), "kind": kind, "uom": "pcs",
               "sale_price_minor": price.to_string(), "track_stock": kind == "goods"}),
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

async fn party_bal(ctx: &Ctx, p: &str) -> i128 {
    let id: Uuid = p.parse().expect("uuid");
    sarbast_party::party::balances(ctx)
        .await
        .expect("balances")
        .get(&id)
        .copied()
        .unwrap_or(0)
}

async fn stock(ctx: &Ctx, it: &str) -> Decimal {
    on_hand(ctx, it.parse().expect("uuid"))
        .await
        .expect("on hand")
}

fn line(item: &str, qty: &str, price: Option<i64>) -> Value {
    let mut l = json!({"item_id": item, "qty": qty});
    if let Some(p) = price {
        l["unit_price_minor"] = json!(p.to_string());
    }
    l
}

fn draft(kind: &str, party: &str, lines: Vec<Value>, post: bool) -> Value {
    json!({"kind": kind, "party_id": party, "date": "2026-03-01", "lines": lines, "post": post})
}

/// After the invoices above: 4 sold, 1 returned, 5 left at a cost of 1000.
async fn reports_agree_with_the_books(h: &Harness, a: &Actor, customer: &str) {
    let range = json!({"from": "2026-03-01", "to": "2026-03-31"});
    let run = async |cap: &str| h.call(a, cap, range.clone()).await.expect("report");
    let daily = run("sb_trade.report.sales_daily").await;
    assert_eq!(daily["rows"].as_array().map(Vec::len), Some(31));
    assert_eq!(daily["totals"]["amount"]["minor"], json!("4500"));
    assert_eq!(daily["totals"]["count"], json!("1"));
    let by_item = run("sb_trade.report.sales_by_item").await;
    assert_eq!(by_item["rows"][0]["name"], json!("Item RING"));
    assert_eq!(by_item["rows"][0]["qty"], json!("3"));
    assert_eq!(by_item["totals"]["amount"]["minor"], json!("4500"));
    let by_customer = run("sb_trade.report.sales_by_customer").await;
    assert_eq!(by_customer["rows"][0]["amount"]["minor"], json!("4500"));
    let aged = run("sb_trade.report.aged_receivables").await;
    assert_eq!(aged["rows"].as_array().map(Vec::len), Some(1), "{customer}");
    assert_eq!(aged["rows"][0]["d30"]["minor"], json!("4500"));
    assert_eq!(aged["totals"]["total"]["minor"], json!("4500"));
    let stock = run("sb_stock.report.stock_valuation").await;
    assert_eq!(stock["totals"]["value"]["minor"], json!("5000"));
    assert_eq!(stock["rows"][0]["qty"], json!("5"));
    let perf = run("sb_trade.report.item_performance").await;
    let ring = perf["rows"]
        .as_array()
        .and_then(|r| r.iter().find(|x| x["name"] == json!("Item RING")))
        .expect("ring row");
    assert_eq!(ring["bought_qty"], json!("8"));
    assert_eq!(ring["avg_buy"]["minor"], json!("1000"));
    assert_eq!(ring["avg_sell"]["minor"], json!("1500"));
    assert_eq!(ring["margin"]["minor"], json!("500"));
    let arch = run("sb_trade.report.price_archive").await;
    let day = arch["rows"]
        .as_array()
        .and_then(|r| r.iter().find(|x| x["name"] == json!("Item RING")))
        .expect("archive row");
    assert_eq!(day["avg_buy"]["minor"], json!("1000"));
}

#[tokio::test]
async fn purchase_sale_and_returns_move_stock_and_balances() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let customer = party(&ctx, "C-1", "customer").await;
    let ring = item(&ctx, "RING", "goods", 1500).await;
    let fee = item(&ctx, "FEE", "service", 0).await;

    // purchase: 10 rings at 1000 and a 500 delivery fee
    let p = h
        .call(
            a,
            "sb_trade.invoice.save",
            draft(
                "purchase",
                &supplier,
                vec![line(&ring, "10", Some(1000)), line(&fee, "1", Some(500))],
                true,
            ),
        )
        .await
        .expect("purchase");
    assert!(
        p["number"].as_str().unwrap_or("").starts_with("INV-"),
        "{p}"
    );
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(10));
    assert_eq!(bal(&ctx, &books, "inventory").await, 10_000);
    assert_eq!(bal(&ctx, &books, "purchases").await, 500);
    assert_eq!(bal(&ctx, &books, "ap").await, -10_500);
    assert_eq!(party_bal(&ctx, &supplier).await, -10_500);

    // sale: 4 rings at the item's sale price (1500), cost 1000 each
    let s = h
        .call(
            a,
            "sb_trade.invoice.save",
            json!({"kind": "sale", "party_id": customer, "date": "2026-03-02",
                   "due_date": "2026-04-01", "notes": "first sale",
                   "lines": [{"item_id": ring, "qty": "4", "discount_minor": "0"}], "post": true}),
        )
        .await
        .expect("sale");
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(6));
    assert_eq!(bal(&ctx, &books, "ar").await, 6_000);
    assert_eq!(bal(&ctx, &books, "sales").await, -6_000);
    assert_eq!(bal(&ctx, &books, "cogs").await, 4_000);
    assert_eq!(bal(&ctx, &books, "inventory").await, 6_000);
    assert_eq!(party_bal(&ctx, &customer).await, 6_000);

    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": s["id"]}))
        .await
        .expect("get");
    assert_eq!(got["status"], json!("posted"));
    assert_eq!(got["pay_status"], json!("unpaid"));
    assert_eq!(got["kind"], json!("sale"));
    assert_eq!(got["due_date"], json!("2026-04-01"));
    assert_eq!(got["party_name"], json!("Party C-1"));
    assert_eq!(got["total"]["minor"], json!("6000"));
    assert_eq!(got["notes"], json!("first sale"));
    assert_eq!(got["lines"][0]["qty"], json!("4"));
    assert_eq!(got["lines"][0]["unit_price"]["minor"], json!("1500"));
    assert_eq!(got["lines"][0]["item_name"], json!("Item RING"));
    assert_eq!(got["payments"], json!([]));

    // the customer brings one back, then we send two back to the supplier
    h.call(
        a,
        "sb_trade.invoice.save",
        draft("sale_return", &customer, vec![line(&ring, "1", None)], true),
    )
    .await
    .expect("sale return");
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(7));
    assert_eq!(bal(&ctx, &books, "ar").await, 4_500);
    assert_eq!(bal(&ctx, &books, "sales_returns").await, 1_500);
    assert_eq!(bal(&ctx, &books, "cogs").await, 3_000);
    h.call(
        a,
        "sb_trade.invoice.save",
        draft(
            "purchase_return",
            &supplier,
            vec![line(&ring, "2", Some(1000))],
            true,
        ),
    )
    .await
    .expect("purchase return");
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(5));
    assert_eq!(bal(&ctx, &books, "ap").await, -8_500);
    assert_eq!(bal(&ctx, &books, "inventory").await, 5_000);
    assert_eq!(party_bal(&ctx, &supplier).await, -8_500);

    reports_agree_with_the_books(&h, a, &customer).await;

    let all = h
        .call(a, "sb_trade.invoice.list", json!({}))
        .await
        .expect("list");
    assert_eq!(all.as_array().map(Vec::len), Some(4));
    let sales = h
        .call(a, "sb_trade.invoice.list", json!({"kind": "sale"}))
        .await
        .expect("list sales");
    assert_eq!(sales.as_array().map(Vec::len), Some(1));
    assert_eq!(sales[0]["id"], s["id"]);

    // notes can change on a posted invoice; money stays as it is
    h.call(
        a,
        "sb_trade.invoice.describe",
        json!({"id": s["id"], "notes": "paid by cash on Monday"}),
    )
    .await
    .expect("describe");
    let shown = h
        .call(a, "sb_trade.invoice.get", json!({"id": s["id"]}))
        .await
        .expect("get");
    assert_eq!(shown["notes"], json!("paid by cash on Monday"));

    // void the sale: stock and receivable come back, the entry is reversed
    let v = h
        .call(
            a,
            "sb_trade.invoice.void",
            json!({"reason": "wrong entry", "id": s["id"]}),
        )
        .await
        .expect("void");
    assert_eq!(v["number"], s["number"]);
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(9));
    assert_eq!(bal(&ctx, &books, "ar").await, -1_500);
    assert_eq!(bal(&ctx, &books, "sales").await, 0);
    assert_eq!(party_bal(&ctx, &customer).await, -1_500);
    let again = h
        .call(
            a,
            "sb_trade.invoice.void",
            json!({"reason": "wrong entry", "id": s["id"]}),
        )
        .await
        .expect_err("void twice");
    assert_eq!(again.code, "bad_transition", "{again}");
}

#[tokio::test]
async fn drafts_validation_and_stock_checks() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let customer = party(&ctx, "C-1", "customer").await;
    let ring = item(&ctx, "RING", "goods", 1500).await;

    // a draft moves nothing and posts nothing; voiding it only changes its state
    let d = h
        .call(
            a,
            "sb_trade.invoice.save",
            draft(
                "purchase",
                &supplier,
                vec![line(&ring, "3", Some(1000))],
                false,
            ),
        )
        .await
        .expect("draft");
    assert_eq!(stock(&ctx, &ring).await, Decimal::ZERO);
    assert_eq!(bal(&ctx, &books, "ap").await, 0);
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": d["id"]}))
        .await
        .expect("get draft");
    assert_eq!(got["status"], json!("draft"));
    assert_eq!(got["total"]["minor"], json!("3000"));
    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": d["id"]}),
    )
    .await
    .expect("void draft");

    // field problems
    let cases = [
        (
            json!({"kind": "sale", "party_id": customer, "lines": []}),
            ("lines", "invoice.lines_required"),
        ),
        (
            json!({"kind": "sale", "lines": [line(&ring, "1", None)]}),
            ("party_id", "party.required"),
        ),
        (
            json!({"kind": "sale", "party_id": customer, "lines": [line(&ring, "0", None)]}),
            ("lines.0.qty", "invoice.line.qty_positive"),
        ),
        (
            json!({"kind": "sale", "party_id": customer,
                   "lines": [{"item_id": Uuid::new_v4().to_string(), "qty": "1"}]}),
            ("lines.0.item_id", "invoice.line.item_required"),
        ),
        (
            json!({"kind": "gift", "party_id": customer, "lines": [line(&ring, "1", None)]}),
            ("kind", "validation"),
        ),
        (
            json!({"kind": "sale", "party_id": customer,
                   "lines": [{"item_id": ring, "qty": "1", "discount_minor": "2000"}]}),
            ("lines.0.discount_minor", "validation"),
        ),
        (
            json!({"kind": "sale", "party_id": customer, "date": "2026-03-01",
                   "due_date": "2026-02-01", "lines": [line(&ring, "1", None)]}),
            ("due_date", "validation"),
        ),
    ];
    for (input, want) in cases {
        let err = h
            .call(a, "sb_trade.invoice.save", input.clone())
            .await
            .expect_err("invalid");
        assert_eq!(err.code, "validation", "{input} {err}");
        assert_eq!(field(&err.body), want, "{input}");
    }

    // selling more than is on hand writes nothing
    let short = h
        .call(
            a,
            "sb_trade.invoice.save",
            draft("sale", &customer, vec![line(&ring, "2", None)], true),
        )
        .await
        .expect_err("short");
    assert_eq!(short.code, "insufficient_stock", "{short}");
    assert_eq!(field(&short.body), ("lines.0.qty", "insufficient_stock"));
    let list = h
        .call(a, "sb_trade.invoice.list", json!({}))
        .await
        .expect("list");
    assert_eq!(list.as_array().map(Vec::len), Some(1));

    // a purchase whose stock has gone out cannot be voided; a paid invoice neither
    let p = h
        .call(
            a,
            "sb_trade.invoice.save",
            draft(
                "purchase",
                &supplier,
                vec![line(&ring, "3", Some(1000))],
                true,
            ),
        )
        .await
        .expect("purchase");
    let s = h
        .call(
            a,
            "sb_trade.invoice.save",
            draft("sale", &customer, vec![line(&ring, "2", None)], true),
        )
        .await
        .expect("sale");
    let gone = h
        .call(
            a,
            "sb_trade.invoice.void",
            json!({"reason": "wrong entry", "id": p["id"]}),
        )
        .await
        .expect_err("void sold purchase");
    assert_eq!(gone.code, "insufficient_stock", "{gone}");
    records::modify(&ctx, &INVOICE, id_of(&s), |_| {
        st::rec(json!({"paid_minor": "1000"}))
    })
    .await
    .expect("pay");
    let paid = h
        .call(
            a,
            "sb_trade.invoice.void",
            json!({"reason": "wrong entry", "id": s["id"]}),
        )
        .await
        .expect_err("void paid");
    assert_eq!(paid.code, "bad_transition", "{paid}");
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": s["id"]}))
        .await
        .expect("get");
    assert_eq!(got["pay_status"], json!("partial"));
    let missing = h
        .call(
            a,
            "sb_trade.invoice.get",
            json!({"id": Uuid::new_v4().to_string()}),
        )
        .await
        .expect_err("missing");
    assert_eq!(missing.code, "not_found", "{missing}");
    assert_eq!(field(&missing.body), ("id", "invoice.not_found"));
}

#[tokio::test]
async fn purchase_cost_rounding_goes_to_the_rounding_account() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let ring = item(&ctx, "RING", "goods", 0).await;
    // 3 for 1000: stocked at 333 each (999), the 1 left over goes to rounding
    h.call(
        a,
        "sb_trade.invoice.save",
        draft(
            "purchase",
            &supplier,
            vec![line(&ring, "3", Some(1000))],
            false,
        ),
    )
    .await
    .expect("draft");
    let p = json!({"kind": "purchase", "party_id": supplier, "date": "2026-03-01", "post": true,
                   "lines": [{"item_id": ring, "qty": "1", "unit_price_minor": "1000"},
                             {"item_id": ring, "qty": "2", "unit_price_minor": "0"}]});
    h.call(a, "sb_trade.invoice.save", p)
        .await
        .expect("purchase");
    let q = json!({"kind": "purchase", "party_id": supplier, "date": "2026-03-01", "post": true,
                   "lines": [{"item_id": ring, "qty": "3", "unit_price_minor": "333",
                              "discount_minor": "-1"}]});
    let err = h
        .call(a, "sb_trade.invoice.save", q)
        .await
        .expect_err("negative discount");
    assert_eq!(field(&err.body), ("lines.0.discount_minor", "validation"));
    let r = json!({"kind": "purchase", "party_id": supplier, "date": "2026-03-01", "post": true,
                   "lines": [{"item_id": ring, "qty": "3", "unit_price_minor": "1000",
                              "discount_minor": "2000"}]});
    h.call(a, "sb_trade.invoice.save", r)
        .await
        .expect("purchase 3 for 1000");
    // 1000 + 0 for the first purchase, 999 stocked + 1 rounding for the second
    assert_eq!(bal(&ctx, &books, "inventory").await, 1_999);
    assert_eq!(bal(&ctx, &books, "rounding").await, 1);
    assert_eq!(bal(&ctx, &books, "ap").await, -2_000);
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(6));
}

#[tokio::test]
async fn roles_and_raw_invoices() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-1", "customer").await;
    let fee = item(&ctx, "FEE", "service", 700).await;

    let viewer = h.as_role("trade.viewer").await;
    h.call(&viewer, "sb_trade.invoice.list", json!({}))
        .await
        .expect("viewer lists");
    let err = h
        .call(
            &viewer,
            "sb_trade.invoice.save",
            draft("sale", &customer, vec![line(&fee, "1", None)], true),
        )
        .await
        .expect_err("viewer save");
    assert_eq!(err.status.as_u16(), 403, "{err}");

    let manager = h.as_role("trade.manager").await;
    let s = h
        .call(
            &manager,
            "sb_trade.invoice.save",
            draft("sale", &customer, vec![line(&fee, "1", None)], true),
        )
        .await
        .expect("manager saves");
    let got = h
        .call(&viewer, "sb_trade.invoice.get", json!({"id": s["id"]}))
        .await
        .expect("viewer reads");
    assert_eq!(got["total"]["minor"], json!("700"));

    // invoices are written only through sb_trade: the raw record API is closed to every role
    for actor in [&manager, &h.admin] {
        let raw = h
            .create(
                actor,
                "trade",
                "invoice",
                json!({"kind": "sale", "date": "2026-03-01", "party": customer}),
            )
            .await
            .expect_err("raw create");
        assert_eq!(raw.status.as_u16(), 403, "{raw}");
    }
}

/// TR-11: without a seeded series, parallel first saves still get distinct numbers.
#[tokio::test]
async fn parallel_saves_without_a_series_never_share_a_number() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let series = st::find_one(&ctx, "setup", "number_series", json!({"key": "invoice"}))
        .await
        .expect("find")
        .expect("seeded");
    st::update(
        &ctx,
        "setup",
        "number_series",
        st::id_of(&series).expect("id"),
        st::version_of(&series),
        &st::rec(json!({"key": "unused"})),
        &[],
    )
    .await
    .expect("rename");
    let customer = party(&ctx, "C-1", "customer").await;
    let fee = item(&ctx, "FEE", "service", 700).await;
    let manager = h.as_role("trade.manager").await;
    let save = || {
        h.call(
            &manager,
            "sb_trade.invoice.save",
            draft("sale", &customer, vec![line(&fee, "1", None)], false),
        )
    };
    let (a, b, c, d, e, f) = tokio::join!(save(), save(), save(), save(), save(), save());
    let mut got: Vec<String> = [a, b, c, d, e, f]
        .into_iter()
        .map(|r| {
            r.expect("save")["number"]
                .as_str()
                .expect("number")
                .to_string()
        })
        .collect();
    got.sort_unstable();
    let want: Vec<String> = (1..=6).map(|n| format!("S-{n:06}")).collect();
    assert_eq!(got, want);
}

/// TP-143: the profile's VAT rate is added on each line, posted to the tax accounts and reported.
#[tokio::test]
async fn vat_is_charged_posted_and_reported() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let customer = party(&ctx, "C-1", "customer").await;
    let ring = item(&ctx, "RING", "goods", 1500).await;
    make(
        &ctx,
        "setup",
        "country_profile",
        json!({"code": "iran", "name": "Iran", "data": {"tax_rate_pct": "10"}}),
    )
    .await;
    make(
        &ctx,
        "setup",
        "company",
        json!({"name": "Shop", "country_profile": "iran", "base_unit": books.iqd.to_string()}),
    )
    .await;

    let save = async |input: Value| {
        h.call(a, "sb_trade.invoice.save", input)
            .await
            .expect("save")
    };
    save(draft(
        "purchase",
        &supplier,
        vec![line(&ring, "10", Some(1000))],
        true,
    ))
    .await;
    assert_eq!(party_bal(&ctx, &supplier).await, -11000);
    let sold = save(draft(
        "sale",
        &customer,
        vec![line(&ring, "3", Some(1505))],
        true,
    ))
    .await;
    // 4515 net, 451.5 rounds up to 452
    assert_eq!(party_bal(&ctx, &customer).await, 4967);
    assert_eq!(bal(&ctx, &books, "sales").await, -4515);
    assert_eq!(bal(&ctx, &books, "tax_payable").await, -452);
    assert_eq!(bal(&ctx, &books, "tax_receivable").await, 1000);
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": sold["id"]}))
        .await
        .expect("get");
    assert_eq!(got["tax"]["minor"], json!("452"));
    assert_eq!(got["total"]["minor"], json!("4967"));

    let mut free = draft("sale", &customer, vec![line(&ring, "1", Some(1500))], true);
    free["tax_exempt"] = json!(true);
    save(free).await;
    assert_eq!(bal(&ctx, &books, "tax_payable").await, -452);

    let range = json!({"from": "2026-01-01", "to": "2026-12-31"});
    let vat = h
        .call(a, "sb_trade.report.vat", range.clone())
        .await
        .expect("vat");
    assert_eq!(vat["rows"].as_array().map(Vec::len), Some(2), "{vat}");
    assert_eq!(vat["totals"]["output_tax"]["minor"], json!("452"));
    assert_eq!(vat["totals"]["input_tax"]["minor"], json!("1000"));
    assert_eq!(vat["totals"]["payable"]["minor"], json!("-548"));
    let sales = h
        .call(a, "sb_trade.report.sales_by_customer", range)
        .await
        .expect("sales");
    assert_eq!(
        sales["totals"]["amount"]["minor"],
        json!("6015"),
        "net of VAT"
    );

    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": sold["id"]}),
    )
    .await
    .expect("void");
    assert_eq!(bal(&ctx, &books, "tax_payable").await, 0);
}

#[tokio::test]
async fn e_invoices_get_a_tax_id_and_follow_their_statuses() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-9", "customer").await;
    let fee = item(&ctx, "SRV", "service", 100_000).await;
    let sale = h
        .call(
            a,
            "sb_trade.invoice.save",
            draft("sale", &customer, vec![line(&fee, "2", None)], true),
        )
        .await
        .expect("sale");
    let queue = json!({"invoice_id": sale["id"]});
    // the books here are not an Iranian company yet
    let refused = h
        .call(a, "sb_trade.einvoice.queue", queue.clone())
        .await
        .expect_err("not iran");
    assert_eq!(field(&refused.body), ("invoice_id", "einvoice.profile"));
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
        &st::rec(json!({"base_unit": rial.to_string(), "country_profile": "iran"})),
        &[],
    )
    .await
    .expect("iran company");
    let bad = h
        .call(
            a,
            "sb_trade.einvoice.set_settings",
            json!({"memory_id": "A1", "economic_code": "1"}),
        )
        .await
        .expect_err("bad settings");
    assert_eq!(field(&bad.body), ("memory_id", "einvoice.memory_id"));
    h.call(
        a,
        "sb_trade.einvoice.set_settings",
        json!({"memory_id": "a1b2c3", "economic_code": "14001234567"}),
    )
    .await
    .expect("settings");
    let sub = h
        .call(a, "sb_trade.einvoice.queue", queue.clone())
        .await
        .expect("queued");
    let tax_id = sub["tax_id"].as_str().expect("tax id").to_string();
    assert_eq!(tax_id.len(), 22);
    assert!(tax_id.starts_with("A1B2C3"));
    let again = h
        .call(a, "sb_trade.einvoice.queue", queue.clone())
        .await
        .expect_err("already queued");
    assert_eq!(field(&again.body), ("invoice_id", "einvoice.not_waiting"));
    let payload = h
        .call(a, "sb_trade.einvoice.payload", json!({"id": sub["id"]}))
        .await
        .expect("payload");
    assert_eq!(payload["data"]["header"]["taxid"], tax_id.as_str());
    assert_eq!(payload["data"]["header"]["ins"], 1);
    assert_eq!(payload["data"]["header"]["tbill"], 200_000);
    assert_eq!(payload["data"]["body"][0]["fee"], 100_000);
    let early = h
        .call(
            a,
            "sb_trade.einvoice.set_status",
            json!({"id": sub["id"], "status": "accepted"}),
        )
        .await
        .expect_err("not sent yet");
    assert_eq!(field(&early.body), ("status", "einvoice.status"));
    for status in ["sent", "accepted"] {
        h.call(
            a,
            "sb_trade.einvoice.set_status",
            json!({"id": sub["id"], "status": status}),
        )
        .await
        .expect("status");
    }
    // voiding a reported sale leaves its cancellation to be sent
    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"id": sale["id"], "reason": "wrong"}),
    )
    .await
    .expect("void");
    let cancel = h
        .call(a, "sb_trade.einvoice.queue", queue)
        .await
        .expect("cancellation");
    assert_eq!(cancel["kind"], "cancellation");
    let payload = h
        .call(a, "sb_trade.einvoice.payload", json!({"id": cancel["id"]}))
        .await
        .expect("payload");
    assert_eq!(payload["data"]["header"]["ins"], 3);
    assert_eq!(payload["data"]["header"]["irtaxid"], tax_id.as_str());
}

#[tokio::test]
async fn returns_name_their_invoice_and_proformas_convert_both_ways() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let customer = party(&ctx, "C-1", "customer").await;
    let ring = item(&ctx, "RING", "goods", 1500).await;
    let save = async |v: Value| h.call(a, "sb_trade.invoice.save", v).await;
    save(draft(
        "purchase",
        &supplier,
        vec![line(&ring, "10", Some(1000))],
        true,
    ))
    .await
    .expect("purchase");

    // a proforma moves nothing until it is converted
    let d = save(draft(
        "sale",
        &customer,
        vec![line(&ring, "4", None)],
        false,
    ))
    .await
    .expect("proforma");
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(10));
    h.call(a, "sb_trade.invoice.convert", json!({"id": d["id"]}))
        .await
        .expect("post the proforma");
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(6));
    assert_eq!(bal(&ctx, &books, "ar").await, 6_000);

    // returns of that sale
    let back = |qty: &str| {
        let mut v = draft(
            "sale_return",
            &customer,
            vec![line(&ring, qty, Some(1500))],
            true,
        );
        v["return_of"] = d["id"].clone();
        v
    };
    let over = save(back("5")).await.expect_err("more than sold");
    assert_eq!(over.code, "validation", "{over}");
    let r = save(back("3")).await.expect("return 3");
    let again = save(back("2")).await.expect_err("only 1 left");
    assert_eq!(again.code, "validation", "{again}");
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": d["id"]}))
        .await
        .expect("get");
    assert_eq!(got["returnable"][0]["qty"], json!("1"));
    assert_eq!(got["returns"][0]["id"], r["id"]);
    let ret = h
        .call(a, "sb_trade.invoice.get", json!({"id": r["id"]}))
        .await
        .expect("get return");
    assert_eq!(ret["return_of"]["number"], d["number"]);

    // a sale with returns stays posted until they are gone
    let held = h
        .call(a, "sb_trade.invoice.convert", json!({"id": d["id"]}))
        .await
        .expect_err("has returns");
    assert_eq!(held.code, "bad_transition", "{held}");
    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": r["id"]}),
    )
    .await
    .expect("void return");
    let n = h
        .call(a, "sb_trade.invoice.convert", json!({"id": d["id"]}))
        .await
        .expect("back to proforma");
    assert_ne!(n["id"], d["id"]);
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(10));
    assert_eq!(bal(&ctx, &books, "ar").await, 0);
    let copy = h
        .call(a, "sb_trade.invoice.get", json!({"id": n["id"]}))
        .await
        .expect("copy");
    assert_eq!(copy["status"], json!("draft"));
    assert_eq!(copy["total"]["minor"], json!("6000"));
}

#[tokio::test]
async fn lines_with_their_own_settlement_date_split_the_balance() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-9", "customer").await;
    let fee = item(&ctx, "FEE", "service", 0).await;
    let line = |price: &str, day: Option<&str>| {
        json!({"item_id": fee, "qty": "1", "unit_price_minor": price, "discount_minor": "0",
               "settle_date": day})
    };
    h.call(
        a,
        "sb_trade.invoice.save",
        json!({"kind": "sale", "party_id": customer, "date": "2026-03-02",
               "lines": [line("1000", None), line("200", Some("2026-03-03")),
                         line("30", Some("2026-05-01"))], "post": true}),
    )
    .await
    .expect("sale");
    let s = h
        .call(
            a,
            "sb_party.party.value_dates",
            json!({"as_of": "2026-03-02", "id": customer}),
        )
        .await
        .expect("value dates");
    assert_eq!(s["due"]["minor"], json!("1000"), "{s}");
    assert_eq!(s["tomorrow"]["minor"], json!("200"));
    assert_eq!(s["later"]["minor"], json!("30"));
    assert_eq!(s["rows"][0]["total"]["minor"], json!("1230"));
}

#[tokio::test]
async fn a_sale_waiting_for_delivery_is_marked_delivered_once() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-8", "customer").await;
    let fee = item(&ctx, "FEE", "service", 0).await;
    let mut d = draft("sale", &customer, vec![line(&fee, "1", Some(700))], true);
    d["delivery_pending"] = json!(true);
    let s = h.call(a, "sb_trade.invoice.save", d).await.expect("sale");
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": s["id"]}))
        .await
        .expect("get");
    assert_eq!(got["delivery_pending"], json!(true), "{got}");

    h.call(
        a,
        "sb_trade.invoice.deliver",
        json!({"id": s["id"], "date": "2026-03-05"}),
    )
    .await
    .expect("deliver");
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": s["id"]}))
        .await
        .expect("get");
    assert_eq!(got["delivery_pending"], json!(false));
    assert_eq!(got["delivered_date"], json!("2026-03-05"));
    h.call(a, "sb_trade.invoice.deliver", json!({"id": s["id"]}))
        .await
        .expect_err("nothing left to deliver");

    // who took the goods can be named, and cleared, on a posted invoice
    for (name, want) in [("  Sara  ", json!("Sara")), ("", json!(null))] {
        h.call(
            a,
            "sb_trade.invoice.set_receiver",
            json!({"id": s["id"], "name": name}),
        )
        .await
        .expect("receiver");
        let got = h
            .call(a, "sb_trade.invoice.get", json!({"id": s["id"]}))
            .await
            .expect("get");
        assert_eq!(got["receiver_name"], want, "{got}");
    }
}

#[tokio::test]
async fn sale_lines_name_their_seller() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-7", "customer").await;
    let staff = party(&ctx, "E-1", "employee").await;
    let fee = item(&ctx, "FEE", "service", 0).await;
    let line = |seller: &str| {
        json!({"item_id": fee, "qty": "1", "unit_price_minor": "500", "discount_minor": "0",
               "seller_id": seller})
    };
    h.call(
        a,
        "sb_trade.invoice.save",
        draft("sale", &customer, vec![line(&customer)], true),
    )
    .await
    .expect_err("a customer is not a seller");
    let s = h
        .call(
            a,
            "sb_trade.invoice.save",
            draft("sale", &customer, vec![line(&staff)], true),
        )
        .await
        .expect("sale");
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": s["id"]}))
        .await
        .expect("get");
    assert_eq!(got["lines"][0]["seller_id"], json!(staff), "{got}");
    assert_eq!(got["lines"][0]["seller_name"], json!("Party E-1"));
    assert_eq!(got["lines"][0]["has_photo"], json!(false));
    let photo = h
        .call(
            a,
            "sb_trade.invoice.line_photo",
            json!({"id": s["id"], "seq": 1}),
        )
        .await
        .expect("photo");
    assert!(photo["data_url"].is_null());
}

#[tokio::test]
async fn party_terms_limit_returns_number_documents_and_refuse_a_balance() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let supplier = party(&ctx, "S-1", "supplier").await;
    let customer = make(
        &ctx,
        "party",
        "party",
        json!({"code": "C-1", "name": "Terms", "kind": "customer", "return_days": 3,
               "doc_start": 500, "category": "cash_buyer"}),
    )
    .await;
    let ring = item(&ctx, "RING", "goods", 1500).await;
    let save = async |v: Value| h.call(a, "sb_trade.invoice.save", v).await;
    save(draft(
        "purchase",
        &supplier,
        vec![line(&ring, "10", Some(1000))],
        true,
    ))
    .await
    .expect("purchase");

    let sale = draft("sale", &customer, vec![line(&ring, "2", None)], true);
    let owed = save(sale.clone())
        .await
        .expect_err("a cash buyer owes nothing");
    assert!(owed.to_string().contains("credit limit"), "{owed}");
    let mut confirmed = sale;
    confirmed["over_limit_ok"] = json!(true);
    let d = save(confirmed).await.expect("confirmed");
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": d["id"]}))
        .await
        .expect("get");
    assert_eq!(got["party_no"], json!("500"));

    let back = |date: &str| {
        let mut v = draft(
            "sale_return",
            &customer,
            vec![line(&ring, "1", Some(1500))],
            true,
        );
        v["return_of"] = d["id"].clone();
        v["date"] = json!(date);
        v
    };
    let late = save(back("2026-03-05")).await.expect_err("past the period");
    assert_eq!(late.code, "validation", "{late}");
    let r = save(back("2026-03-04")).await.expect("in the period");
    let got = h
        .call(a, "sb_trade.invoice.get", json!({"id": r["id"]}))
        .await
        .expect("get return");
    assert_eq!(got["party_no"], json!("501"));
}

#[tokio::test]
async fn party_list_report_includes_hidden_parties() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let shown = party(&ctx, "C-1", "customer").await;
    let gone = party(&ctx, "C-2", "supplier").await;
    h.call(
        a,
        "sb_party.party.update",
        json!({"id": gone, "name": "Party C-2", "kind": "supplier", "active": false}),
    )
    .await
    .expect("hide");
    let r = h
        .call(
            a,
            "sb_trade.report.party_list",
            json!({"from": "2026-01-01", "to": "2026-12-31"}),
        )
        .await
        .expect("party_list");
    let rows = r["rows"].as_array().expect("rows");
    assert_eq!(rows.len(), 2, "{r}");
    assert_eq!(rows[0]["status"], json!("active"));
    assert_eq!(rows[1]["status"], json!("hidden"));
    let _ = shown;
}

#[tokio::test]
async fn cheque_status_report_runs() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let r = h
        .call(
            a,
            "sb_trade.report.cheque_status",
            json!({"from": "2026-01-01", "to": "2026-12-31"}),
        )
        .await
        .expect("cheque_status");
    assert_eq!(r["rows"].as_array().map(Vec::len), Some(0), "{r}");
    assert_eq!(r["columns"].as_array().map(Vec::len), Some(7), "{r}");
}

#[tokio::test]
async fn currency_split_report_runs() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let b = h
        .call(
            a,
            "sb_trade.report.bank_accounts",
            json!({"from": "2026-01-01", "to": "2026-12-31"}),
        )
        .await
        .expect("bank_accounts");
    assert_eq!(b["columns"].as_array().map(Vec::len), Some(6), "{b}");
    assert!(b["rows"].is_array(), "{b}");
    let r = h
        .call(
            a,
            "sb_trade.report.currency_split",
            json!({"from": "2026-01-01", "to": "2026-12-31"}),
        )
        .await
        .expect("currency_split");
    assert_eq!(r["columns"].as_array().map(Vec::len), Some(3), "{r}");
    assert!(r["rows"].is_array(), "{r}");
}
/// F70 + bank opening: the currency split reads the same cash and bank lines as the box status
/// (so a system cash or bank line counts) and the opening document is the bank's opening, never a
/// deposit of the period.
#[tokio::test]
async fn bank_opening_is_not_a_deposit_and_currency_split_totals() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let bank = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "B1", "name": "Bank", "kind": "bank",
               "unit": books.iqd.to_string(), "account": books.accounts["bank"].to_string()}),
    )
    .await;
    h.call(
        a,
        "sb_ledger.opening.post",
        json!({ "date": "2026-06-01", "lines": [
            { "account_id": bank, "amount_minor": "5000" }
        ] }),
    )
    .await
    .expect("opening");
    let range = json!({"from": "2026-01-01", "to": "2026-12-31"});
    let b = h
        .call(a, "sb_trade.report.bank_accounts", range.clone())
        .await
        .expect("bank_accounts");
    let row = &b["rows"][0];
    assert_eq!(row["opening"]["minor"], "5000", "{b}");
    assert_eq!(row["money_in"]["minor"], "0", "{b}");
    assert_eq!(row["closing"]["minor"], "5000", "{b}");
    let r = h
        .call(a, "sb_trade.report.currency_split", range)
        .await
        .expect("currency_split");
    assert_eq!(r["rows"][0]["balance"]["minor"], "5000", "{r}");
    assert_eq!(r["totals"]["balance"]["minor"], "5000", "{r}");
}
#[tokio::test]
async fn value_dates_report_runs() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let r = h
        .call(
            a,
            "sb_trade.report.value_dates",
            json!({"from": "2026-01-01", "to": "2026-12-31"}),
        )
        .await
        .expect("value_dates");
    assert_eq!(r["columns"].as_array().map(Vec::len), Some(5), "{r}");
    assert!(r["rows"].is_array(), "{r}");
}
/// TP-259: a member's amount cap and void ban are enforced; owners and admins are never limited.
#[tokio::test]
async fn user_limits_cap_amounts_and_ban_voids() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-9", "customer").await;
    let fee = item(&ctx, "FEE", "service", 0).await;
    let manager = h.as_role("trade.manager").await;
    let sale = |price: &str| {
        draft(
            "sale",
            &customer,
            vec![
                json!({"item_id": fee, "qty": "1", "unit_price_minor": price, "discount_minor": "0"}),
            ],
            true,
        )
    };
    let ok = h
        .call(&manager, "sb_trade.invoice.save", sale("900"))
        .await
        .expect("unlimited manager");
    h.call(
        &h.admin,
        "sb_setup.settings.save",
        json!({"section": "user", "value": {"id": manager.user_id.to_string(), "active": true,
               "limits": {"max_invoice_minor": "500", "no_void": true}}}),
    )
    .await
    .expect("save limits");
    let users = h
        .call(&h.admin, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    let mine = users["users"]
        .as_array()
        .expect("users")
        .iter()
        .find(|u| u["id"] == json!(manager.user_id.to_string()))
        .expect("manager listed");
    assert_eq!(mine["limits"]["max_invoice_minor"], json!("500"), "{mine}");
    let err = h
        .call(&manager, "sb_trade.invoice.save", sale("900"))
        .await
        .expect_err("over the cap");
    assert_eq!(err.status.as_u16(), 403, "{err}");
    h.call(&manager, "sb_trade.invoice.save", sale("400"))
        .await
        .expect("under the cap");
    let err = h
        .call(
            &manager,
            "sb_trade.invoice.void",
            json!({"reason": "wrong entry", "id": ok["id"]}),
        )
        .await
        .expect_err("void banned");
    assert_eq!(err.status.as_u16(), 403, "{err}");
    h.call(&h.admin, "sb_trade.invoice.save", sale("900"))
        .await
        .expect("admin is never limited");
    h.call(
        &h.admin,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": ok["id"]}),
    )
    .await
    .expect("admin voids");
}

/// TP-260: a typed document number is kept, never used twice, and a limited member may be forced to type one.
#[tokio::test]
async fn typed_document_numbers_and_the_enter_number_obligation() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-8", "customer").await;
    let fee = item(&ctx, "FEE", "service", 0).await;
    let manager = h.as_role("trade.manager").await;
    let sale = |number: Option<&str>| {
        let mut d = draft(
            "sale",
            &customer,
            vec![
                json!({"item_id": fee, "qty": "1", "unit_price_minor": "100", "discount_minor": "0"}),
            ],
            true,
        );
        if let Some(n) = number {
            d["number"] = json!(n);
        }
        d
    };
    let r = h
        .call(&h.admin, "sb_trade.invoice.save", sale(Some("  A-77 ")))
        .await
        .expect("typed number");
    assert_eq!(r["number"], json!("A-77"), "{r}");
    let err = h
        .call(&h.admin, "sb_trade.invoice.save", sale(Some("A-77")))
        .await
        .expect_err("same number twice");
    assert_eq!(err.status.as_u16(), 422, "{err}");
    h.call(
        &h.admin,
        "sb_setup.settings.save",
        json!({"section": "user", "value": {"id": manager.user_id.to_string(), "active": true,
               "limits": {"max_invoice_minor": "", "no_void": false, "enter_doc_number": true}}}),
    )
    .await
    .expect("save limits");
    let err = h
        .call(&manager, "sb_trade.invoice.save", sale(None))
        .await
        .expect_err("must type a number");
    assert_eq!(err.status.as_u16(), 403, "{err}");
    h.call(&manager, "sb_trade.invoice.save", sale(Some("M-1")))
        .await
        .expect("typed by the limited member");
    h.call(&h.admin, "sb_trade.invoice.save", sale(None))
        .await
        .expect("admin may use the series");
}

/// TP-028: a limited member cannot give a discount above the percent cap.
#[tokio::test]
async fn user_discount_cap_refuses_a_bigger_discount() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-9", "customer").await;
    let fee = item(&ctx, "FEE", "service", 0).await;
    let manager = h.as_role("trade.manager").await;
    let sale = |discount: &str| {
        draft(
            "sale",
            &customer,
            vec![
                json!({"item_id": fee, "qty": "1", "unit_price_minor": "1000", "discount_minor": discount}),
            ],
            true,
        )
    };
    h.call(
        &h.admin,
        "sb_setup.settings.save",
        json!({"section": "user", "value": {"id": manager.user_id.to_string(), "active": true,
               "limits": {"max_invoice_minor": "", "max_discount_pct": "10", "no_void": false}}}),
    )
    .await
    .expect("save limits");
    let err = h
        .call(&manager, "sb_trade.invoice.save", sale("101"))
        .await
        .expect_err("above 10 percent");
    assert_eq!(err.status.as_u16(), 403, "{err}");
    h.call(&manager, "sb_trade.invoice.save", sale("100"))
        .await
        .expect("exactly 10 percent");
    h.call(&h.admin, "sb_trade.invoice.save", sale("500"))
        .await
        .expect("admin is never limited");
}

/// TP-259: a limited member cannot give one line a discount above the per-line percent cap,
/// even when the whole document stays under the document cap.
#[tokio::test]
async fn user_line_discount_cap_refuses_a_bigger_line_discount() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-8", "customer").await;
    let fee = item(&ctx, "FEE", "service", 0).await;
    let manager = h.as_role("trade.manager").await;
    let sale = |discount: &str| {
        draft(
            "sale",
            &customer,
            vec![
                json!({"item_id": fee, "qty": "1", "unit_price_minor": "1000", "discount_minor": discount}),
                json!({"item_id": fee, "qty": "1", "unit_price_minor": "9000", "discount_minor": "0"}),
            ],
            true,
        )
    };
    h.call(
        &h.admin,
        "sb_setup.settings.save",
        json!({"section": "user", "value": {"id": manager.user_id.to_string(), "active": true,
               "limits": {"max_invoice_minor": "", "max_discount_pct": "50", "max_line_discount_pct": "10", "no_void": false}}}),
    )
    .await
    .expect("save limits");
    let err = h
        .call(&manager, "sb_trade.invoice.save", sale("101"))
        .await
        .expect_err("above 10 percent of the line");
    assert_eq!(err.status.as_u16(), 403, "{err}");
    h.call(&manager, "sb_trade.invoice.save", sale("100"))
        .await
        .expect("exactly 10 percent of the line");
}

/// TP-259: a limited member cannot save a document with more lines than the line cap.
#[tokio::test]
async fn user_line_count_cap_refuses_a_longer_document() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let customer = party(&ctx, "C-9", "customer").await;
    let fee = item(&ctx, "FEE", "service", 0).await;
    let manager = h.as_role("trade.manager").await;
    let sale = |n: usize| {
        draft(
            "sale",
            &customer,
            (0..n)
                .map(|_| json!({"item_id": fee, "qty": "1", "unit_price_minor": "1000", "discount_minor": "0"}))
                .collect(),
            true,
        )
    };
    h.call(
        &h.admin,
        "sb_setup.settings.save",
        json!({"section": "user", "value": {"id": manager.user_id.to_string(), "active": true,
               "limits": {"max_invoice_minor": "", "max_discount_pct": "", "max_lines": "2", "no_void": false}}}),
    )
    .await
    .expect("save limits");
    let err = h
        .call(&manager, "sb_trade.invoice.save", sale(3))
        .await
        .expect_err("three lines above the cap");
    assert_eq!(err.status.as_u16(), 403, "{err}");
    h.call(&manager, "sb_trade.invoice.save", sale(2))
        .await
        .expect("two lines are allowed");
}

async fn club_balance(h: &Harness, a: &Actor, party: &str) -> String {
    h.call(a, "sb_party.club.points", json!({"id": party}))
        .await
        .expect("points")["balance"]
        .as_str()
        .unwrap_or("")
        .to_string()
}

async fn total_minor(h: &Harness, a: &Actor, id: &Value) -> Value {
    h.call(a, "sb_trade.invoice.get", json!({"id": id}))
        .await
        .expect("get")["total"]["minor"]
        .clone()
}

/// G3: posted sales earn points, points redeem as a discount, void gives them back.
#[tokio::test]
async fn club_points_are_earned_redeemed_and_reversed_with_the_invoice() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let _books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-9", "supplier").await;
    let customer = party(&ctx, "C-9", "customer").await;
    let ring = item(&ctx, "RING9", "goods", 1500).await;
    h.call(
        a,
        "sb_trade.invoice.save",
        draft(
            "purchase",
            &supplier,
            vec![line(&ring, "10", Some(1000))],
            true,
        ),
    )
    .await
    .expect("purchase");

    // club off: nothing earned, and points cannot be spent
    let off = h
        .call(
            a,
            "sb_trade.invoice.save",
            draft("sale", &customer, vec![line(&ring, "1", None)], true),
        )
        .await
        .expect("sale while off");
    assert_eq!(club_balance(&h, a, &customer).await, "0");
    assert!(off["id"].is_string());
    let mut want = draft("sale", &customer, vec![line(&ring, "1", None)], true);
    want["club_redeem_points"] = json!("5");
    let e = h
        .call(a, "sb_trade.invoice.save", want)
        .await
        .expect_err("club is off");
    assert_eq!(field(&e.body), ("club_redeem_points", "party.club_off"));

    h.call(
        a,
        "sb_party.club.rules_save",
        json!({"enabled": true, "earn_per": "100", "redeem_per": "10", "notify": true, "levels": []}),
    )
    .await
    .expect("rules");

    // 2 rings = 3000 -> 30 points, written as an append-only earn row
    h.call(
        a,
        "sb_trade.invoice.save",
        draft("sale", &customer, vec![line(&ring, "2", None)], true),
    )
    .await
    .expect("earning sale");
    assert_eq!(club_balance(&h, a, &customer).await, "30");

    // more points than the balance is refused
    let mut big = draft("sale", &customer, vec![line(&ring, "2", None)], true);
    big["club_redeem_points"] = json!("31");
    let e = h
        .call(a, "sb_trade.invoice.save", big)
        .await
        .expect_err("too many points");
    assert_eq!(
        field(&e.body),
        ("club_redeem_points", "party.club_points_short")
    );
    assert_eq!(club_balance(&h, a, &customer).await, "30");

    // 20 points = 200 off 3000 -> 2800 -> 28 new points: 30 - 20 + 28 = 38
    let mut spend = draft("sale", &customer, vec![line(&ring, "2", None)], true);
    spend["club_redeem_points"] = json!("20");
    let s = h
        .call(a, "sb_trade.invoice.save", spend)
        .await
        .expect("redeeming sale");
    assert_eq!(total_minor(&h, a, &s["id"]).await, json!("2800"), "{s}");
    assert_eq!(club_balance(&h, a, &customer).await, "38");

    // voiding the invoice takes the earned points back and returns the spent ones
    h.call(
        a,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": s["id"]}),
    )
    .await
    .expect("void");
    assert_eq!(club_balance(&h, a, &customer).await, "30");
    let rows = h
        .call(a, "sb_party.club.points", json!({"id": customer}))
        .await
        .expect("history");
    let kinds: Vec<&str> = rows["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .filter_map(|r| r["kind"].as_str())
        .collect();
    assert!(
        kinds.contains(&"redeem") && kinds.contains(&"reverse"),
        "{kinds:?}"
    );

    // the ledger cannot be edited or deleted by hand
    let cust: Uuid = customer.parse().expect("uuid");
    let rows = st::list_all(
        &ctx,
        "party",
        "party_point",
        Some(json!({"party": cust.to_string()})),
        &[],
    )
    .await
    .expect("ledger");
    assert!(rows.len() >= 4, "append-only rows stay: {}", rows.len());
    let id = st::id_of(&rows[0]).expect("id").to_string();
    assert!(
        h.delete(a, "party", "party_point", &id, 1).await.is_err(),
        "ledger rows are never deleted"
    );
    assert!(
        h.create(
            a,
            "party",
            "party_point",
            json!({"party": customer, "date": "2026-03-01", "points": 999})
        )
        .await
        .is_err(),
        "ledger rows are only written through the club capabilities"
    );
}

/// G3: converting a posted sale that used club points must not count the redeem twice.
#[tokio::test]
async fn club_redeem_is_not_counted_twice_after_convert() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let _books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-8", "supplier").await;
    let customer = party(&ctx, "C-8", "customer").await;
    let ring = item(&ctx, "RING8", "goods", 1500).await;
    h.call(
        a,
        "sb_trade.invoice.save",
        draft(
            "purchase",
            &supplier,
            vec![line(&ring, "10", Some(1000))],
            true,
        ),
    )
    .await
    .expect("purchase");
    h.call(
        a,
        "sb_party.club.rules_save",
        json!({"enabled": true, "earn_per": "100", "redeem_per": "10", "notify": false, "levels": []}),
    )
    .await
    .expect("rules");
    h.call(
        a,
        "sb_trade.invoice.save",
        draft("sale", &customer, vec![line(&ring, "2", None)], true),
    )
    .await
    .expect("earning sale");
    assert_eq!(club_balance(&h, a, &customer).await, "30");

    // 20 points = 200 off 3000 -> 2800 -> 28 new points
    let mut spend = draft("sale", &customer, vec![line(&ring, "2", None)], true);
    spend["club_redeem_points"] = json!("20");
    let s = h
        .call(a, "sb_trade.invoice.save", spend)
        .await
        .expect("redeeming sale");
    assert_eq!(total_minor(&h, a, &s["id"]).await, json!("2800"), "{s}");
    assert_eq!(club_balance(&h, a, &customer).await, "38");

    // back to a proforma: points are refunded and the draft is the pre-club 3000
    let d = h
        .call(a, "sb_trade.invoice.convert", json!({"id": s["id"]}))
        .await
        .expect("convert to proforma");
    assert_eq!(
        total_minor(&h, a, &d["id"]).await,
        json!("3000"),
        "club discount stripped: {d}"
    );
    assert_eq!(club_balance(&h, a, &customer).await, "30");

    // posting the proforma again earns on the full 3000 and does not discount twice
    let p = h
        .call(a, "sb_trade.invoice.convert", json!({"id": d["id"]}))
        .await
        .expect("post the proforma");
    assert_eq!(total_minor(&h, a, &p["id"]).await, json!("3000"), "{p}");
    assert_eq!(club_balance(&h, a, &customer).await, "60");
}

/// FLOW-7.4: with the company switch on, a non-admin's posted invoice stays `pending` (its entry
/// is a draft) until bulk approve releases it; an owner's invoice is never held.
#[tokio::test]
async fn approval_required_holds_invoices_until_approved() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("trade-appr").await;
    let ctx = h.ctx(&owner);
    let _books = basic_books(&ctx).await;
    let customer = party(&ctx, "C-A", "customer").await;
    let fee = item(&ctx, "FEE", "service", 0).await;
    let clerk = h.member(&owner, "tclerk", &["trade.manager"]).await;
    h.call(
        &owner,
        "sb_setup.settings.save",
        json!({"section": "company", "value": {"name": "Gold Ltd", "legal_name": "", "tax_id": "",
               "phone": "", "address": "", "city": "", "approval_required": true}}),
    )
    .await
    .expect("switch on");

    let body = draft("sale", &customer, vec![line(&fee, "1", Some(700))], true);
    let held = h
        .call(&clerk, "sb_trade.invoice.save", body.clone())
        .await
        .expect("member sale");
    let own = h
        .call(&owner, "sb_trade.invoice.save", body)
        .await
        .expect("owner sale");
    let status_of = async |id: &Value| -> Value {
        let list = h
            .call(&owner, "sb_trade.invoice.list", json!({}))
            .await
            .expect("list");
        list.as_array()
            .expect("array")
            .iter()
            .find(|i| i["id"] == *id)
            .map(|i| i["status"].clone())
            .expect("listed")
    };
    assert_eq!(status_of(&held["id"]).await, json!("pending"));
    assert_eq!(status_of(&own["id"]).await, json!("posted"));

    let done = h
        .call(&owner, "sb_ledger.journal.approve", json!({"all": true}))
        .await
        .expect("approve all");
    assert_eq!(done["approved"], json!(1), "{done}");
    assert_eq!(status_of(&held["id"]).await, json!("posted"));

    // voiding a held purchase refuses it: the received goods and the debt are gone again
    let supplier = party(&ctx, "S-A", "supplier").await;
    let ring = item(&ctx, "RING", "goods", 1500).await;
    let buy = draft(
        "purchase",
        &supplier,
        vec![line(&ring, "4", Some(100))],
        true,
    );
    let held = h
        .call(&clerk, "sb_trade.invoice.save", buy)
        .await
        .expect("member purchase");
    assert_eq!(status_of(&held["id"]).await, json!("pending"));
    assert_eq!(stock(&ctx, &ring).await, Decimal::from(4));
    h.call(
        &owner,
        "sb_trade.invoice.void",
        json!({"reason": "wrong entry", "id": held["id"]}),
    )
    .await
    .expect("refuse the held purchase");
    assert_eq!(status_of(&held["id"]).await, json!("void"));
    assert_eq!(stock(&ctx, &ring).await, Decimal::ZERO);
    assert_eq!(party_bal(&ctx, &supplier).await, 0);
    let late = h
        .call(&owner, "sb_ledger.journal.approve", json!({"all": true}))
        .await
        .expect("nothing left to approve");
    assert_eq!(late["approved"], json!(0), "{late}");
}

#[tokio::test]
async fn a_return_comes_back_at_the_cost_it_was_sold_at() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let supplier = party(&ctx, "S-20", "supplier").await;
    let customer = party(&ctx, "C-20", "customer").await;
    let ring = item(&ctx, "RET", "goods", 300).await;
    let save = async |v: Value| h.call(a, "sb_trade.invoice.save", v).await.expect("save");
    let buy = |price: i64| {
        draft(
            "purchase",
            &supplier,
            vec![line(&ring, "10", Some(price))],
            true,
        )
    };
    save(buy(100)).await;
    let sale = save(draft(
        "sale",
        &customer,
        vec![line(&ring, "10", Some(300))],
        true,
    ))
    .await;
    assert_eq!(bal(&ctx, &books, "cogs").await, 1_000);
    // the price rose since: the item's current cost is 200
    save(buy(200)).await;
    let mut back = draft(
        "sale_return",
        &customer,
        vec![line(&ring, "10", Some(300))],
        true,
    );
    back["return_of"] = sale["id"].clone();
    save(back).await;
    // the whole sale came back, so nothing is left in cost of sales
    assert_eq!(bal(&ctx, &books, "cogs").await, 0);
    assert_eq!(bal(&ctx, &books, "inventory").await, 3_000);
}
