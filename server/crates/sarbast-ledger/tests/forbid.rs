//! Journal entries and lines are written only by Rust: over HTTP every role gets 403, including
//! the workspace owner (the forbid rule beats owner/admin).

use sarbast_testkit::fixtures::basic_books;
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
    // the chart is edited through `sb_ledger.account.save`, which holds the guards
    h.exec(
        &h.admin,
        "sb_ledger.account.save",
        json!({"code": "9", "name": "Ok", "type": "asset"}),
    )
    .await
    .expect("an admin can create accounts through the chart command");
}

/// Periods, day closes, accounts and currencies carry rules that live only in their domain
/// commands (close / lock transitions, an account in use keeps its type, a currency keeps its
/// scale). The generic model API would write around them, so every role gets 403 there, the
/// workspace owner included; the commands keep working.
#[tokio::test]
async fn period_day_close_and_chart_have_no_generic_writes() {
    let Some(h) = harness!() else { return };
    let admin = h.admin.clone();
    let books = basic_books(&h.ctx(&admin)).await;
    let accountant = h.as_role("ledger.accountant").await;

    // a locked period and one day close made the proper way
    h.call(
        &admin,
        "sb_ledger.close.period",
        json!({ "month": "2026-11-01", "status": "locked" }),
    )
    .await
    .expect("lock month");
    h.call(&admin, "sb_ledger.close.day", json!({}))
        .await
        .expect("close day");

    let periods = h.list(&accountant, "ledger", "period", None).await.unwrap();
    let nov = periods
        .iter()
        .find(|p| p["start_date"] == "2026-11-01")
        .expect("the November period")
        .clone();
    let days = h
        .list(&accountant, "ledger", "day_close", None)
        .await
        .unwrap();
    let day = days.first().expect("a day close").clone();
    let cash = books.account("cash").to_string();
    let units = h.list(&accountant, "ledger", "unit", None).await.unwrap();
    let unit = units.first().expect("a currency").clone();

    let ver = |r: &serde_json::Value| r["version"].as_i64().unwrap_or(1);
    let id = |r: &serde_json::Value| r["id"].as_str().expect("id").to_string();
    for who in [&accountant, &h.admin] {
        let refused = |e: sarbast_testkit::ApiError, what: &str| {
            assert_eq!(e.status.as_u16(), 403, "{what}: {e}");
        };
        // reopen the locked month
        refused(
            h.patch(
                who,
                "ledger",
                "period",
                &id(&nov),
                ver(&nov),
                json!({"state": "open", "locked": false}),
            )
            .await
            .expect_err("period update"),
            "period update",
        );
        refused(
            h.delete(who, "ledger", "period", &id(&nov), ver(&nov))
                .await
                .expect_err("period delete"),
            "period delete",
        );
        refused(
            h.create(
                who,
                "ledger",
                "period",
                json!({"code": "2031-01", "start_date": "2031-01-01", "end_date": "2031-01-31"}),
            )
            .await
            .expect_err("period create"),
            "period create",
        );
        // a day close is the business date: no forging, no removal
        refused(
            h.create(who, "ledger", "day_close", json!({"date": "2035-01-01"}))
                .await
                .expect_err("day_close create"),
            "day_close create",
        );
        refused(
            h.patch(
                who,
                "ledger",
                "day_close",
                &id(&day),
                ver(&day),
                json!({"note": "x"}),
            )
            .await
            .expect_err("day_close update"),
            "day_close update",
        );
        refused(
            h.delete(who, "ledger", "day_close", &id(&day), ver(&day))
                .await
                .expect_err("day_close delete"),
            "day_close delete",
        );
        // a system account: type, group flag and unit are fixed
        refused(
            h.patch(
                who,
                "ledger",
                "account",
                &cash,
                1,
                json!({"type": "income", "is_group": true}),
            )
            .await
            .expect_err("account update"),
            "account update",
        );
        refused(
            h.delete(who, "ledger", "account", &cash, 1)
                .await
                .expect_err("account delete"),
            "account delete",
        );
        refused(
            h.create(
                who,
                "ledger",
                "account",
                json!({"code": "9100", "name": "Side door", "type": "asset"}),
            )
            .await
            .expect_err("account create"),
            "account create",
        );
        // a currency keeps its code and scale
        refused(
            h.patch(
                who,
                "ledger",
                "unit",
                &id(&unit),
                ver(&unit),
                json!({"scale": 0}),
            )
            .await
            .expect_err("unit update"),
            "unit update",
        );
        refused(
            h.delete(who, "ledger", "unit", &id(&unit), ver(&unit))
                .await
                .expect_err("unit delete"),
            "unit delete",
        );
    }

    // reads stay open for the accountant, the domain commands keep working
    h.get(&accountant, "ledger", "period", &id(&nov))
        .await
        .expect("an accountant can read a period");
    h.call(
        &admin,
        "sb_ledger.close.period",
        json!({ "month": "2026-10-01", "status": "closed" }),
    )
    .await
    .expect("closing a month still works");
    let e = h
        .call(
            &admin,
            "sb_ledger.close.period",
            json!({ "month": "2026-11-01", "status": "closed" }),
        )
        .await
        .expect_err("a locked month cannot be reopened");
    assert_eq!(e.code, "bad_transition", "{e}");
    h.exec(
        &admin,
        "sb_ledger.unit.save",
        json!({ "code": "eur", "name": "Euro", "scale": 2 }),
    )
    .await
    .expect("adding a currency still works");
}
