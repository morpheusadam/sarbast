//! A payment save or void is all-or-nothing: if settling the invoice fails, the payment and its
//! journal entry do not survive, and a retry with the same idempotency key does the whole job.

use axum::http::Method;
use sarbast_posting::records::{self, INVOICE};
use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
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

/// Make every change of `paid_minor` on a `trade_invoice` row fail, until dropped.
async fn fail_settling(h: &sarbast_testkit::Harness, ctx: &Ctx, name: &str) {
    let table = sarbast_posting::sql::table(ctx, "trade", "invoice").expect("table");
    for sql in [
        format!(
            "create function public.{name}() returns trigger language plpgsql as $$ begin \
             if new.paid_minor is distinct from old.paid_minor then \
             raise exception 'injected failure'; end if; return new; end $$"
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

async fn heal(h: &sarbast_testkit::Harness, ctx: &Ctx, name: &str) {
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

async fn paid(ctx: &Ctx, inv: uuid::Uuid) -> i128 {
    let r = records::get(ctx, &INVOICE, inv).await.expect("invoice");
    st::minor_of(&r, "paid_minor")
}

#[tokio::test]
async fn a_failed_settlement_rolls_back_the_receipt_and_the_keyed_retry_settles() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let books = basic_books(&ctx).await;
    let cash = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "C1", "name": "Till", "kind": "cash",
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
    let inv = records::create(
        &ctx,
        &INVOICE,
        st::rec(json!({"kind": "sale", "party": cust, "date": "2026-02-01",
                       "unit": books.iqd.to_string(), "state": "posted",
                       "total_minor": "100000"})),
    )
    .await
    .expect("invoice");
    let inv_id = st::id_of(&inv).expect("id");
    let body = json!({"kind": "receipt", "party_id": cust, "account_id": cash,
                      "date": "2026-03-01", "amount_minor": "60000",
                      "invoice_id": inv_id.to_string()});
    let path = format!("/api/v1/t/{}/cap/sb_money.payment.save", a.slug);
    let key = [("Idempotency-Key", "rv-key-1".to_string())];

    fail_settling(&h, &ctx, "rv_fail_settle").await;
    h.send(a, Method::POST, &path, Some(body.clone()), &key)
        .await
        .expect_err("settling fails");
    assert_eq!(count(&ctx, "money", "payment").await, 0, "no payment row");
    assert_eq!(
        count(&ctx, "ledger", "journal_line").await,
        0,
        "no journal line"
    );
    assert_eq!(paid(&ctx, inv_id).await, 0);

    // the retry with the SAME key must do the work, not answer "done" for a payment that is gone
    heal(&h, &ctx, "rv_fail_settle").await;
    h.send(a, Method::POST, &path, Some(body.clone()), &key)
        .await
        .expect("retry");
    assert_eq!(count(&ctx, "money", "payment").await, 1);
    assert_eq!(paid(&ctx, inv_id).await, 60_000, "the invoice is settled");

    // a second retry is a true replay: still one payment, still 60 000
    h.send(a, Method::POST, &path, Some(body), &key)
        .await
        .expect("replay");
    assert_eq!(count(&ctx, "money", "payment").await, 1);
    assert_eq!(paid(&ctx, inv_id).await, 60_000);

    // a failed void leaves the payment live and settled; the retry completes it
    let pay = st::list_all(&ctx, "money", "payment", None, &[])
        .await
        .expect("payments");
    let pay_id = st::id_of(&pay[0]).expect("id");
    let lines = count(&ctx, "ledger", "journal_line").await;
    fail_settling(&h, &ctx, "rv_fail_unsettle").await;
    h.exec(
        a,
        "sb_money.payment.void",
        json!({"reason": "wrong entry", "id": pay_id.to_string(), "date": "2026-03-02"}),
    )
    .await
    .expect_err("void fails");
    assert_eq!(
        count(&ctx, "ledger", "journal_line").await,
        lines,
        "no reversal survived"
    );
    assert_eq!(paid(&ctx, inv_id).await, 60_000);
    heal(&h, &ctx, "rv_fail_unsettle").await;
    h.exec(
        a,
        "sb_money.payment.void",
        json!({"reason": "wrong entry", "id": pay_id.to_string(), "date": "2026-03-02"}),
    )
    .await
    .expect("retry void");
    assert_eq!(paid(&ctx, inv_id).await, 0, "the invoice is open again");
    assert_eq!(
        count(&ctx, "ledger", "journal_line").await,
        lines * 2,
        "one mirror entry"
    );
}
