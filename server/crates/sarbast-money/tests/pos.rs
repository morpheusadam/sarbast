//! Card terminals (G2): the fake adapter's scenarios, the attempt state machine, receipts posted
//! only on approval, the append-only log and the daily settlement (needs the test database).
use sarbast_money::pos::{
    FakeTerminal, Outcome, PosRequest, PosTerminal, fake_card, fake_rrn, scenario_for,
};
use sarbast_posting::records::{self, INVOICE};
use sarbast_posting::st;
use sarbast_testkit::Harness;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use uuid::Uuid;

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
    st::id_of(&r).expect("id").to_string()
}

struct Pos {
    term: String,
    cust: String,
    unit: String,
}

async fn setup(h: &Harness, adapter: &str) -> Pos {
    let ctx = h.ctx(&h.admin);
    let books = basic_books(&ctx).await;
    let acc = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "B1", "name": "Bank till", "kind": "cash",
               "unit": books.iqd.to_string(), "account": books.account("cash").to_string()}),
    )
    .await;
    let cust = make(
        &ctx,
        "party",
        "party",
        json!({"code": "C001", "name": "Party C001", "kind": "customer"}),
    )
    .await;
    let t = h
        .exec(
            &h.admin,
            "sb_money.pos.terminal_save",
            json!({"code": "T1", "label": "Counter 1", "adapter": adapter, "link": "lan",
                   "host": "10.0.0.5", "port": 8080, "terminal_id": "TID0001", "cash_account_id": acc}),
        )
        .await
        .expect("terminal");
    Pos {
        term: t["id"].as_str().unwrap().to_string(),
        cust,
        unit: books.iqd.to_string(),
    }
}

async fn charge(h: &Harness, p: &Pos, amount: &str, extra: Value) -> Value {
    let mut v = json!({"terminal_id": p.term, "party_id": p.cust, "amount_minor": amount, "date": "2026-03-05"});
    for (k, x) in extra.as_object().expect("object") {
        v[k] = x.clone();
    }
    h.exec(&h.admin, "sb_money.pos.charge", v)
        .await
        .expect("charge")
}

async fn payments(h: &Harness) -> usize {
    let list = h
        .exec(&h.admin, "sb_money.payment.list", json!({}))
        .await
        .expect("list");
    list["rows"]
        .as_array()
        .or_else(|| list.as_array())
        .expect("rows")
        .len()
}

async fn events(h: &Harness, id: &str) -> Vec<String> {
    let log = h
        .exec(&h.admin, "sb_money.pos.log", json!({"attempt_id": id}))
        .await
        .expect("log");
    log.as_array()
        .unwrap()
        .iter()
        .map(|r| r["event"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn fake_terminal_plays_scenarios_by_amount() {
    assert_eq!(scenario_for(5000), "approve");
    assert_eq!(scenario_for(900), "hold");
    assert_eq!(scenario_for(12_901), "decline");
    assert_eq!(scenario_for(902), "timeout");
    assert_eq!(scenario_for(1903), "cancel");
    let id = Uuid::now_v7();
    let mk = |s: &str| PosRequest {
        attempt: id,
        amount_minor: 1,
        terminal_id: "TID".into(),
        trace_no: "000001".into(),
        scenario: s.into(),
    };
    let t = FakeTerminal;
    assert_eq!(t.begin(&mk("approve")), Ok(Outcome::Waiting));
    assert_eq!(t.poll(&mk("hold")), Ok(Outcome::Waiting));
    assert_eq!(t.poll(&mk("timeout")), Ok(Outcome::TimedOut));
    assert_eq!(t.poll(&mk("cancel")), Ok(Outcome::Cancelled));
    assert!(matches!(
        t.poll(&mk("decline")),
        Ok(Outcome::Declined { .. })
    ));
    let Ok(Outcome::Approved {
        rrn,
        trace_no,
        masked_card,
        terminal_id,
    }) = t.poll(&mk("approve"))
    else {
        panic!("approved")
    };
    assert_eq!((rrn.len(), rrn.clone()), (12, fake_rrn(id)));
    assert_eq!((trace_no.as_str(), terminal_id.as_str()), ("000001", "TID"));
    assert!(masked_card.starts_with("**** **** **** ") && masked_card == fake_card(id));
}

#[tokio::test]
async fn approved_charge_posts_one_receipt_and_logs_every_step() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    let a = charge(&h, &p, "250000", json!({})).await;
    assert_eq!(a["state"], "pending");
    assert_eq!(payments(&h).await, 0, "nothing is posted while waiting");
    let id = a["id"].as_str().unwrap();
    let done = h
        .exec(&h.admin, "sb_money.pos.poll", json!({"id": id}))
        .await
        .expect("poll");
    assert_eq!(done["state"], "approved");
    assert_eq!(done["trace_no"], "000001");
    assert_eq!(done["rrn"].as_str().unwrap().len(), 12);
    assert_eq!(done["terminal_code"], "TID0001");
    assert!(
        done["masked_card"]
            .as_str()
            .unwrap()
            .ends_with(|c: char| c.is_ascii_digit())
    );
    assert!(done["payment_id"].as_str().is_some());
    assert_eq!(payments(&h).await, 1);
    // closing twice posts nothing more
    let again = h
        .exec(&h.admin, "sb_money.pos.poll", json!({"id": id}))
        .await
        .expect("poll");
    assert_eq!(again["payment_id"], done["payment_id"]);
    let late = h
        .exec(&h.admin, "sb_money.pos.cancel", json!({"id": id}))
        .await
        .expect("cancel");
    assert_eq!(late["state"], "approved");
    assert_eq!(payments(&h).await, 1);
    assert_eq!(
        events(&h, id).await,
        ["requested", "approved", "receipt_posted"]
    );
}

#[tokio::test]
async fn declined_timeout_and_cancel_post_nothing() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    for (amount, state) in [
        ("5901", "declined"),
        ("5902", "timeout"),
        ("5903", "cancelled"),
    ] {
        let a = charge(&h, &p, amount, json!({})).await;
        let done = h
            .exec(&h.admin, "sb_money.pos.poll", json!({"id": a["id"]}))
            .await
            .expect("poll");
        assert_eq!(done["state"], state, "amount {amount}");
        assert!(done["payment_id"].is_null());
    }
    assert_eq!(payments(&h).await, 0);
}

#[tokio::test]
async fn hold_waits_until_the_operator_cancels() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    let a = charge(&h, &p, "7900", json!({})).await;
    let id = a["id"].as_str().unwrap();
    for _ in 0..2 {
        let s = h
            .exec(&h.admin, "sb_money.pos.poll", json!({"id": id}))
            .await
            .expect("poll");
        assert_eq!(s["state"], "pending");
    }
    let c = h
        .exec(&h.admin, "sb_money.pos.cancel", json!({"id": id}))
        .await
        .expect("cancel");
    assert_eq!(c["state"], "cancelled");
    assert_eq!(
        events(&h, id).await,
        ["requested", "polled", "polled", "cancelled"]
    );
    assert_eq!(payments(&h).await, 0);
}

#[tokio::test]
async fn explicit_scenario_is_honoured_by_the_fake_only() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    let a = charge(&h, &p, "1000", json!({"scenario": "decline"})).await;
    let d = h
        .exec(&h.admin, "sb_money.pos.poll", json!({"id": a["id"]}))
        .await
        .expect("poll");
    assert_eq!(d["state"], "declined");
}

#[tokio::test]
async fn real_adapter_slots_refuse_cleanly() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "sadad").await;
    let e = h
        .exec(&h.admin, "sb_money.pos.charge",
              json!({"terminal_id": p.term, "party_id": p.cust, "amount_minor": "1000", "date": "2026-03-05"}))
        .await;
    assert!(e.is_err(), "sadad has no adapter yet");
    assert_eq!(payments(&h).await, 0);
}

#[tokio::test]
async fn charge_checks_amount_and_terminal() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    for amount in ["0", "-5"] {
        let e = h
            .exec(
                &h.admin,
                "sb_money.pos.charge",
                json!({"terminal_id": p.term, "party_id": p.cust, "amount_minor": amount}),
            )
            .await;
        assert!(e.is_err(), "amount {amount}");
    }
    let e = h.exec(&h.admin, "sb_money.pos.terminal_save",
        json!({"code": "T9", "label": "x", "adapter": "nope", "terminal_id": "T", "cash_account_id": null})).await;
    assert!(e.is_err());
}

#[tokio::test]
async fn settlement_totals_approved_only_and_shows_the_bank_difference() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    for amount in ["10000", "25000", "5901", "5902"] {
        let a = charge(&h, &p, amount, json!({})).await;
        h.exec(&h.admin, "sb_money.pos.poll", json!({"id": a["id"]}))
            .await
            .expect("poll");
    }
    let hold = charge(&h, &p, "3900", json!({})).await;
    assert_eq!(hold["state"], "pending");
    let r = h
        .exec(
            &h.admin,
            "sb_money.pos.settlement",
            json!({"date": "2026-03-05", "bank_total_minor": "30000"}),
        )
        .await
        .expect("settlement");
    assert_eq!(r["approved_total_minor"], "35000");
    assert_eq!(r["difference_minor"], "-5000");
    let t = &r["terminals"][0];
    assert_eq!(t["approved_count"], 2);
    assert_eq!(
        (
            t["declined"].as_i64(),
            t["timeout"].as_i64(),
            t["pending"].as_i64()
        ),
        (Some(1), Some(1), Some(1))
    );
    assert_eq!(t["lines"].as_array().unwrap().len(), 2);
    let other = h
        .exec(
            &h.admin,
            "sb_money.pos.settlement",
            json!({"date": "2026-03-06"}),
        )
        .await
        .expect("empty day");
    assert_eq!(other["approved_total_minor"], "0");
    assert!(other["bank_total_minor"].is_null());
}
#[tokio::test]
async fn card_terminal_rows_cannot_be_written_over_http() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    let manager = h.as_role("money.manager").await;
    let id = Uuid::new_v4().to_string();
    for who in [&manager, &h.admin] {
        for model in ["pos_attempt", "pos_attempt_log", "pos_terminal"] {
            let e = h
                .create(who, "money", model, json!({}))
                .await
                .expect_err("create must be refused");
            assert_eq!(e.status.as_u16(), 403, "{model}: {e}");
            let e = h
                .patch(who, "money", model, &id, 1, json!({"detail": "x"}))
                .await
                .expect_err("update must be refused");
            assert_eq!(e.status.as_u16(), 403, "{model}: {e}");
            let e = h
                .delete(who, "money", model, &id, 1)
                .await
                .expect_err("delete must be refused");
            assert_eq!(e.status.as_u16(), 403, "{model}: {e}");
        }
    }
    // the terminal itself is still saved through its capability
    assert!(!p.term.is_empty());
}

#[tokio::test]
async fn concurrent_polls_post_one_receipt() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    let a = charge(&h, &p, "250000", json!({})).await;
    let id = a["id"].as_str().unwrap().to_string();
    let poll = || h.exec(&h.admin, "sb_money.pos.poll", json!({"id": id}));
    let (r1, r2, r3, r4) = tokio::join!(poll(), poll(), poll(), poll());
    for r in [r1, r2, r3, r4] {
        assert_eq!(r.expect("poll")["state"], "approved");
    }
    assert_eq!(payments(&h).await, 1, "one approval posts one receipt");
    let done = h
        .exec(&h.admin, "sb_money.pos.poll", json!({"id": id}))
        .await
        .expect("poll");
    assert!(done["payment_id"].as_str().is_some());
    assert_eq!(
        events(&h, &id).await,
        ["requested", "approved", "receipt_posted"]
    );
}

#[tokio::test]
async fn trace_numbers_never_repeat_even_when_charges_overlap() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    let c = || charge(&h, &p, "250000", json!({}));
    let (a, b, c3, d) = tokio::join!(c(), c(), c(), c());
    let mut seen: Vec<String> = Vec::new();
    for v in [a, b, c3, d] {
        let id = v["id"].as_str().unwrap();
        let done = h
            .exec(&h.admin, "sb_money.pos.poll", json!({"id": id}))
            .await
            .expect("poll");
        seen.push(done["trace_no"].as_str().unwrap().to_string());
    }
    seen.sort();
    assert_eq!(seen, ["000001", "000002", "000003", "000004"]);
}

#[tokio::test]
async fn charge_refuses_an_invoice_of_another_party() {
    let Some(h) = harness!() else { return };
    let p = setup(&h, "fake").await;
    let other = make(
        &h.ctx(&h.admin),
        "party",
        "party",
        json!({"code": "C002", "name": "Party C002", "kind": "customer"}),
    )
    .await;
    let inv = records::create(
        &h.ctx(&h.admin),
        &INVOICE,
        st::rec(json!({
            "kind": "sale", "number": "S-9", "party": other, "date": "2026-01-01",
            "unit": p.unit, "total_minor": "500000", "paid_minor": "0", "state": "posted"
        })),
    )
    .await
    .expect("sale");
    let inv = st::id_of(&inv).unwrap().to_string();
    let e = h
        .exec(
            &h.admin,
            "sb_money.pos.charge",
            json!({"terminal_id": p.term, "party_id": p.cust, "amount_minor": "250000",
                   "date": "2026-03-05", "invoice_id": inv}),
        )
        .await
        .expect_err("another party's invoice is refused");
    assert!(
        e.errors.iter().any(|f| f.code == "money.invoice_party"),
        "{e:?}"
    );
    // nothing was started
    let attempts = st::list_all(&h.ctx(&h.admin), "money", "pos_attempt", None, &[])
        .await
        .unwrap();
    assert!(attempts.is_empty());
}
