//! Fiscal years: listing, closing one, and what the next year starts with.

use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::{Actor, Harness, harness};
use serde_json::{Value, json};
use uuid::Uuid;

fn sale(cash: uuid::Uuid, sales: uuid::Uuid, date: &str, amount: i64) -> Value {
    json!({ "date": date, "memo": "sale", "lines": [
        { "account_id": cash.to_string(), "debit_minor": amount.to_string(), "credit_minor": "0" },
        { "account_id": sales.to_string(), "debit_minor": "0", "credit_minor": amount.to_string() },
    ] })
}

fn year<'a>(list: &'a Value, from: &str) -> &'a Value {
    list["years"]
        .as_array()
        .unwrap()
        .iter()
        .find(|y| y["from"] == from)
        .unwrap_or_else(|| panic!("{from} in {list}"))
}

#[tokio::test]
async fn a_closed_year_is_read_only_and_its_balances_carry_forward() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let books = basic_books(&h.ctx(&a)).await;
    let (cash, sales) = (books.account("cash"), books.account("sales"));
    // the fixture ships 2025 as a closed period; here only the year close may shut a year
    let ctx = h.ctx(&a);
    let period = st::get(&ctx, "ledger", "period", books.closed_period)
        .await
        .expect("period");
    st::update(
        &ctx,
        "ledger",
        "period",
        books.closed_period,
        st::version_of(&period),
        &st::rec(json!({ "state": "open" })),
        &[],
    )
    .await
    .expect("reopen");
    h.call(
        &a,
        "sb_ledger.journal.post",
        sale(cash, sales, "2023-05-01", 900),
    )
    .await
    .expect("sale");

    let list = h
        .call(&a, "sb_ledger.year.list", json!({}))
        .await
        .expect("years");
    assert_eq!(year(&list, "2023-01-01")["to"], "2023-12-31", "{list}");
    assert_eq!(year(&list, "2023-01-01")["closed"], false, "{list}");
    assert_eq!(year(&list, "2024-01-01")["closed"], false, "{list}");

    // only an ended year, named by its last day
    for date in ["2023-06-30", "2099-12-31"] {
        h.call(&a, "sb_ledger.year.close", json!({ "date": date }))
            .await
            .expect_err("not an ended year");
    }
    let closed = h
        .call(&a, "sb_ledger.year.close", json!({ "date": "2023-12-31" }))
        .await
        .expect("close");
    assert!(closed["number"].is_string(), "{closed}");

    let e = h
        .call(
            &a,
            "sb_ledger.journal.post",
            sale(cash, sales, "2023-12-30", 100),
        )
        .await
        .expect_err("read only");
    assert_eq!(e.code, "period_closed", "{e}");
    h.call(
        &a,
        "sb_ledger.journal.post",
        sale(cash, sales, "2024-01-02", 50),
    )
    .await
    .expect("the next year is open");

    let list = h
        .call(&a, "sb_ledger.year.list", json!({}))
        .await
        .expect("years");
    assert_eq!(year(&list, "2023-01-01")["closed"], true, "{list}");
    assert_eq!(year(&list, "2024-01-01")["closed"], false, "{list}");

    // the till carries on, the profit sits in retained earnings
    let tb = h
        .call(
            &a,
            "sb_ledger.report.trial_balance",
            json!({ "from": "2023-01-01", "to": "2024-12-31" }),
        )
        .await
        .expect("trial balance");
    let net = |name: &str, col: &str| {
        tb["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["name"] == name)
            .map(|x| x[col].to_string())
    };
    assert!(
        net("cash", "debit").is_some_and(|v| v.contains("950")),
        "{tb}"
    );
    assert!(
        net("retained_earnings", "credit").is_some_and(|v| v.contains("900")),
        "{tb}"
    );

    // the new year's result starts from nothing but its own sale
    let pl = h
        .call(
            &a,
            "sb_ledger.report.profit_loss",
            json!({ "from": "2024-01-01", "to": "2024-12-31" }),
        )
        .await
        .expect("profit and loss");
    assert_eq!(pl["totals"]["amount"]["minor"], "50", "{pl}");

    // closing again is harmless: no second closing entry
    let again = h
        .call(&a, "sb_ledger.year.close", json!({ "date": "2023-12-31" }))
        .await
        .expect("again");
    assert!(again["number"].is_null(), "{again}");
}

/// A shop (Sales & Inventory) with one sale in 2023.
async fn shop_with_a_sale(h: &Harness) -> (Actor, Uuid, Uuid) {
    let a = h.admin.clone();
    let ctx = h.ctx(&a);
    let books = basic_books(&ctx).await;
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(json!({ "edition_profile": "inventory" })),
        &[],
    )
    .await
    .expect("edition");
    let (cash, sales) = (books.account("cash"), books.account("sales"));
    h.call(
        &a,
        "sb_ledger.journal.post",
        sale(cash, sales, "2023-05-01", 900),
    )
    .await
    .expect("sale");
    (a, cash, sales)
}

async fn years_of(h: &Harness, a: &Actor) -> Value {
    h.call(a, "sb_ledger.year.list", json!({}))
        .await
        .expect("years")
}

async fn close_2023(h: &Harness, a: &Actor) -> Value {
    h.call(a, "sb_ledger.year.close", json!({ "date": "2023-12-31" }))
        .await
        .expect("close")
}

#[tokio::test]
async fn closing_a_later_day_leaves_the_year_close_to_do() {
    let Some(h) = harness!() else { return };
    let (a, _, _) = shop_with_a_sale(&h).await;
    h.call(&a, "sb_ledger.close.day", json!({}))
        .await
        .expect("close today");
    let list = years_of(&h, &a).await;
    assert_eq!(year(&list, "2023-01-01")["closed"], true, "{list}");
    assert_eq!(year(&list, "2023-01-01")["closing_due"], true, "{list}");

    let closed = close_2023(&h, &a).await;
    assert!(closed["number"].is_string(), "{closed}");
    let list = years_of(&h, &a).await;
    assert_eq!(year(&list, "2023-01-01")["closing_due"], false, "{list}");
}

#[tokio::test]
async fn a_year_reopened_and_added_to_is_closed_again_for_the_difference() {
    let Some(h) = harness!() else { return };
    let (a, cash, sales) = shop_with_a_sale(&h).await;
    close_2023(&h, &a).await;
    h.call(&a, "sb_ledger.close.unlock", json!({}))
        .await
        .expect("reopen");
    h.call(
        &a,
        "sb_ledger.journal.post",
        sale(cash, sales, "2023-06-01", 40),
    )
    .await
    .expect("a late sale");
    let list = years_of(&h, &a).await;
    assert_eq!(year(&list, "2023-01-01")["closing_due"], true, "{list}");
    let again = close_2023(&h, &a).await;
    assert!(again["number"].is_string(), "{again}");
    let pl = h
        .call(
            &a,
            "sb_ledger.report.trial_balance",
            json!({ "from": "2023-01-01", "to": "2023-12-31" }),
        )
        .await
        .expect("trial balance");
    let earnings = pl["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["name"] == "retained_earnings")
        .expect("retained earnings");
    assert!(earnings["credit"].to_string().contains("940"), "{pl}");
}

#[tokio::test]
async fn a_draft_of_an_earlier_year_stops_a_later_close() {
    let Some(h) = harness!() else { return };
    let (a, _, _) = shop_with_a_sale(&h).await;
    st::create(
        &h.ctx(&a),
        "ledger",
        "journal_entry",
        &st::rec(json!({ "date": "2023-07-01" })),
        &[],
    )
    .await
    .expect("draft");
    let list = years_of(&h, &a).await;
    assert_eq!(year(&list, "2024-01-01")["drafts"], 1, "{list}");
    let e = h
        .call(&a, "sb_ledger.year.close", json!({ "date": "2024-12-31" }))
        .await
        .expect_err("the draft would be locked for good");
    assert_eq!(e.code, "validation", "{e}");
}

#[tokio::test]
async fn closed_months_let_the_year_close_in_and_its_month_cannot_be_locked_first() {
    let Some(h) = harness!() else { return };
    let (a, _, _) = shop_with_a_sale(&h).await;
    let month = |status: &str| json!({ "month": "2023-12-01", "status": status });
    let e = h
        .call(&a, "sb_ledger.close.period", month("locked"))
        .await
        .expect_err("the closing entry would never get in");
    assert_eq!(e.code, "validation", "{e}");
    h.call(&a, "sb_ledger.close.period", month("closed"))
        .await
        .expect("close December");
    let closed = close_2023(&h, &a).await;
    assert!(closed["number"].is_string(), "{closed}");
    h.call(&a, "sb_ledger.close.period", month("locked"))
        .await
        .expect("lock after the year close");
}
