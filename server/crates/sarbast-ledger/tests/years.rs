//! Fiscal years: listing, closing one, and what the next year starts with.

use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use serde_json::{Value, json};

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
        sale(cash, sales, "2024-05-01", 900),
    )
    .await
    .expect("sale");

    let list = h
        .call(&a, "sb_ledger.year.list", json!({}))
        .await
        .expect("years");
    assert_eq!(year(&list, "2024-01-01")["to"], "2024-12-31", "{list}");
    assert_eq!(year(&list, "2024-01-01")["closed"], false, "{list}");
    assert_eq!(year(&list, "2025-01-01")["closed"], false, "{list}");

    // only an ended year, named by its last day
    for date in ["2024-06-30", "2099-12-31"] {
        h.call(&a, "sb_ledger.year.close", json!({ "date": date }))
            .await
            .expect_err("not an ended year");
    }
    let closed = h
        .call(&a, "sb_ledger.year.close", json!({ "date": "2024-12-31" }))
        .await
        .expect("close");
    assert!(closed["number"].is_string(), "{closed}");

    let e = h
        .call(
            &a,
            "sb_ledger.journal.post",
            sale(cash, sales, "2024-12-30", 100),
        )
        .await
        .expect_err("read only");
    assert_eq!(e.code, "period_closed", "{e}");
    h.call(
        &a,
        "sb_ledger.journal.post",
        sale(cash, sales, "2025-01-02", 50),
    )
    .await
    .expect("the next year is open");

    let list = h
        .call(&a, "sb_ledger.year.list", json!({}))
        .await
        .expect("years");
    assert_eq!(year(&list, "2024-01-01")["closed"], true, "{list}");
    assert_eq!(year(&list, "2025-01-01")["closed"], false, "{list}");

    // the till carries on, the profit sits in retained earnings
    let tb = h
        .call(
            &a,
            "sb_ledger.report.trial_balance",
            json!({ "from": "2024-01-01", "to": "2025-12-31" }),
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
            json!({ "from": "2025-01-01", "to": "2025-12-31" }),
        )
        .await
        .expect("profit and loss");
    assert_eq!(pl["totals"]["amount"]["minor"], "50", "{pl}");

    // closing again is harmless: no second closing entry
    let again = h
        .call(&a, "sb_ledger.year.close", json!({ "date": "2024-12-31" }))
        .await
        .expect("again");
    assert!(again["number"].is_null(), "{again}");
}
