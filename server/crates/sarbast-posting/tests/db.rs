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
async fn closed_day_locks_posting_and_reverse_until_reopened() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let lines = || {
        vec![
            L::dr(A::key("cash"), "IQD", 10),
            L::cr(A::key("sales"), "IQD", 10),
        ]
    };
    let posted = post(&ctx, draft("2026-03-01", lines()))
        .await
        .expect("posts");
    let close = sarbast_posting::st::create(
        &ctx,
        "ledger",
        "day_close",
        &sarbast_posting::st::rec(serde_json::json!({ "date": "2026-03-05" })),
        &[],
    )
    .await
    .expect("close the day");
    assert_eq!(
        sarbast_posting::locked_through(&ctx)
            .await
            .unwrap()
            .as_deref(),
        Some("2026-03-05")
    );
    // on and before the lock: refused; after it: fine
    for d in ["2026-03-05", "2026-03-01"] {
        let err = post(&ctx, draft(d, lines())).await.expect_err("locked");
        assert_eq!(code_of(&err), Code::PeriodClosed.as_str());
    }
    post(&ctx, draft("2026-03-06", lines()))
        .await
        .expect("after the lock");
    // a reversal dated into the closed day is refused too
    let err = sarbast_posting::reverse(&ctx, posted.id, "2026-03-02", None)
        .await
        .expect_err("locked");
    assert_eq!(code_of(&err), Code::PeriodClosed.as_str());
    // the owner reopens the day: the lock disappears
    sarbast_posting::st::update(
        &ctx,
        "ledger",
        "day_close",
        sarbast_posting::st::id_of(&close).unwrap(),
        sarbast_posting::st::version_of(&close),
        &sarbast_posting::st::rec(serde_json::json!({ "reopened": true })),
        &[],
    )
    .await
    .expect("reopen");
    assert_eq!(sarbast_posting::locked_through(&ctx).await.unwrap(), None);
    post(&ctx, draft("2026-03-01", lines()))
        .await
        .expect("unlocked");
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

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn failed_posts_burn_no_document_number() {
    let Some(h) = harness!() else { return };
    let ctx = Arc::new(h.ctx(&h.admin));
    basic_books(&ctx).await;
    let mut tasks = Vec::new();
    for i in 0..20 {
        let c = ctx.clone();
        tasks.push(tokio::spawn(async move {
            // every fourth post is unbalanced and must fail without taking a number
            let cr = if i % 4 == 0 { 999 } else { 1000 };
            post(
                &c,
                draft(
                    "2026-03-01",
                    vec![
                        L::dr(A::key("cash"), "IQD", 1000),
                        L::cr(A::key("sales"), "IQD", cr),
                    ],
                ),
            )
            .await
        }));
    }
    let mut numbers = Vec::new();
    let mut failed = 0;
    for t in tasks {
        match t.await.expect("join") {
            Ok(e) => numbers.push(e.number.expect("number")),
            Err(_) => failed += 1,
        }
    }
    numbers.sort();
    let want: Vec<String> = (1..=15).map(|n| format!("J-{n:06}")).collect();
    assert_eq!(failed, 5);
    assert_eq!(numbers, want);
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

fn doc_rate(rate: &str, source: &str) -> sarbast_posting::DocRate {
    sarbast_posting::DocRate {
        doc_unit: "USD".into(),
        rate: rate.into(),
        source: source.into(),
        date: Some("2026-03-01".into()),
        at: None,
    }
}

#[tokio::test]
async fn document_rate_and_line_rate_are_stored() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let e = post(
        &ctx,
        EntryDraft {
            rate: Some(doc_rate("1500.25", "table")),
            ..draft(
                "2026-03-01",
                vec![
                    L::dr(A::key("cash"), "USD", 1000)
                        .with_base(1_500_250)
                        .rate("1500.25"),
                    L::cr(A::key("sales"), "USD", 1000).with_base(1_500_250),
                ],
            )
        },
    )
    .await
    .expect("post");
    let head = st::get(&ctx, "ledger", "journal_entry", e.id)
        .await
        .expect("header");
    assert_eq!(st::str_of(&head, "rate"), Some("1500.25"));
    assert_eq!(st::str_of(&head, "rate_source"), Some("table"));
    assert_eq!(st::str_of(&head, "rate_date"), Some("2026-03-01"));
    assert!(
        st::uuid_of(&head, "doc_unit").is_some(),
        "doc_unit is the unit id"
    );
    let rated = st::list_all(
        &ctx,
        "ledger",
        "journal_line",
        Some(json!({ "entry": e.id.to_string(), "rate": "1500.25" })),
        &[],
    )
    .await
    .expect("lines");
    assert_eq!(rated.len(), 1, "only the line that carries its own rate");
}

#[tokio::test]
async fn bad_rates_are_refused() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    for (rate, source) in [
        ("0", "manual"),
        ("-3", "manual"),
        ("abc", "manual"),
        ("1.1234567890123", "manual"),
        ("1500", "guess"),
    ] {
        let err = post(
            &ctx,
            EntryDraft {
                rate: Some(doc_rate(rate, source)),
                ..draft(
                    "2026-03-01",
                    vec![
                        L::dr(A::key("cash"), "IQD", 10),
                        L::cr(A::key("sales"), "IQD", 10),
                    ],
                )
            },
        )
        .await
        .expect_err("must fail");
        assert_eq!(code_of(&err), Code::Validation.as_str(), "{rate} {source}");
    }
    let err = post(
        &ctx,
        draft(
            "2026-03-01",
            vec![
                L::dr(A::key("cash"), "IQD", 10).rate("0"),
                L::cr(A::key("sales"), "IQD", 10),
            ],
        ),
    )
    .await
    .expect_err("line rate");
    assert_eq!(code_of(&err), Code::Validation.as_str());
}

#[tokio::test]
async fn legs_in_three_units_keep_both_invariants() {
    use sarbast_posting::Leg;
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    // Three USD legs in one document: the document rate is 1500, one line carries its own 1510.
    // Per unit the legs balance (1000 = 600 + 400) and so do the base values (1 504 000 both sides).
    let lines: Vec<L> = vec![
        Leg::dr(A::key("cash"), "USD", 1000)
            .base(1_504_000)
            .into_line(),
        Leg::cr(A::key("sales"), "USD", 600)
            .base(900_000)
            .into_line(),
        Leg::cr(A::key("ar"), "USD", 400)
            .base(604_000)
            .rate_ref("1510")
            .into_line(),
    ];
    let e = post(
        &ctx,
        EntryDraft {
            rate: Some(doc_rate("1500", "manual")),
            ..draft("2026-03-02", lines)
        },
    )
    .await
    .expect("posts: per unit and base both balance");
    let (mut dr, mut cr, mut bdr, mut bcr) = (0i128, 0i128, 0i128, 0i128);
    for l in &e.lines {
        dr += l.debit_minor;
        cr += l.credit_minor;
        bdr += l.base_debit_minor;
        bcr += l.base_credit_minor;
    }
    assert_eq!(bdr, bcr, "document base balances");
    assert_eq!(bdr, 1_504_000);
    assert_eq!(dr, cr, "the USD legs balance");
    assert_eq!(dr, 1000);
}
