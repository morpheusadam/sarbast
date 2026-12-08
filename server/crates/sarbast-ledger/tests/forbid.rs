//! Journal entries and lines are written only by Rust: over HTTP every role gets 403, including
//! the workspace owner (the forbid rule beats owner/admin).

use sarbast_testkit::harness;
use serde_json::json;
use uuid::Uuid;

#[tokio::test]
async fn clerk_cannot_write_journal_lines() {
    let Some(h) = harness!() else { return };
    let clerk = h.as_role("ledger.clerk").await;
    let id = Uuid::new_v4().to_string();

    let e = h
        .create(&clerk, "ledger", "journal_line", json!({}))
        .await
        .expect_err("create must be refused");
    assert_eq!(e.status.as_u16(), 403, "{e}");

    let e = h
        .patch(
            &clerk,
            "ledger",
            "journal_line",
            &id,
            1,
            json!({"memo": "x"}),
        )
        .await
        .expect_err("update must be refused");
    assert_eq!(e.status.as_u16(), 403, "{e}");

    let e = h
        .delete(&clerk, "ledger", "journal_line", &id, 1)
        .await
        .expect_err("delete must be refused");
    assert_eq!(e.status.as_u16(), 403, "{e}");
}

#[tokio::test]
async fn owner_and_accountant_cannot_write_journal_either() {
    let Some(h) = harness!() else { return };
    let accountant = h.as_role("ledger.accountant").await;
    for who in [&h.admin, &accountant] {
        for model in ["journal_entry", "journal_line"] {
            let e = h
                .create(who, "ledger", model, json!({}))
                .await
                .expect_err("journal create must be refused");
            assert_eq!(e.status.as_u16(), 403, "{model}: {e}");
        }
    }
}

#[tokio::test]
async fn clerk_reads_but_does_not_write_accounts() {
    let Some(h) = harness!() else { return };
    let clerk = h.as_role("ledger.clerk").await;
    let accountant = h.as_role("ledger.accountant").await;
    h.list(&clerk, "ledger", "account", None)
        .await
        .expect("a clerk can list accounts");
    let e = h
        .create(
            &clerk,
            "ledger",
            "account",
            json!({"code": "9", "name": "Nope", "type": "asset"}),
        )
        .await
        .expect_err("a clerk cannot create accounts");
    assert_eq!(e.status.as_u16(), 403, "{e}");
    h.create(
        &accountant,
        "ledger",
        "account",
        json!({"code": "9", "name": "Ok", "type": "asset"}),
    )
    .await
    .expect("an accountant can create accounts");
}
