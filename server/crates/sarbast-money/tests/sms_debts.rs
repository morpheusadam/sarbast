//! Shop-edition text messages against real books and a slow fake panel on this machine: who is
//! still owed, what the reminder button writes, and that nothing goes out twice.
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::routing::post;
use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::{Actor, Harness, harness};
use serde_json::{Value, json};

async fn exec(h: &Harness, a: &Actor, cap: &str, input: Value) -> Value {
    h.exec(a, cap, input)
        .await
        .unwrap_or_else(|e| panic!("{cap}: {e} {:?}", e.errors))
}

async fn make(h: &Harness, app: &str, model: &str, v: Value) -> String {
    let r = st::create(
        &h.ctx(&h.admin),
        app,
        model,
        &st::rec(v),
        &["edition_profile"],
    )
    .await
    .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
    st::id_of(&r).expect("id").to_string()
}

async fn log(h: &Harness) -> Vec<Value> {
    exec(h, &h.admin, "sb_party.sms.log", json!({})).await["rows"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

/// The newest message of one event to one contact.
async fn message(h: &Harness, party: &str, event: &str) -> Option<Value> {
    log(h)
        .await
        .into_iter()
        .find(|r| r["party_id"] == party && r["event"] == event)
}

async fn sweep(h: &Harness) -> Value {
    exec(h, &h.admin, "sb_party.sms.sweep", json!({})).await
}

/// A panel that takes a moment to answer and remembers every request.
async fn slow_panel() -> Arc<Mutex<Vec<String>>> {
    let seen = Arc::new(Mutex::new(Vec::<String>::new()));
    let got = seen.clone();
    let app = Router::new().route(
        "/v1/api/send",
        post(move |body: String| {
            let got = got.clone();
            async move {
                got.lock().expect("lock").push(body);
                tokio::time::sleep(Duration::from_millis(300)).await;
                r#"{"data":{"message_outbox_ids":[41]},"meta":{"status":true}}"#
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let url = format!("http://{}", listener.local_addr().expect("addr"));
    tokio::spawn(async move { axum::serve(listener, app).await });
    sarbast_party::smsgw_live::set_test_base(Some(url));
    seen
}

#[tokio::test]
async fn reminders_claim_only_what_is_still_owed_and_go_out_once() {
    let Some(h) = harness!() else { return };
    let a = h.admin.clone();
    let books = basic_books(&h.ctx(&a)).await;
    let ctx = h.ctx(&a);
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("companies")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(
            json!({"name": "Test Shop", "country_profile": "iran", "edition_profile": "inventory"}),
        ),
        &["edition_profile", "country_profile"],
    )
    .await
    .expect("shop company");
    let till = make(
        &h,
        "money",
        "cash_account",
        json!({"code": "C1", "name": "Till", "kind": "cash",
               "unit": books.iqd.to_string(), "account": books.account("cash").to_string()}),
    )
    .await;
    let buyer = |code: &str, phone: &str| json!({"code": code, "name": format!("Buyer {code}"), "kind": "customer", "phone": phone});
    let part = make(&h, "party", "party", buyer("1", "09350000001")).await;
    let account = make(&h, "party", "party", buyer("2", "09350000002")).await;
    let returned = make(&h, "party", "party", buyer("3", "09350000003")).await;
    let typo = make(&h, "party", "party", buyer("4", "02188000000")).await;
    let monthly = make(&h, "party", "party", buyer("5", "09350000005")).await;

    let day = |shift: i64| {
        (time::OffsetDateTime::now_utc().date() + time::Duration::days(shift)).to_string()
    };
    let sale = async |party: &str, due: i64| {
        exec(
            &h,
            &a,
            "sb_trade.invoice.save",
            json!({"kind": "sale", "party_id": party, "post": true, "date": day(-10),
                   "due_date": day(due),
                   "lines": [{"description": "Work", "qty": "1", "unit_price_minor": "100000"}]}),
        )
        .await["id"]
            .as_str()
            .expect("sale id")
            .to_string()
    };
    let on_account = async |party: &str, minor: &str| {
        exec(
            &h,
            &a,
            "sb_money.payment.save",
            json!({"kind": "receipt", "party_id": party, "account_id": till,
                   "date": day(0), "amount_minor": minor}),
        )
        .await
    };

    // two sales and money on account: the older one is covered first
    let old = sale(&part, -5).await;
    sale(&part, -2).await;
    on_account(&part, "140000").await;
    // paid in full without naming the invoice, and goods brought back
    sale(&account, -2).await;
    on_account(&account, "100000").await;
    let back = sale(&returned, -2).await;
    exec(
        &h,
        &a,
        "sb_trade.invoice.save",
        json!({"kind": "sale_return", "party_id": returned, "return_of": back, "post": true,
               "date": day(-1),
               "lines": [{"description": "Work", "qty": "1", "unit_price_minor": "100000"}]}),
    )
    .await;
    sale(&typo, -2).await;

    exec(
        &h,
        &a,
        "sb_party.sms.event_save",
        json!({"key": "overdue", "on": true, "body": "", "pattern": ""}),
    )
    .await;
    assert_eq!(sweep(&h).await["created"], 2);
    let owed = message(&h, &part, "overdue").await.expect("part paid");
    assert!(
        owed["body"].as_str().unwrap_or("").contains("60,000"),
        "{owed}"
    );
    assert!(message(&h, &account, "overdue").await.is_none());
    assert!(message(&h, &returned, "overdue").await.is_none());
    assert!(!old.is_empty());

    // the reminder button writes the shop's own instalment text, not the old English one
    let plan_sale = sale(&monthly, 20).await;
    exec(
        &h,
        &a,
        "sb_money.instalment.create",
        json!({"invoice_id": plan_sale, "count": 2, "date": day(0), "first_due": day(2),
               "period": "monthly"}),
    )
    .await;
    exec(
        &h,
        &a,
        "sb_money.reminder.save",
        json!({"enabled": true, "days": "3"}),
    )
    .await;
    let run = exec(&h, &a, "sb_money.reminder.send", json!({})).await;
    assert_eq!(run["sent"], 1);
    let text = message(&h, &monthly, "instalment_due")
        .await
        .expect("instalment");
    let body = text["body"].as_str().unwrap_or("");
    let jalali = {
        let d = time::OffsetDateTime::now_utc().date() + time::Duration::days(2);
        let (y, m, d) = sarbast_posting::jalali::to_jalali(d);
        format!("{y}/{m:02}/{d:02}")
    };
    assert!(
        body.contains("قسط") && body.contains("50,000") && body.contains(&jalali),
        "{body}"
    );

    // with a panel: the event of the button is off, so its text waits for the owner
    let panel = slow_panel().await;
    exec(
        &h,
        &a,
        "sb_party.sms.config_save",
        json!({"provider": "ippanel", "key": "test-key-123456", "sender": "+983000000",
               "from_hour": 0, "to_hour": 24, "enabled": true}),
    )
    .await;
    let second = make(&h, "party", "party", buyer("6", "09350000006")).await;
    sale(&second, -2).await;
    let (one, two) = tokio::join!(sweep(&h), sweep(&h));
    let sent = one["sent"].as_i64().unwrap_or(0) + two["sent"].as_i64().unwrap_or(0);
    assert_eq!(sent, 2, "{one} {two}");
    assert_eq!(
        panel.lock().expect("lock").len(),
        2,
        "a message went out twice"
    );

    // a corrected number is used by the retry
    let failed = message(&h, &typo, "overdue").await.expect("typo");
    assert_eq!(failed["error"], "bad_phone");
    let ctx = h.ctx(&a);
    let id = uuid::Uuid::parse_str(&typo).expect("id");
    let contact = st::get(&ctx, "party", "party", id).await.expect("contact");
    st::update(
        &ctx,
        "party",
        "party",
        id,
        st::version_of(&contact),
        &st::rec(json!({"phone": "09350000004"})),
        &[],
    )
    .await
    .expect("corrected");
    let again = exec(&h, &a, "sb_party.sms.send", json!({"id": failed["id"]})).await;
    assert_eq!(again["status"], "sent");
    assert_eq!(
        message(&h, &typo, "overdue").await.expect("typo")["phone"],
        "09350000004"
    );

    // nobody who asked for silence gets a message by hand either
    exec(
        &h,
        &a,
        "sb_party.sms.opt_out",
        json!({"party_id": monthly, "off": true}),
    )
    .await;
    let state = exec(
        &h,
        &a,
        "sb_party.sms.opt_state",
        json!({"party_id": monthly}),
    )
    .await;
    assert_eq!(state["off"], true);
    let waiting = message(&h, &monthly, "instalment_due").await.expect("row");
    assert_eq!(waiting["status"], "cancelled");
    let third = make(&h, "party", "party", buyer("7", "02188000000")).await;
    sale(&third, -2).await;
    sweep(&h).await;
    let failed = message(&h, &third, "overdue").await.expect("third");
    exec(
        &h,
        &a,
        "sb_party.sms.opt_out",
        json!({"party_id": third, "off": true}),
    )
    .await;
    let e = h
        .exec(&a, "sb_party.sms.send", json!({"id": failed["id"]}))
        .await
        .expect_err("opted out");
    assert_eq!(e.errors[0].code, "party.sms_opted_out");

    // paid since it was written: a failed text is withdrawn, not offered for a retry
    let fourth = make(&h, "party", "party", buyer("8", "02188000000")).await;
    sale(&fourth, -2).await;
    sweep(&h).await;
    on_account(&fourth, "100000").await;
    sweep(&h).await;
    let gone = message(&h, &fourth, "overdue").await.expect("fourth");
    assert_eq!(gone["status"], "cancelled");
    sarbast_party::smsgw_live::set_test_base(None);
}
