//! Foreign-currency receipts and payments: manual rate, live rate (fake market), missing rate,
//! overwrite, a rate frozen on the document, and base currencies IQD / toman / rial
//! (needs the test database).

use sarbast_money::rates::{FakeMarket, set_iran_provider};
use sarbast_posting::st;
use sarbast_testkit::Harness;
use sarbast_testkit::fixtures::{Books, basic_books};
use sarbast_testkit::harness;
use serde_json::{Value, json};
use sotun_kernel::Ctx;

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
    st::id_of(&r).expect("id").to_string()
}

async fn company_patch(ctx: &Ctx, patch: Value) {
    let company = st::list(ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        ctx,
        "setup",
        "company",
        st::id_of(&company).unwrap(),
        st::version_of(&company),
        &st::rec(patch),
        &[],
    )
    .await
    .expect("company update");
}

struct Fx {
    books: Books,
    dollars: String,
    cust: String,
}

/// Books with a dollar till and a customer; the base unit becomes `base` (code, scale) when it
/// is not the fixture's IQD.
async fn fx(h: &Harness, base: &str) -> Fx {
    let ctx = h.ctx(&h.admin);
    let books = basic_books(&ctx).await;
    if base != "IQD" {
        let u = make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": base, "name": base, "kind": "currency", "scale": 0}),
        )
        .await;
        company_patch(&ctx, json!({ "base_unit": u })).await;
    }
    let dollars = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D1", "name": "Dollar till", "kind": "cash",
               "unit": books.usd.to_string(), "account": books.account("cash").to_string()}),
    )
    .await;
    let cust = make(
        &ctx,
        "party",
        "party",
        json!({"code": "C001", "name": "Party C001", "kind": "customer"}),
    )
    .await;
    Fx {
        books,
        dollars,
        cust,
    }
}

fn receipt(f: &Fx, extra: Value) -> Value {
    let mut v = json!({"kind": "receipt", "party_id": f.cust, "account_id": f.dollars,
                       "date": "2026-03-05", "amount_minor": "250000"});
    for (k, x) in extra.as_object().expect("object") {
        v[k] = x.clone();
    }
    v
}

async fn row(h: &Harness, id: &str) -> Value {
    let list = h
        .exec(&h.admin, "sb_money.payment.list", json!({}))
        .await
        .expect("list");
    list["rows"]
        .as_array()
        .or_else(|| list.as_array())
        .expect("rows")
        .iter()
        .find(|r| r["id"].as_str() == Some(id))
        .cloned()
        .expect("row")
}

#[tokio::test]
async fn manual_rate_is_frozen_on_the_receipt() {
    let Some(h) = harness!() else { return };
    let f = fx(&h, "IQD").await;
    let saved = h
        .exec(
            &h.admin,
            "sb_money.payment.save",
            receipt(&f, json!({"rate": "1310"})),
        )
        .await
        .expect("save");
    let r = row(&h, saved["id"].as_str().unwrap()).await;
    // 2,500.00 USD at 1310 IQD
    assert_eq!(r["base_minor"], "3275000");
    assert_eq!(r["rate"], "1310");
    assert_eq!(r["rate_source"], "manual");
    assert!(r["rate_at"].as_str().is_some_and(|t| t.ends_with('Z')));
    assert_eq!(r["amount"]["unit"], "USD");
}

#[tokio::test]
async fn live_rate_comes_from_the_chosen_source_and_is_stored() {
    let Some(h) = harness!() else { return };
    set_iran_provider(Box::new(FakeMarket));
    let f = fx(&h, "IQD").await;
    let q = h
        .exec(
            &h.admin,
            "sb_money.rate.quote",
            json!({"unit": "USD", "live": true, "source": "iran_market"}),
        )
        .await
        .expect("quote");
    assert_eq!(q["rate"], "1310");
    assert_eq!(q["source"], "iran_market");
    assert_eq!(q["from"], "live");
    let saved = h
        .exec(
            &h.admin,
            "sb_money.payment.save",
            receipt(&f, json!({"live_rate": true, "rate_source": "iran_market"})),
        )
        .await
        .expect("save");
    let r = row(&h, saved["id"].as_str().unwrap()).await;
    assert_eq!(r["base_minor"], "3275000");
    assert_eq!(r["rate_source"], "iran_market");
    // the unconfigured feed slot is refused, not guessed
    let e = h
        .exec(
            &h.admin,
            "sb_money.rate.quote",
            json!({"unit": "USD", "live": true, "source": "nope"}),
        )
        .await
        .expect_err("unknown source");
    assert_eq!(e.code, "validation", "{e}");
}

#[tokio::test]
async fn missing_rate_is_refused_and_quoted_as_null() {
    let Some(h) = harness!() else { return };
    let f = fx(&h, "IQD").await;
    let e = h
        .exec(&h.admin, "sb_money.payment.save", receipt(&f, json!({})))
        .await
        .expect_err("no rate");
    assert_eq!(e.code, "rate_missing", "{e}");
    let q = h
        .exec(&h.admin, "sb_money.rate.quote", json!({"unit": "USD"}))
        .await
        .expect("quote");
    assert!(q["rate"].is_null(), "{q}");
    // a rate that is not above zero is a field error
    let e = h
        .exec(
            &h.admin,
            "sb_money.payment.save",
            receipt(&f, json!({"rate": "0"})),
        )
        .await
        .expect_err("zero rate");
    assert_eq!(e.code, "validation", "{e}");
}

#[tokio::test]
async fn typed_rate_overwrites_the_table_and_later_rates_do_not_move_it() {
    let Some(h) = harness!() else { return };
    let f = fx(&h, "IQD").await;
    let ctx = h.ctx(&h.admin);
    company_patch(
        &ctx,
        json!({ "currency_rates": [{"code": "USD", "rate": "1300", "date": "2026-03-01"}] }),
    )
    .await;
    let q = h
        .exec(
            &h.admin,
            "sb_money.rate.quote",
            json!({"unit": "USD", "date": "2026-03-05"}),
        )
        .await
        .expect("quote");
    assert_eq!(
        (q["rate"].as_str(), q["from"].as_str()),
        (Some("1300"), Some("table"))
    );

    // no typed rate: the table's 1300
    let a = h
        .exec(&h.admin, "sb_money.payment.save", receipt(&f, json!({})))
        .await
        .expect("table save");
    // a typed rate wins over the table
    let b = h
        .exec(
            &h.admin,
            "sb_money.payment.save",
            receipt(&f, json!({"rate": "1305"})),
        )
        .await
        .expect("typed save");
    // the company then changes its rate; saved documents keep what they froze
    company_patch(
        &ctx,
        json!({ "currency_rates": [{"code": "USD", "rate": "1300", "date": "2026-03-01"},
                                   {"code": "USD", "rate": "1500", "date": "2026-03-04"}] }),
    )
    .await;
    let ra = row(&h, a["id"].as_str().unwrap()).await;
    let rb = row(&h, b["id"].as_str().unwrap()).await;
    assert_eq!(
        (ra["base_minor"].as_str(), ra["rate_source"].as_str()),
        (Some("3250000"), Some("table"))
    );
    assert_eq!(
        (rb["base_minor"].as_str(), rb["rate_source"].as_str()),
        (Some("3262500"), Some("manual"))
    );
    let ar = sarbast_money::common::ledger_base_balance(&ctx, f.books.account("ar"), f.books.usd)
        .await
        .expect("base balance");
    assert_eq!(ar, -(3_250_000 + 3_262_500));
}

#[tokio::test]
async fn base_currency_may_be_toman_or_rial() {
    for base in ["IRT", "IRR"] {
        let Some(h) = harness!() else { return };
        let f = fx(&h, base).await;
        let saved = h
            .exec(
                &h.admin,
                "sb_money.payment.save",
                receipt(&f, json!({"rate": "62000"})),
            )
            .await
            .expect("save");
        let r = row(&h, saved["id"].as_str().unwrap()).await;
        // 2,500.00 USD at 62,000 per dollar
        assert_eq!(r["base_minor"], "155000000", "{base}");
        let q = h
            .exec(&h.admin, "sb_money.rate.quote", json!({"unit": base}))
            .await
            .expect("quote");
        assert_eq!(q["from"], "base", "the base currency needs no rate");
    }
}

#[tokio::test]
async fn a_sent_rate_source_and_time_are_checked() {
    let Some(h) = harness!() else { return };
    let f = fx(&h, "IQD").await;
    let save = |extra: Value| {
        let mut input = receipt(&f, json!({"rate": "1310"}));
        for (k, v) in extra.as_object().unwrap() {
            input[k] = v.clone();
        }
        h.exec(&h.admin, "sb_money.payment.save", input)
    };
    let issue = |e: &sotun_types::Error| e.errors.first().map(|x| x.code.clone());
    let e = save(json!({"rate_source": "made_up"}))
        .await
        .expect_err("unknown source");
    assert_eq!(issue(&e).as_deref(), Some("rate_source.unknown"));
    for bad in ["yesterday", "2026-13-40T00:00:00Z", "2026-12-20"] {
        let e = save(json!({"rate_at": bad}))
            .await
            .expect_err("not a timestamp");
        assert_eq!(issue(&e).as_deref(), Some("rate_at.invalid"), "{bad}");
    }
    let future = (time::OffsetDateTime::now_utc() + time::Duration::hours(2))
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap();
    let e = save(json!({"rate_at": future}))
        .await
        .expect_err("in the future");
    assert_eq!(issue(&e).as_deref(), Some("rate_at.future"));
    // a live-looking source, a past time (with an offset) and a tiny skew are all kept
    let soon = (time::OffsetDateTime::now_utc() + time::Duration::seconds(60))
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap();
    for (src, at, want) in [
        (
            "er_api",
            "2026-12-01T10:30:00+03:00",
            "2026-12-01T07:30:00Z",
        ),
        ("table", soon.as_str(), ""),
    ] {
        let saved = save(json!({"rate_source": src, "rate_at": at}))
            .await
            .expect("accepted");
        let r = row(&h, saved["id"].as_str().unwrap()).await;
        assert_eq!(r["rate_source"], src);
        if !want.is_empty() {
            assert_eq!(r["rate_at"], want);
        }
    }
}

#[tokio::test]
async fn paying_out_of_a_foreign_box_relieves_its_cost_and_books_the_fx_difference() {
    let Some(h) = harness!() else { return };
    let f = fx(&h, "IQD").await;
    let ctx = h.ctx(&h.admin);
    let cash = f.books.account("cash");
    // 2,500.00 USD in at 1310 (cost 3,275,000), all of it paid out at 1400 (value 3,500,000)
    h.exec(
        &h.admin,
        "sb_money.payment.save",
        receipt(&f, json!({"rate": "1310"})),
    )
    .await
    .expect("receipt");
    // to someone else: paid back to the same person the party's side would lose what the box gains
    let other = st::create(
        &ctx,
        "party",
        "party",
        &st::rec(json!({"code": "S900", "name": "Supplier", "kind": "supplier"})),
        &[],
    )
    .await
    .expect("party");
    let mut out = receipt(&f, json!({"rate": "1400", "date": "2026-03-06"}));
    out["kind"] = json!("payment");
    out["party_id"] = json!(st::id_of(&other).expect("id").to_string());
    h.exec(&h.admin, "sb_money.payment.save", out)
        .await
        .expect("payment");
    let dollars = sarbast_money::common::ledger_balance(&ctx, cash, f.books.usd)
        .await
        .expect("box");
    assert_eq!(dollars, 0, "the dollar box is empty");
    let basis = sarbast_money::common::ledger_base_balance(&ctx, cash, f.books.usd)
        .await
        .expect("basis");
    assert_eq!(basis, 0, "the cost basis clears with the last dollar");
    // the 225,000 above cost is a realised gain (credit)
    let fx_gain =
        sarbast_money::common::ledger_balance(&ctx, f.books.account("fx_gain_loss"), f.books.iqd)
            .await
            .expect("fx");
    assert_eq!(fx_gain, -225_000);
}

#[tokio::test]
async fn an_expense_out_of_a_foreign_box_relieves_its_cost_and_books_the_fx_difference() {
    let Some(h) = harness!() else { return };
    let f = fx(&h, "IQD").await;
    let ctx = h.ctx(&h.admin);
    let cash = f.books.account("cash");
    // 2,500.00 USD in at 1310 (cost 3,275,000), all of it spent at 1400 (value 3,500,000)
    h.exec(
        &h.admin,
        "sb_money.payment.save",
        receipt(&f, json!({"rate": "1310"})),
    )
    .await
    .expect("receipt");
    h.exec(
        &h.admin,
        "sb_money.expense.save",
        json!({"kind": "expense", "reason": "fuel", "account_id": f.dollars,
               "date": "2026-03-06", "amount_minor": "250000", "rate": "1400"}),
    )
    .await
    .expect("expense");
    let dollars = sarbast_money::common::ledger_balance(&ctx, cash, f.books.usd)
        .await
        .expect("box");
    assert_eq!(dollars, 0, "the dollar box is empty");
    let basis = sarbast_money::common::ledger_base_balance(&ctx, cash, f.books.usd)
        .await
        .expect("basis");
    assert_eq!(basis, 0, "the cost basis clears with the last dollar");
    let fx_gain =
        sarbast_money::common::ledger_balance(&ctx, f.books.account("fx_gain_loss"), f.books.iqd)
            .await
            .expect("fx");
    assert_eq!(fx_gain, -225_000);
}

async fn set_rate(h: &Harness, input: Value) -> Value {
    h.exec(&h.admin, "sb_money.rate.set", input)
        .await
        .unwrap_or_else(|e| panic!("rate.set: {e} {:?}", e.errors))
}

async fn doc_row(h: &Harness, number: &str) -> Value {
    let list = h
        .exec(
            &h.admin,
            "sb_ledger.document.list",
            json!({ "number": number }),
        )
        .await
        .expect("document list");
    list.as_array()
        .or_else(|| list["rows"].as_array())
        .expect("rows")
        .iter()
        .find(|r| r["number"].as_str() == Some(number))
        .cloned()
        .expect("document row")
}

/// FAM-2 header rate: the table rate is kept on the document (with decimals, source and row
/// date), quoted with a stale flag, and a company limit turns a stale rate into a 409 confirm.
#[tokio::test]
async fn header_rate_is_stored_listed_and_stale_is_a_confirm() {
    let Some(h) = harness!() else { return };
    let f = fx(&h, "IQD").await;
    // per-row upsert keyed by currency and date, other rows stay
    set_rate(
        &h,
        json!({"code": "USD", "rate": "1300.5", "date": "2026-03-01"}),
    )
    .await;
    set_rate(
        &h,
        json!({"code": "USD", "rate": "1301", "date": "2026-03-02"}),
    )
    .await;
    set_rate(
        &h,
        json!({"code": "USD", "rate": "1300.75", "date": "2026-03-01"}),
    )
    .await;
    let q = h
        .exec(
            &h.admin,
            "sb_money.rate.quote",
            json!({"unit": "USD", "date": "2026-03-01"}),
        )
        .await
        .expect("quote");
    assert_eq!(q["rate"], "1300.75");
    assert_eq!(q["rate_date"], "2026-03-01");
    assert_eq!(q["stale"], false);
    let q = h
        .exec(
            &h.admin,
            "sb_money.rate.quote",
            json!({"unit": "USD", "date": "2026-03-05"}),
        )
        .await
        .expect("quote");
    assert_eq!(q["rate"], "1301");
    assert_eq!(q["stale"], true);

    // a stale rate is allowed by default and listed on the document header
    let r = h
        .exec(
            &h.admin,
            "sb_money.payment.save",
            receipt(&f, json!({"date": "2026-03-02"})),
        )
        .await
        .expect("receipt");
    let d = doc_row(&h, r["number"].as_str().expect("number")).await;
    assert_eq!(d["doc_unit"], "USD");
    assert_eq!(d["rate"], "1301");
    assert_eq!(d["rate_source"], "table");
    assert_eq!(d["rate_date"], "2026-03-02");

    // the company limit: a rate older than 2 days needs an explicit confirm
    let ctx = h.ctx(&h.admin);
    company_patch(&ctx, json!({ "rate_stale_days": "2" })).await;
    let e = h
        .exec(
            &h.admin,
            "sb_money.payment.save",
            receipt(&f, json!({"date": "2026-03-20"})),
        )
        .await
        .expect_err("stale");
    assert_eq!(e.code, "rate_stale", "{e}");
    assert_eq!(e.status, 409);
    h.exec(
        &h.admin,
        "sb_money.payment.save",
        receipt(&f, json!({"date": "2026-03-20", "accept_stale": true})),
    )
    .await
    .expect("accepted stale");
    // a typed rate is never stale
    h.exec(
        &h.admin,
        "sb_money.payment.save",
        receipt(&f, json!({"date": "2026-03-20", "rate": "1400.1"})),
    )
    .await
    .expect("typed");
}

/// A cash count of a dollar box with no table rate is valued at the box's carried rate.
#[tokio::test]
async fn cash_count_of_a_foreign_box_uses_the_carried_rate() {
    let Some(h) = harness!() else { return };
    let f = fx(&h, "IQD").await;
    // 100.00 USD in at 1300 (typed base 130,000 IQD)
    h.exec(
        &h.admin,
        "sb_money.payment.save",
        receipt(&f, json!({"amount_minor": "10000", "base_minor": "130000"})),
    )
    .await
    .expect("receipt");
    let c = h
        .exec(
            &h.admin,
            "sb_money.cashcount.save",
            json!({"account_id": f.dollars, "counted_minor": "9000", "date": "2026-03-06"}),
        )
        .await
        .unwrap_or_else(|e| panic!("count: {e} {:?}", e.errors));
    let d = doc_row(&h, c["number"].as_str().expect("number")).await;
    assert_eq!(d["rate_source"], "carried");
    assert_eq!(d["rate"], "1300");
}

/// The strict input lists every field the handler reads: a typed base value on a cash count and a
/// settlement rate on a transfer reading are part of the command, not unknown keys.
#[tokio::test]
async fn count_and_transfer_reading_accept_their_rate_fields() {
    let Some(h) = harness!() else { return };
    let f = fx(&h, "IQD").await;
    let ok = |cap: &'static str, v: Value| {
        let h = &h;
        async move {
            h.exec(&h.admin, cap, v)
                .await
                .unwrap_or_else(|e| panic!("{cap}: {e} {:?}", e.errors))
        }
    };
    ok(
        "sb_money.payment.save",
        receipt(&f, json!({"amount_minor": "10000", "base_minor": "130000"})),
    )
    .await;
    let c = ok(
        "sb_money.cashcount.save",
        json!({"account_id": f.dollars, "counted_minor": "9000", "date": "2026-03-06", "base_minor": "14000"}),
    )
    .await;
    assert!(c["number"].is_string());

    let creditor = make(
        &h.ctx(&h.admin),
        "party",
        "party",
        json!({"code": "S001", "name": "Party S001", "kind": "supplier"}),
    )
    .await;
    let req = ok(
        "sb_money.transfer_read.create",
        json!({"party_id": creditor, "account_ref": "IR1", "amount_minor": "130000", "date": "2026-03-06"}),
    )
    .await;
    let share = json!({"request_id": req["id"], "party_id": f.cust, "amount_minor": "130000", "date": "2026-03-06"});
    ok("sb_money.transfer_read.assign", share.clone()).await;
    let mut said = share;
    said["tracking_code"] = json!("T1");
    said["settle_unit"] = json!("USD");
    said["settle_rate"] = json!("1300");
    ok("sb_money.transfer_read.announce", said).await;
    // 130,000 at 1300 takes 100.00 USD off the payer, on top of the 100.00 he already paid
    let fb = ok("sb_party.party.foreign_balances", json!({})).await;
    let usd = fb
        .as_array()
        .expect("rows")
        .iter()
        .find(|r| r["party_id"] == json!(f.cust))
        .and_then(|r| r["balance"].as_array()?.iter().find(|b| b["unit"] == "USD"))
        .expect("usd balance")["minor"]
        .clone();
    assert_eq!(usd, json!("-20000"));
}
