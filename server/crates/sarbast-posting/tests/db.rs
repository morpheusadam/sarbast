//! Database tests of the posting kernel: post, reverse, numbering, module switch.

use std::collections::HashSet;
use std::sync::Arc;

use sarbast_posting::{
    AccountRef as A, Code, EntryDraft, LineDraft as L, modules, numbering, post, reverse, st,
};
use sarbast_testkit::{fixtures::basic_books, harness};
use serde_json::json;

fn draft(date: &str, lines: Vec<L>) -> EntryDraft {
    EntryDraft {
        date: date.to_string(),
        memo: "test".into(),
        lines,
        ..EntryDraft::default()
    }
}

fn code_of(e: &sotun_types::Error) -> &str {
    e.code.as_str()
}

#[tokio::test]
async fn balanced_entry_posts() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let e = post(
        &ctx,
        draft(
            "2026-03-01",
            vec![
                L::dr(A::key("cash"), "IQD", 1000),
                L::cr(A::key("sales"), "IQD", 1000),
            ],
        ),
    )
    .await
    .expect("post");
    assert_eq!(e.state, "posted");
    assert!(e.created);
    assert_eq!(e.lines.len(), 2);
}

#[tokio::test]
async fn unbalanced_in_one_unit_is_refused() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let err = post(
        &ctx,
        draft(
            "2026-03-01",
            vec![
                L::dr(A::key("cash"), "IQD", 1000),
                L::cr(A::key("sales"), "IQD", 900),
            ],
        ),
    )
    .await
    .expect_err("must fail");
    assert_eq!(code_of(&err), Code::EntryUnbalanced.as_str());
}

#[tokio::test]
async fn base_imbalance_is_refused() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    // balanced in USD, but the base amounts differ
    let err = post(
        &ctx,
        draft(
            "2026-03-01",
            vec![
                L::dr(A::key("cash"), "USD", 1000).with_base(1_500_000),
                L::cr(A::key("sales"), "USD", 1000).with_base(1_400_000),
            ],
        ),
    )
    .await
    .expect_err("must fail");
    assert_eq!(code_of(&err), Code::EntryUnbalanced.as_str());
}

#[tokio::test]
async fn foreign_currency_entry_posts_when_base_balances() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    post(
        &ctx,
        draft(
            "2026-03-01",
            vec![
                L::dr(A::key("cash"), "USD", 1000).with_base(1_500_000),
                L::cr(A::key("sales"), "USD", 1000).with_base(1_500_000),
            ],
        ),
    )
    .await
    .expect("post");
}

#[tokio::test]
async fn same_idempotency_returns_the_same_entry() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let mk = || EntryDraft {
        source_kind: "invoice".into(),
        source_id: "inv-1".into(),
        purpose: "sale".into(),
        ..draft(
            "2026-03-01",
            vec![
                L::dr(A::key("ar"), "IQD", 500),
                L::cr(A::key("sales"), "IQD", 500),
            ],
        )
    };
    let first = post(&ctx, mk()).await.expect("first");
    let second = post(&ctx, mk()).await.expect("second");
    assert!(first.created);
    assert!(!second.created);
    assert_eq!(first.id, second.id);
    let lines = st::list_all(
        &ctx,
        "ledger",
        "journal_line",
        Some(json!({ "entry": first.id.to_string() })),
        &[],
    )
    .await
    .expect("lines");
    assert_eq!(lines.len(), 2, "no duplicate lines");
}

#[tokio::test]
async fn closed_period_is_refused() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let err = post(
        &ctx,
        draft(
            "2025-06-01",
            vec![
                L::dr(A::key("cash"), "IQD", 10),
                L::cr(A::key("sales"), "IQD", 10),
            ],
        ),
    )
    .await
    .expect_err("must fail");
    assert_eq!(code_of(&err), Code::PeriodClosed.as_str());
}

#[tokio::test]
async fn group_account_is_not_postable() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let books = basic_books(&ctx).await;
    let err = post(
        &ctx,
        draft(
            "2026-03-01",
            vec![
                L::dr(A::Id(books.group_account), "IQD", 10),
                L::cr(A::key("sales"), "IQD", 10),
            ],
        ),
    )
    .await
    .expect_err("must fail");
    assert_eq!(code_of(&err), Code::AccountNotPostable.as_str());
}

#[tokio::test]
async fn reverse_mirrors_and_marks_original() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let orig = post(
        &ctx,
        draft(
            "2026-03-01",
            vec![
                L::dr(A::key("cash"), "IQD", 700),
                L::cr(A::key("sales"), "IQD", 700),
            ],
        ),
    )
    .await
    .expect("post");
    let mirror = reverse(&ctx, orig.id, "2026-03-02", Some("undo"))
        .await
        .expect("reverse");
    assert_ne!(mirror.id, orig.id);
    assert_eq!(mirror.state, "posted");
    assert_eq!(mirror.lines.len(), orig.lines.len());
    for ml in &mirror.lines {
        let ol = orig
            .lines
            .iter()
            .find(|l| l.account_id == ml.account_id)
            .expect("same account");
        assert_eq!(ml.debit_minor, ol.credit_minor);
        assert_eq!(ml.credit_minor, ol.debit_minor);
        assert_eq!(ml.base_debit_minor, ol.base_credit_minor);
        assert_eq!(ml.base_credit_minor, ol.base_debit_minor);
    }
    let stored = st::get(&ctx, "ledger", "journal_entry", orig.id)
        .await
        .expect("original");
    assert_eq!(st::str_of(&stored, "state"), Some("reversed"));

    let err = reverse(&ctx, orig.id, "2026-03-03", None)
        .await
        .expect_err("second reversal");
    assert_eq!(code_of(&err), Code::BadTransition.as_str());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn twenty_concurrent_numbers_are_distinct_and_consecutive() {
    let Some(h) = harness!() else { return };
    let ctx = Arc::new(h.ctx(&h.admin));
    basic_books(&ctx).await;
    let mut tasks = Vec::new();
    for _ in 0..20 {
        let c = ctx.clone();
        tasks.push(tokio::spawn(async move {
            numbering::next(&c, "journal").await.expect("next")
        }));
    }
    let mut values = Vec::new();
    let mut texts = HashSet::new();
    for t in tasks {
        let n = t.await.expect("join");
        values.push(n.value);
        texts.insert(n.text);
    }
    values.sort_unstable();
    assert_eq!(values, (1..=20).collect::<Vec<i64>>());
    assert_eq!(texts.len(), 20);
    assert!(texts.contains("J-000001"));
}

#[tokio::test]
async fn unknown_series_is_not_found() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let err = numbering::next(&ctx, "nope").await.expect_err("must fail");
    assert_eq!(code_of(&err), Code::NotFound.as_str());
}

#[tokio::test]
async fn module_switch() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let err = modules::require(&ctx, "gold").await.expect_err("off");
    assert_eq!(code_of(&err), Code::ModuleDisabled.as_str());

    let flag = st::create(
        &ctx,
        "setup",
        "module_flag",
        &st::rec(json!({"key": "gold", "enabled": false})),
        &[],
    )
    .await
    .expect("flag");
    let err = modules::require(&ctx, "gold").await.expect_err("still off");
    assert_eq!(code_of(&err), Code::ModuleDisabled.as_str());

    st::update(
        &ctx,
        "setup",
        "module_flag",
        st::id_of(&flag).expect("id"),
        st::version_of(&flag),
        &st::rec(json!({"enabled": true})),
        &[],
    )
    .await
    .expect("enable");
    modules::require(&ctx, "gold").await.expect("on");
}
