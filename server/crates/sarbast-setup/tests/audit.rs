//! The audit view over the real kernel (needs the test database): filters, paging, role gate and
//! that the log has no write path through this area.

use sarbast_testkit::{Actor, Harness, harness};
use serde_json::{Value, json};
use sotun_types::{Door, Principal};

async fn seed(h: &Harness, a: &Actor, rows: &[(&str, &str)]) {
    let p = Principal {
        user_id: Some(a.user_id),
        tenant_id: Some(a.tenant_id),
        roles: a.roles.clone(),
        ..Principal::default()
    };
    let mut tx = sotun_db::begin(&h.pool, &p).await.expect("tx");
    for (action, target) in rows {
        sotun_db::audit(
            &mut tx,
            Door::Internal,
            action,
            Some(target),
            json!({ "n": action }),
            None,
        )
        .await
        .expect("audit row");
    }
    tx.commit().await.expect("commit");
}

fn ids(v: &Value) -> Vec<String> {
    v["items"]
        .as_array()
        .expect("items")
        .iter()
        .map(|i| i["target"].as_str().unwrap_or("").to_string())
        .collect()
}

#[tokio::test]
async fn filters_page_and_split_the_target() {
    let Some(h) = harness!() else { return };
    let a = h.actor("auditfilter").await;
    seed(
        &h,
        &a,
        &[
            ("ledger.journal.post", "ledger.journal_entry:aaa"),
            ("ledger.journal.reverse", "ledger.journal_entry:bbb"),
            ("trade.invoice.post", "trade.invoice:ccc"),
        ],
    )
    .await;

    let all = h
        .call(&a, "sb_setup.audit.list", json!({}))
        .await
        .expect("list");
    let first = &all["items"][0];
    assert_eq!(first["target"], "trade.invoice:ccc", "newest first");
    assert_eq!(first["kind"], "trade.invoice");
    assert_eq!(first["doc_id"], "ccc");
    assert_eq!(first["user_id"], a.user_id.to_string());

    // the next page: a client hands `next_before_id` back as a number or as text
    let page = h
        .call(&a, "sb_setup.audit.list", json!({ "limit": 1 }))
        .await
        .expect("page");
    let next = page["next_before_id"].as_i64().expect("more rows");
    for before in [json!(next), json!(next.to_string())] {
        let older = h
            .call(&a, "sb_setup.audit.list", json!({ "before_id": before }))
            .await
            .expect("older");
        assert!(!ids(&older).iter().any(|t| t == "trade.invoice:ccc"));
        assert!(ids(&older).iter().any(|t| t == "ledger.journal_entry:aaa"));
    }

    let by_kind = h
        .call(
            &a,
            "sb_setup.audit.list",
            json!({ "kind": "ledger.journal_entry" }),
        )
        .await
        .expect("kind");
    assert_eq!(
        ids(&by_kind),
        ["ledger.journal_entry:bbb", "ledger.journal_entry:aaa"]
    );

    let by_doc = h
        .call(&a, "sb_setup.audit.list", json!({ "doc_id": "aaa" }))
        .await
        .expect("doc");
    assert_eq!(ids(&by_doc), ["ledger.journal_entry:aaa"]);

    let by_user = h
        .call(
            &a,
            "sb_setup.audit.list",
            json!({ "user_id": uuid::Uuid::nil().to_string() }),
        )
        .await
        .expect("user");
    assert!(ids(&by_user).is_empty());

    let today = time::OffsetDateTime::now_utc().date().to_string();
    let in_range = h
        .call(
            &a,
            "sb_setup.audit.list",
            json!({ "from": today, "to": today, "doc_id": "ccc" }),
        )
        .await
        .expect("range");
    assert_eq!(ids(&in_range), ["trade.invoice:ccc"]);
    let past = h
        .call(
            &a,
            "sb_setup.audit.list",
            json!({ "to": "2000-01-01", "doc_id": "ccc" }),
        )
        .await
        .expect("past");
    assert!(ids(&past).is_empty());

    let bad = h
        .call(&a, "sb_setup.audit.list", json!({ "from": "yesterday" }))
        .await
        .expect_err("bad day");
    assert_eq!(bad.code, "validation", "{bad}");

    let page1 = h
        .call(
            &a,
            "sb_setup.audit.list",
            json!({ "limit": 2, "kind": "ledger.journal_entry" }),
        )
        .await
        .expect("page 1");
    let cursor = page1["next_before_id"].as_i64().expect("cursor");
    let page2 = h
        .call(
            &a,
            "sb_setup.audit.list",
            json!({ "limit": 2, "kind": "ledger.journal_entry", "before_id": cursor }),
        )
        .await
        .expect("page 2");
    assert!(ids(&page2).is_empty());
    assert!(page2["next_before_id"].is_null());
}

#[tokio::test]
async fn only_managers_read_and_nothing_writes() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("auditgate").await;
    let clerk = h.member(&owner, "auditclerk", &["ledger.clerk"]).await;
    let denied = h
        .call(&clerk, "sb_setup.audit.list", json!({}))
        .await
        .expect_err("clerk");
    assert_eq!(denied.status.as_u16(), 403, "{denied}");

    // the owner of another workspace sees none of this workspace's rows
    seed(
        &h,
        &owner,
        &[("ledger.journal.post", "ledger.journal_entry:own1")],
    )
    .await;
    let other = h.actor("auditother").await;
    let seen = h
        .call(&other, "sb_setup.audit.list", json!({ "doc_id": "own1" }))
        .await
        .expect("other");
    assert!(ids(&seen).is_empty());

    // no capability of this area writes the log
    let e = h
        .call(&owner, "sb_setup.audit.delete", json!({}))
        .await
        .expect_err("no delete");
    assert!(e.status.is_client_error(), "{e}");
}
