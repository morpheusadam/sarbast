//! Year close must not count the same profit twice.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use serde_json::{Value, json};

fn line(account: uuid::Uuid, debit: i64, credit: i64) -> Value {
    json!({
        "account_id": account.to_string(),
        "debit_minor": debit.to_string(),
        "credit_minor": credit.to_string(),
    })
}

#[tokio::test]
async fn closing_an_earlier_date_after_a_later_close_is_refused() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let ctx = h.ctx(&a);
    let books = basic_books(&ctx).await;
    h.call(
        &a,
        "sb_ledger.journal.post",
        json!({ "date": "2026-03-10", "memo": "sale",
            "lines": [line(books.account("cash"), 900, 0), line(books.account("sales"), 0, 900)] }),
    )
    .await
    .expect("sale");
    let closed = h
        .call(&a, "sb_ledger.close.year", json!({ "date": "2026-12-31" }))
        .await
        .expect("close");

    // an earlier date would close the same March sale again: retained earnings 1800, sales -900
    let e = h
        .call(&a, "sb_ledger.close.year", json!({ "date": "2026-06-30" }))
        .await
        .expect_err("the profit is already closed");
    assert_eq!(e.status.as_u16(), 422, "{e}");
    let entries = st::list_all(&ctx, "ledger", "journal_entry", None, &[])
        .await
        .expect("entries");
    assert_eq!(
        entries
            .iter()
            .filter(|x| st::str_of(x, "purpose") == Some("closing"))
            .count(),
        1,
        "only the first closing entry exists"
    );

    // after the first closing is reversed the year can be closed again
    h.call(
        &a,
        "sb_ledger.journal.reverse",
        json!({ "entry_id": closed["id"], "date": "2026-12-31" }),
    )
    .await
    .expect("reverse");
    h.call(&a, "sb_ledger.close.year", json!({ "date": "2026-06-30" }))
        .await
        .expect("close again after the reversal");
}

#[tokio::test]
async fn two_year_closes_at_once_book_the_profit_once() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let ctx = h.ctx(&a);
    let books = basic_books(&ctx).await;
    h.call(
        &a,
        "sb_ledger.journal.post",
        json!({ "date": "2026-03-10", "memo": "sale",
            "lines": [line(books.account("cash"), 900, 0), line(books.account("sales"), 0, 900)] }),
    )
    .await
    .expect("sale");
    let close = async |date: &str| {
        h.call(&a, "sb_ledger.close.year", json!({ "date": date }))
            .await
    };
    let (one, two) = tokio::join!(close("2026-06-30"), close("2026-12-31"));
    assert!(one.is_ok() || two.is_ok(), "one of them closes the year");
    let retained: i128 = st::list_all(
        &ctx,
        "ledger",
        "journal_line",
        Some(json!({ "account": books.account("retained_earnings").to_string() })),
        &[],
    )
    .await
    .expect("lines")
    .iter()
    .map(|l| st::minor_of(l, "debit_minor") - st::minor_of(l, "credit_minor"))
    .sum();
    assert_eq!(retained.abs(), 900, "the profit moved once");
}

#[tokio::test]
async fn a_month_close_waits_for_a_posting_under_way() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let ctx = h.ctx(&a);
    let books = basic_books(&ctx).await;
    let (posted, done) = (tokio::sync::Notify::new(), AtomicBool::new(false));
    let posting = sotun_engine::unit(&ctx, async {
        h.call(
            &a,
            "sb_ledger.journal.post",
            json!({ "date": "2026-03-10", "memo": "sale",
                "lines": [line(books.account("cash"), 900, 0),
                          line(books.account("sales"), 0, 900)] }),
        )
        .await
        .expect("post");
        posted.notify_one();
        tokio::time::sleep(Duration::from_millis(400)).await;
        done.store(true, Ordering::SeqCst);
        Ok::<_, sotun_types::Error>(())
    });
    let closing = async {
        posted.notified().await;
        h.call(
            &a,
            "sb_ledger.close.period",
            json!({ "month": "2026-03-01", "status": "closed" }),
        )
        .await
        .expect("close");
        assert!(done.load(Ordering::SeqCst), "closed over an open posting");
    };
    let (p, ()) = tokio::join!(posting, closing);
    p.expect("post");
}
