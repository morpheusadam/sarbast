//! Adversarial tests of the posting kernel: sides and signs, per-unit balance for commodities, the
//! base-amount rules, drafts left by a crashed attempt, replays, concurrency, reversal of a
//! reversal, tenant isolation (HTTP, store and raw SQL) and the stock move state.

use std::sync::Arc;

use sarbast_posting::{
    AccountRef as A, Code, EntryDraft, LineDraft as L, PostedEntry, post, reverse, sql, st,
};
use sarbast_testkit::{fixtures::basic_books, harness};
use serde_json::json;
use sqlx::Row;
use uuid::Uuid;

fn draft(date: &str, lines: Vec<L>) -> EntryDraft {
    EntryDraft {
        date: date.to_string(),
        memo: "review".into(),
        lines,
        ..EntryDraft::default()
    }
}

fn keyed(key: &str, lines: Vec<L>) -> EntryDraft {
    EntryDraft {
        source_kind: "invoice".into(),
        source_id: key.into(),
        purpose: "sale".into(),
        ..draft("2026-03-01", lines)
    }
}

fn code(e: &sotun_types::Error) -> &str {
    e.code.as_str()
}

fn pair(unit: &str, amount: i128) -> Vec<L> {
    vec![
        L::dr(A::key("cash"), unit, amount),
        L::cr(A::key("sales"), unit, amount),
    ]
}

#[tokio::test]
async fn negative_and_two_sided_lines_are_refused() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    // a negative debit paired with a positive one that nets to zero must not post
    let mut neg = pair("IQD", 1000);
    neg.push(L::dr(A::key("ar"), "IQD", 0));
    neg[0].debit_minor = 2000;
    neg[0].base_debit_minor = 2000;
    neg[2].debit_minor = -1000;
    neg[2].base_debit_minor = -1000;
    let err = post(&ctx, draft("2026-03-01", neg))
        .await
        .expect_err("negative");
    assert_eq!(code(&err), Code::Validation.as_str());

    // a line that is both debit and credit
    let mut both = pair("IQD", 1000);
    both[0].credit_minor = 1000;
    both[0].base_credit_minor = 1000;
    let err = post(&ctx, draft("2026-03-01", both))
        .await
        .expect_err("both sides");
    assert_eq!(code(&err), Code::Validation.as_str());

    // a zero line
    let mut zero = pair("IQD", 1000);
    zero.push(L::dr(A::key("ar"), "IQD", 0));
    let err = post(&ctx, draft("2026-03-01", zero))
        .await
        .expect_err("zero line");
    assert_eq!(code(&err), Code::Validation.as_str());
}

#[tokio::test]
async fn base_amount_on_the_wrong_side_is_refused() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    // each unit balances and the base totals balance, but the base sits on the opposite side of
    // its line: a debit of USD with a base credit
    let mut dr = L::dr(A::key("cash"), "USD", 1000);
    dr.base_debit_minor = 0;
    dr.base_credit_minor = 1_500_000;
    let mut cr = L::cr(A::key("sales"), "USD", 1000);
    cr.base_credit_minor = 0;
    cr.base_debit_minor = 1_500_000;
    let err = post(&ctx, draft("2026-03-01", vec![dr, cr]))
        .await
        .expect_err("wrong side");
    assert_eq!(code(&err), Code::Validation.as_str());
}

#[tokio::test]
async fn base_unit_line_must_carry_its_own_amount_as_base() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    // IQD is the company base unit: a base of 2000 for 1000 IQD would invent value
    let lines = vec![
        L::dr(A::key("cash"), "IQD", 1000).with_base(2000),
        L::cr(A::key("sales"), "IQD", 1000).with_base(2000),
    ];
    let err = post(&ctx, draft("2026-03-01", lines))
        .await
        .expect_err("base != amount in the base unit");
    assert_eq!(code(&err), Code::Validation.as_str());
}

#[tokio::test]
async fn gold_weight_balances_per_unit_and_never_nets_against_money() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    st::create(
        &ctx,
        "ledger",
        "unit",
        &st::rec(json!({"code": "GLD", "name": "Gold gram", "kind": "commodity", "scale": 3})),
        &[],
    )
    .await
    .expect("gold unit");

    // 5.000 g in, paid in IQD: each unit balances alone
    let lines = vec![
        L::dr(A::key("cash"), "GLD", 5000).with_base(700_000),
        L::cr(A::key("sales"), "GLD", 5000).with_base(700_000),
        L::dr(A::key("ar"), "IQD", 300_000),
        L::cr(A::key("cash"), "IQD", 300_000),
    ];
    post(&ctx, draft("2026-03-01", lines))
        .await
        .expect("gold entry");

    // weights off by 1 g while the base value balances
    let lines = vec![
        L::dr(A::key("cash"), "GLD", 5000).with_base(700_000),
        L::cr(A::key("sales"), "GLD", 4000).with_base(700_000),
    ];
    let err = post(&ctx, draft("2026-03-01", lines))
        .await
        .expect_err("gold off");
    assert_eq!(code(&err), Code::EntryUnbalanced.as_str());
    let params = sarbast_posting::errors::params_of(&err);
    assert!(
        params.iter().any(|(k, v)| k == "unit" && v == "GLD"),
        "{params:?}"
    );

    // money cannot cover a weight: IQD 1000 against GLD 1000 with equal base
    let lines = vec![
        L::dr(A::key("cash"), "IQD", 1000),
        L::cr(A::key("sales"), "GLD", 1000).with_base(1000),
    ];
    let err = post(&ctx, draft("2026-03-01", lines))
        .await
        .expect_err("cross unit");
    assert_eq!(code(&err), Code::EntryUnbalanced.as_str());
}

async fn books_and_draft_header(
    ctx: &sotun_kernel::Ctx,
    key: &str,
) -> (sarbast_testkit::fixtures::Books, Uuid) {
    let books = basic_books(ctx).await;
    (books, draft_header(ctx, key).await)
}

async fn draft_header(ctx: &sotun_kernel::Ctx, key: &str) -> Uuid {
    let header = st::create(
        ctx,
        "ledger",
        "journal_entry",
        &st::rec(json!({
            "date": "2026-03-01",
            "source_kind": "invoice",
            "source_id": key,
            "purpose": "sale",
            "idem_key": format!("invoice|{key}|sale"),
        })),
        &[],
    )
    .await
    .expect("draft header");
    st::id_of(&header).expect("id")
}

async fn stored_line(
    ctx: &sotun_kernel::Ctx,
    entry: Uuid,
    seq: i64,
    account: Uuid,
    unit: Uuid,
    debit: i128,
    credit: i128,
) {
    st::create(
        ctx,
        "ledger",
        "journal_line",
        &st::rec(json!({
            "entry": entry.to_string(),
            "seq": seq,
            "account": account.to_string(),
            "unit": unit.to_string(),
            "debit_minor": debit.to_string(),
            "credit_minor": credit.to_string(),
            "base_debit_minor": debit.to_string(),
            "base_credit_minor": credit.to_string(),
        })),
        &[],
    )
    .await
    .expect("stored line");
}

#[tokio::test]
async fn a_crashed_draft_is_completed_only_when_it_matches() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let (books, entry) = books_and_draft_header(&ctx, "crash-ok").await;
    // the earlier attempt died after writing line 1, exactly as intended
    stored_line(&ctx, entry, 1, books.account("cash"), books.iqd, 1000, 0).await;
    let done = post(&ctx, keyed("crash-ok", pair("IQD", 1000)))
        .await
        .expect("completes");
    assert_eq!(done.id, entry);
    assert_eq!(done.state, "posted");
    assert_eq!(done.lines.len(), 2);
}

#[tokio::test]
async fn a_mismatching_draft_is_never_flipped_to_posted() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let (books, entry) = books_and_draft_header(&ctx, "crash-bad").await;
    // the stored line 1 says 999, the new attempt says 1000: balanced entries, different content
    stored_line(&ctx, entry, 1, books.account("cash"), books.iqd, 999, 0).await;
    let err = post(&ctx, keyed("crash-bad", pair("IQD", 1000)))
        .await
        .expect_err("mismatch");
    assert_eq!(code(&err), Code::Validation.as_str());
    let e = st::get(&ctx, "ledger", "journal_entry", entry)
        .await
        .expect("entry");
    assert_eq!(st::str_of(&e, "state"), Some("draft"), "must stay a draft");

    // a stray extra line under the same entry is refused too
    let entry = draft_header(&ctx, "crash-extra").await;
    stored_line(&ctx, entry, 3, books.account("ar"), books.iqd, 5, 0).await;
    let err = post(&ctx, keyed("crash-extra", pair("IQD", 1000)))
        .await
        .expect_err("extra line");
    assert_eq!(code(&err), Code::Validation.as_str());
    let e = st::get(&ctx, "ledger", "journal_entry", entry)
        .await
        .expect("entry");
    assert_eq!(st::str_of(&e, "state"), Some("draft"));
}

#[tokio::test]
async fn replay_with_different_content_is_refused() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let first = post(&ctx, keyed("replay", pair("IQD", 500)))
        .await
        .expect("first");
    let err = post(&ctx, keyed("replay", pair("IQD", 600)))
        .await
        .expect_err("different amount under the same key");
    assert_eq!(code(&err), Code::Validation.as_str());
    let mut moved = keyed("replay", pair("IQD", 500));
    moved.date = "2026-03-02".into();
    let err = post(&ctx, moved)
        .await
        .expect_err("different date under the same key");
    assert_eq!(code(&err), Code::Validation.as_str());
    let again = post(&ctx, keyed("replay", pair("IQD", 500)))
        .await
        .expect("same");
    assert_eq!(again.id, first.id);
    assert!(!again.created);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_posts_with_one_key_make_one_entry() {
    let Some(h) = harness!() else { return };
    let ctx = Arc::new(h.ctx(&h.admin));
    basic_books(&ctx).await;
    let mut tasks = Vec::new();
    for _ in 0..8 {
        let ctx = ctx.clone();
        tasks.push(tokio::spawn(async move {
            post(&ctx, keyed("race", pair("IQD", 250))).await
        }));
    }
    let mut results: Vec<PostedEntry> = Vec::new();
    for t in tasks {
        results.push(t.await.expect("join").expect("post"));
    }
    let id = results[0].id;
    assert!(results.iter().all(|r| r.id == id), "one entry id");
    assert_eq!(
        results.iter().filter(|r| r.created).count(),
        1,
        "one creator"
    );
    assert!(results.iter().all(|r| r.lines.len() == 2));
    let rows = st::list_all(
        &ctx,
        "ledger",
        "journal_entry",
        Some(json!({"idem_key": "invoice|race|sale"})),
        &[],
    )
    .await
    .expect("entries");
    assert_eq!(rows.len(), 1);
    let lines = st::list_all(
        &ctx,
        "ledger",
        "journal_line",
        Some(json!({"entry": id.to_string()})),
        &[],
    )
    .await
    .expect("lines");
    assert_eq!(lines.len(), 2);
}

/// Sum of (debit - credit) of one account over the counted states, straight from SQL.
async fn net_of(ctx: &sotun_kernel::Ctx, account: Uuid) -> i128 {
    let mut tx = sql::read_tx(ctx).await.expect("tx");
    let l = sql::table(ctx, "ledger", "journal_line").expect("table");
    let e = sql::table(ctx, "ledger", "journal_entry").expect("table");
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as n \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = $1 and e.state in {}",
        sql::COUNTED_STATES
    )))
    .bind(account)
    .fetch_one(tx.conn())
    .await
    .expect("sum");
    let n: String = row.get("n");
    tx.commit().await.expect("commit");
    n.parse().expect("number")
}

#[tokio::test]
async fn reversing_a_reversal_restores_the_original_effect() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let books = basic_books(&ctx).await;
    let cash = books.account("cash");
    let orig = post(&ctx, draft("2026-03-01", pair("IQD", 700)))
        .await
        .expect("post");
    assert_eq!(net_of(&ctx, cash).await, 700);
    let mirror = reverse(&ctx, orig.id, "2026-03-02", None)
        .await
        .expect("reverse");
    assert_eq!(net_of(&ctx, cash).await, 0, "original + mirror net to zero");
    // the mirror is itself a posted entry: reversing it brings the effect back
    let again = reverse(&ctx, mirror.id, "2026-03-03", None)
        .await
        .expect("re-reverse");
    assert_eq!(again.state, "posted");
    assert_eq!(net_of(&ctx, cash).await, 700);
    // the mirror is now reversed: reversing it a second time is refused
    let replay = reverse(&ctx, mirror.id, "2026-03-03", None).await;
    assert!(replay.is_err(), "the mirror is already reversed");
}

#[tokio::test]
async fn the_ledger_is_append_only_over_http() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let e = post(&ctx, draft("2026-03-01", pair("IQD", 100)))
        .await
        .expect("post");
    let id = e.id.to_string();
    let line = e.lines[0].id.to_string();
    for who in [h.admin.clone(), h.as_role("ledger.accountant").await] {
        let err = h
            .patch(
                &who,
                "ledger",
                "journal_entry",
                &id,
                e.version,
                json!({"memo": "x"}),
            )
            .await
            .expect_err("entry patch");
        assert_eq!(err.status.as_u16(), 403, "{err}");
        let err = h
            .delete(&who, "ledger", "journal_entry", &id, e.version)
            .await
            .expect_err("entry delete");
        assert_eq!(err.status.as_u16(), 403, "{err}");
        let err = h
            .patch(
                &who,
                "ledger",
                "journal_line",
                &line,
                1,
                json!({"memo": "x"}),
            )
            .await
            .expect_err("line patch");
        assert_eq!(err.status.as_u16(), 403, "{err}");
        let err = h
            .delete(&who, "ledger", "journal_line", &line, 1)
            .await
            .expect_err("line delete");
        assert_eq!(err.status.as_u16(), 403, "{err}");
    }
}

#[tokio::test]
async fn another_workspace_sees_nothing_of_the_ledger() {
    let Some(h) = harness!() else { return };
    let a = h.admin.clone();
    let b = h.actor("other").await;
    let ca = h.ctx(&a);
    let cb = h.ctx(&b);
    basic_books(&ca).await;
    basic_books(&cb).await;
    let posted = post(&ca, draft("2026-03-01", pair("IQD", 900)))
        .await
        .expect("post");

    // the store
    let rows = st::list_all(&cb, "ledger", "journal_entry", None, &[])
        .await
        .expect("list");
    assert!(rows.is_empty(), "workspace B has no entries");
    let err = st::get(&cb, "ledger", "journal_entry", posted.id)
        .await
        .expect_err("A's entry by id");
    assert_eq!(code(&err), Code::NotFound.as_str());

    // HTTP: B's owner asks for A's entry and A's line
    let e = h
        .get(&b, "ledger", "journal_entry", &posted.id.to_string())
        .await
        .expect_err("A's entry over HTTP");
    assert_eq!(e.status.as_u16(), 404, "{e}");
    let e = h
        .get(
            &b,
            "ledger",
            "journal_line",
            &posted.lines[0].id.to_string(),
        )
        .await
        .expect_err("A's line over HTTP");
    assert_eq!(e.status.as_u16(), 404, "{e}");
    let listed = h
        .list(&b, "ledger", "journal_entry", None)
        .await
        .expect("list");
    assert!(listed.is_empty());

    // A's token must not open B's workspace, and the other way round
    let foreign = h
        .get(
            &sarbast_testkit::Actor {
                slug: b.slug.clone(),
                ..a.clone()
            },
            "ledger",
            "journal_entry",
            &posted.id.to_string(),
        )
        .await;
    assert!(foreign.is_err(), "A's token against B's slug must fail");

    // raw SQL with B's scope cannot read A's tables
    let mut tx = sql::read_tx(&cb).await.expect("tx");
    let a_lines = sql::table(&ca, "ledger", "journal_line").expect("table");
    let res = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select count(*)::int8 as n from {a_lines}"
    )))
    .fetch_one(tx.conn())
    .await;
    if let Ok(row) = res {
        let n: i64 = row.get("n");
        assert_eq!(n, 0, "RLS must hide A's rows from B");
    }
}

#[tokio::test]
async fn a_stock_move_state_cannot_be_set_over_http() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    let item = st::create(
        &ctx,
        "stock",
        "item",
        &st::rec(json!({"code": "I-1", "name": "Pipe"})),
        &[],
    )
    .await
    .expect("item");
    let wh = st::create(
        &ctx,
        "stock",
        "warehouse",
        &st::rec(json!({"code": "W-1", "name": "Main"})),
        &[],
    )
    .await
    .expect("warehouse");
    let fields = |state: &str| {
        json!({
            "date": "2026-03-01",
            "item": st::id_of(&item).expect("id").to_string(),
            "warehouse": st::id_of(&wh).expect("id").to_string(),
            "direction": "in",
            "qty": "1.000",
            "state": state,
        })
    };
    // a manager may not mark a move posted by hand
    let manager = h.as_role("stock.manager").await;
    match h
        .create(&manager, "stock", "stock_move", fields("posted"))
        .await
    {
        Err(e) => assert!((400..500).contains(&e.status.as_u16()), "{e}"),
        Ok(v) => assert_eq!(
            v["state"],
            json!("draft"),
            "state must not be client-settable"
        ),
    }
    // and it cannot be patched to posted afterwards
    let made = h
        .create(&manager, "stock", "stock_move", {
            let mut f = fields("draft");
            f.as_object_mut().expect("object").remove("state");
            f
        })
        .await
        .expect("a draft move");
    let id = made["id"].as_str().expect("id").to_string();
    let version = made["version"].as_i64().unwrap_or(1);
    match h
        .patch(
            &manager,
            "stock",
            "stock_move",
            &id,
            version,
            json!({"state": "posted"}),
        )
        .await
    {
        Err(e) => assert!((400..500).contains(&e.status.as_u16()), "{e}"),
        Ok(v) => assert_eq!(v["state"], json!("draft"), "state must not change"),
    }
}
