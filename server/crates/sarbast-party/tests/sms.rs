//! Shop-edition text messages against a fake SMS panel on this machine: nothing leaves it.
use std::sync::{Arc, Mutex};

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
        &["total_minor", "paid_minor", "state"],
    )
    .await
    .unwrap_or_else(|e| panic!("{app}.{model}: {e} {:?}", e.errors));
    st::id_of(&r).expect("id").to_string()
}

async fn log(h: &Harness) -> Vec<Value> {
    exec(h, &h.admin, "sb_party.sms.log", json!({})).await["rows"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

/// A panel that accepts everything except numbers ending in 9, and remembers what it got.
async fn fake_panel() -> Arc<Mutex<Vec<String>>> {
    let seen = Arc::new(Mutex::new(Vec::<String>::new()));
    let got = seen.clone();
    let app = Router::new().route(
        "/v1/api/send",
        post(move |body: String| {
            let got = got.clone();
            async move {
                got.lock().expect("lock").push(body.clone());
                if body.contains("0009\"") {
                    r#"{"meta":{"status":false,"message":"bad number for test-key-123456"}}"#
                } else {
                    r#"{"data":{"message_outbox_ids":[41]},"meta":{"status":true}}"#
                }
            }
        }),
    );
    let list = |body: &'static str| axum::routing::get(move || async move { body });
    let app = app
        .route(
            "/v1/api/number/numbers",
            list(r#"{"data":[{"number":"+983000000"}],"meta":{"status":true}}"#),
        )
        .route(
            "/v1/api/patterns",
            list(
                r#"{"data":[{"pattern_code":"ok1","pattern_status":"active",
                     "pattern_message":"Hi %who%","variable":[{"name":"who"}]},
                    {"pattern_code":"no1","pattern_status":"inactive"}],
                    "meta":{"status":true,"last_page":1}}"#,
            ),
        )
        // this account may not read its phonebooks: the other lists still come
        .route(
            "/v1/api/phonebooks/list-new",
            list(r#"{"data":null,"meta":{"status":false,"message":"no access"}}"#),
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
async fn due_debts_are_written_once_and_sent_only_through_a_panel() {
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
    let buyer = |code: &str, phone: &str| json!({"code": code, "name": format!("Buyer {code}"), "kind": "customer", "phone": phone});
    let good = make(&h, "party", "party", buyer("1", "09350000001")).await;
    let refused = make(&h, "party", "party", buyer("2", "09350000009")).await;
    let landline = make(&h, "party", "party", buyer("3", "02188000000")).await;
    let quiet = make(&h, "party", "party", buyer("4", "09350000004")).await;
    exec(
        &h,
        &a,
        "sb_party.sms.opt_out",
        json!({"party_id": quiet, "off": true}),
    )
    .await;
    // two days past due, long past due (never flooded), and paid
    // what they owe is in the books: money handed to them
    let till = make(
        &h,
        "money",
        "cash_account",
        json!({"code": "C1", "name": "Till", "kind": "cash",
               "unit": books.iqd.to_string(), "account": books.account("cash").to_string()}),
    )
    .await;
    for party in [&good, &refused, &landline, &quiet] {
        exec(
            &h,
            &a,
            "sb_money.payment.save",
            json!({"kind": "payment", "party_id": party, "account_id": till,
                   "date": time::OffsetDateTime::now_utc().date().to_string(),
                   "amount_minor": "5000"}),
        )
        .await;
    }
    let day = |shift: i64| {
        let d = time::OffsetDateTime::now_utc().date() + time::Duration::days(shift);
        d.to_string()
    };
    for (n, party, due, paid) in [
        ("1", &good, -2, 0),
        ("2", &refused, -2, 0),
        ("3", &landline, -2, 0),
        ("4", &quiet, -2, 0),
        ("5", &good, -90, 0),
        ("6", &good, -3, 5000),
    ] {
        make(
            &h,
            "trade",
            "invoice",
            json!({"number": format!("S-{n}"), "kind": "sale", "party": party, "date": day(-100),
                   "due_date": day(due), "unit": books.iqd.to_string(), "state": "posted",
                   "total_minor": "5000", "paid_minor": paid.to_string()}),
        )
        .await;
    }
    // nothing while the event is off
    let off = exec(&h, &a, "sb_party.sms.sweep", json!({})).await;
    assert_eq!(off["created"], 0);
    exec(
        &h,
        &a,
        "sb_party.sms.event_save",
        json!({"key": "overdue", "on": true, "body": "", "pattern": ""}),
    )
    .await;
    // without a panel the messages wait; none is called sent
    let waiting = exec(&h, &a, "sb_party.sms.sweep", json!({})).await;
    assert_eq!(
        (waiting["created"].as_i64(), waiting["sent"].as_i64()),
        (Some(3), Some(0))
    );
    let rows = log(&h).await;
    assert!(rows.iter().all(|r| r["status"] != "sent"));
    assert!(
        rows.iter()
            .any(|r| r["status"] == "failed" && r["error"] == "bad_phone")
    );
    assert_eq!(
        exec(&h, &a, "sb_party.sms.sweep", json!({})).await["created"],
        0
    );

    let panel = fake_panel().await;
    let saved = exec(
        &h,
        &a,
        "sb_party.sms.config_save",
        json!({"provider": "ippanel", "key": "test-key-123456", "sender": "+983000000",
               "from_hour": 0, "to_hour": 24, "enabled": true}),
    )
    .await;
    assert_eq!(saved["key_hint"], "••••3456");
    assert!(!saved.to_string().contains("test-key"));
    let sent = exec(&h, &a, "sb_party.sms.sweep", json!({})).await;
    assert_eq!(
        (sent["sent"].as_i64(), sent["failed"].as_i64()),
        (Some(1), Some(1))
    );
    let rows = log(&h).await;
    let of = |id: &str| {
        rows.iter()
            .find(|r| r["party_id"] == id)
            .cloned()
            .unwrap_or_default()
    };
    assert_eq!(of(&good)["status"], "sent");
    assert!(of(&good)["body"].as_str().unwrap_or("").contains("S-1"));
    assert!(of(&good)["body"].as_str().unwrap_or("").contains("5,000"));
    assert_eq!(of(&refused)["status"], "failed");
    assert!(!of(&refused)["answer"].to_string().contains("test-key"));
    assert_eq!(panel.lock().expect("lock").len(), 2);

    // a retry asks the panel again; the test message never enters the log
    let again = exec(
        &h,
        &a,
        "sb_party.sms.send",
        json!({"id": of(&refused)["id"]}),
    )
    .await;
    assert_eq!(again["status"], "failed");
    let tried = exec(
        &h,
        &a,
        "sb_party.sms.test",
        json!({"phone": "0935 000 0002"}),
    )
    .await;
    assert_eq!(tried["status"], "sent");
    assert_eq!(log(&h).await.len(), 3);
    let events = exec(&h, &a, "sb_party.sms.events", json!({})).await;
    assert_eq!(events.as_array().map(Vec::len), Some(10));
    let preview = exec(
        &h,
        &a,
        "sb_party.sms.preview",
        json!({"key": "invoice", "body": "{نام} {مبلغ}"}),
    )
    .await;
    assert!(preview["text"].as_str().unwrap_or("").starts_with("Buyer "));

    let lists = exec(&h, &a, "sb_party.sms.catalog", json!({})).await;
    assert_eq!(lists["senders"], json!(["+983000000"]));
    assert_eq!(
        lists["patterns"].as_array().map(Vec::len),
        Some(1),
        "{lists}"
    );
    assert_eq!(lists["patterns"][0]["vars"], json!(["who"]));
    assert_eq!(lists["error"], "rejected");
    assert!(!lists.to_string().contains("test-key"));

    // one event's own pattern, with its names, can be tried before customers get it
    exec(
        &h,
        &a,
        "sb_party.sms.config_save",
        json!({"phonebook": "77"}),
    )
    .await;
    exec(
        &h,
        &a,
        "sb_party.sms.event_save",
        json!({"key": "approved", "on": true, "body": "", "pattern": "ok1",
               "slots": {"who": "name"}}),
    )
    .await;
    let tried = exec(
        &h,
        &a,
        "sb_party.sms.test",
        json!({"phone": "09350000002", "key": "approved"}),
    )
    .await;
    assert_eq!(tried["status"], "sent");
    let last: Value =
        serde_json::from_str(panel.lock().expect("lock").last().expect("sent")).expect("json");
    assert_eq!(last["code"], "ok1");
    assert_eq!(last["params"].as_object().map(|m| m.len()), Some(1));
    assert!(
        last["params"]["who"]
            .as_str()
            .is_some_and(|n| !n.is_empty())
    );
    // the owner's own number is not filed in the phonebook
    assert!(last.get("phonebook").is_none());
    sarbast_party::smsgw_live::set_test_base(None);
}
