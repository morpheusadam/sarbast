//! Ledger capabilities over HTTP against the real kernel (needs the test database): manual
//! posting and reversal, the chart and account ledger, the reports and day/period close.

use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use serde_json::{Value, json};

fn minor(v: &Value) -> &str {
    v["minor"]
        .as_str()
        .unwrap_or_else(|| panic!("no minor in {v}"))
}

fn line(account: uuid::Uuid, debit: i64, credit: i64) -> Value {
    json!({
        "account_id": account.to_string(),
        "debit_minor": debit.to_string(),
        "credit_minor": credit.to_string(),
    })
}

fn range_of_2026() -> serde_json::Value {
    json!({ "from": "2026-01-01", "to": "2026-12-31" })
}

#[tokio::test]
async fn post_reverse_and_reports() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let books = basic_books(&h.ctx(&a)).await;
    let cash = books.account("cash");
    let sales = books.account("sales");

    // unbalanced entries are refused
    let e = h
        .call(
            &a,
            "sb_ledger.journal.post",
            json!({ "date": "2026-03-10", "memo": "bad", "lines": [line(cash, 1000, 0), line(sales, 0, 900)] }),
        )
        .await
        .expect_err("unbalanced");
    assert_eq!(e.code, "entry_unbalanced", "{e}");

    let posted = h
        .call(
            &a,
            "sb_ledger.journal.post",
            json!({ "date": "2026-03-10", "memo": "cash sale", "lines": [line(cash, 1000, 0), line(sales, 0, 1000)] }),
        )
        .await
        .expect("post");
    assert_eq!(posted["number"], "J-000001");
    let entry_id = posted["id"].as_str().expect("id").to_string();

    // chart: cash carries the balance, the group rolls up its children (none here)
    let chart = h
        .call(&a, "sb_ledger.account.list", json!({}))
        .await
        .expect("chart");
    let cash_row = chart
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == cash.to_string())
        .expect("cash row");
    assert_eq!(minor(&cash_row["balance"]), "1000");
    assert_eq!(cash_row["balance"]["unit"], "IQD");

    // account ledger with a running balance
    let led = h
        .call(
            &a,
            "sb_ledger.ledger.get",
            json!({ "account_id": cash.to_string() }),
        )
        .await
        .expect("ledger");
    let rows = led.as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["doc_no"], "J-000001");
    assert_eq!(rows[0]["doc_type"], "journal");
    assert_eq!(minor(&rows[0]["debit"]), "1000");
    assert_eq!(minor(&rows[0]["balance"]), "1000");

    // reports
    let range = json!({ "from": "2026-01-01", "to": "2026-12-31" });
    let tb = h
        .call(&a, "sb_ledger.report.trial_balance", range.clone())
        .await
        .expect("trial balance");
    assert_eq!(tb["rows"].as_array().unwrap().len(), 2);
    assert_eq!(minor(&tb["totals"]["debit"]), "1000");
    assert_eq!(minor(&tb["totals"]["credit"]), "1000");
    assert_eq!(tb["from"], "2026-01-01");

    let pl = h
        .call(&a, "sb_ledger.report.profit_loss", range.clone())
        .await
        .expect("profit and loss");
    assert_eq!(minor(&pl["totals"]["amount"]), "1000");

    let bs = h
        .call(&a, "sb_ledger.report.balance_sheet", range.clone())
        .await
        .expect("balance sheet");
    let bs_rows = bs["rows"].as_array().unwrap();
    assert!(
        bs_rows
            .iter()
            .any(|r| r["name"] == "cash" && minor(&r["amount"]) == "1000")
    );
    assert!(
        bs_rows
            .iter()
            .any(|r| r["name"] == "Current earnings" && minor(&r["amount"]) == "1000")
    );

    let cf = h
        .call(
            &a,
            "sb_ledger.report.cash_flow",
            json!({ "from": "2026-01-01", "to": "2026-03-31" }),
        )
        .await
        .expect("cash flow");
    let cf_rows = cf["rows"].as_array().unwrap();
    assert_eq!(cf_rows.len(), 6);
    let march = cf_rows
        .iter()
        .find(|r| r["month"] == "2026-03-01")
        .expect("march");
    assert_eq!(minor(&march["inflow"]), "1000");

    let day = h
        .call(&a, "sb_ledger.report.daybook", range_of_2026())
        .await
        .expect("daybook");
    let day_rows = day["rows"].as_array().unwrap();
    assert_eq!(day_rows.len(), 1);
    assert_eq!(day_rows[0]["number"], "J-000001");
    assert_eq!(minor(&day_rows[0]["amount"]), "1000");
    assert!(
        day_rows[0]["time"]
            .as_str()
            .is_some_and(|t| t.ends_with('Z'))
    );

    // reports need from/to and from <= to
    let e = h
        .call(&a, "sb_ledger.report.trial_balance", json!({}))
        .await
        .expect_err("missing range");
    assert_eq!(e.status.as_u16(), 422, "{e}");
    let e = h
        .call(
            &a,
            "sb_ledger.report.trial_balance",
            json!({ "from": "2026-12-31", "to": "2026-01-01" }),
        )
        .await
        .expect_err("reversed range");
    assert_eq!(e.code, "validation", "{e}");

    // the document list shows the manual entry
    let docs = h
        .call(&a, "sb_ledger.document.list", json!({}))
        .await
        .expect("documents");
    let doc = docs
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["id"] == entry_id.as_str())
        .expect("entry in the document list");
    assert_eq!(doc["type"], "journal");
    assert_eq!(doc["status"], "posted");
    assert_eq!(minor(&doc["amount"]), "1000");
    assert_eq!(doc["reversible"], true, "a hand-made entry: {doc}");
    assert_eq!(doc["number"], "J-000001", "forced sequential number: {doc}");
    assert!(
        doc["weight"].is_null(),
        "a money-only document has no weight: {doc}"
    );

    // the detail view of a document
    let det = h
        .call(&a, "sb_ledger.journal.get", json!({ "entry_id": entry_id }))
        .await
        .expect("journal.get");
    assert_eq!(det["lines"].as_array().unwrap().len(), 2, "{det}");
    assert_eq!(det["state"], "posted");
    let e = h
        .call(
            &a,
            "sb_ledger.journal.get",
            json!({ "entry_id": "00000000-0000-7000-8000-000000000000" }),
        )
        .await
        .expect_err("unknown entry");
    assert_eq!(e.status.as_u16(), 404, "{e}");

    // reversal clears the balances; the original shows as void
    h.call(
        &a,
        "sb_ledger.journal.reverse",
        json!({ "entry_id": entry_id, "date": "2026-03-11", "memo": "undo" }),
    )
    .await
    .expect("reverse");
    let e = h
        .call(
            &a,
            "sb_ledger.journal.reverse",
            json!({ "entry_id": entry_id, "date": "2026-03-11" }),
        )
        .await
        .expect_err("second reversal");
    assert_eq!(e.code, "bad_transition", "{e}");

    let tb = h
        .call(&a, "sb_ledger.report.trial_balance", range)
        .await
        .expect("trial balance after reversal");
    assert!(tb["rows"].as_array().unwrap().is_empty(), "{tb}");
    let led = h
        .call(
            &a,
            "sb_ledger.ledger.get",
            json!({ "account_id": cash.to_string() }),
        )
        .await
        .expect("ledger after reversal");
    let rows = led.as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(minor(&rows[1]["balance"]), "0");
    let docs = h
        .call(&a, "sb_ledger.document.list", json!({}))
        .await
        .expect("documents");
    let doc = docs
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["id"] == entry_id.as_str())
        .expect("entry still listed");
    assert_eq!(doc["status"], "void");
}

#[tokio::test]
async fn posting_into_a_closed_year_is_refused() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger-closed").await;
    let books = basic_books(&h.ctx(&a)).await;
    let e = h
        .call(
            &a,
            "sb_ledger.journal.post",
            json!({
                "date": "2025-06-01",
                "lines": [line(books.account("cash"), 5, 0), line(books.account("sales"), 0, 5)]
            }),
        )
        .await
        .expect_err("closed period");
    assert_eq!(e.code, "period_closed", "{e}");
}

#[tokio::test]
async fn period_close_and_lock() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger-period").await;
    let books = basic_books(&h.ctx(&a)).await;
    let lines = json!([
        line(books.account("cash"), 50, 0),
        line(books.account("sales"), 0, 50)
    ]);

    h.call(
        &a,
        "sb_ledger.journal.post",
        json!({ "date": "2026-11-05", "lines": lines }),
    )
    .await
    .expect("post before close");

    let ok = h
        .call(
            &a,
            "sb_ledger.close.period",
            json!({ "month": "2026-11-01", "status": "closed" }),
        )
        .await
        .expect("close month");
    assert_eq!(ok["ok"], true);

    let e = h
        .call(
            &a,
            "sb_ledger.journal.post",
            json!({ "date": "2026-11-20", "lines": lines }),
        )
        .await
        .expect_err("closed month");
    assert_eq!(e.code, "period_closed", "{e}");
    // the rest of the year stays open
    h.call(
        &a,
        "sb_ledger.journal.post",
        json!({ "date": "2026-10-20", "lines": lines }),
    )
    .await
    .expect("open month");

    h.call(
        &a,
        "sb_ledger.close.period",
        json!({ "month": "2026-11-01", "status": "locked" }),
    )
    .await
    .expect("lock month");
    let e = h
        .call(
            &a,
            "sb_ledger.close.period",
            json!({ "month": "2026-11-01", "status": "closed" }),
        )
        .await
        .expect_err("locked month");
    assert_eq!(e.code, "bad_transition", "{e}");

    let e = h
        .call(
            &a,
            "sb_ledger.close.period",
            json!({ "month": "2026-11-01", "status": "open" }),
        )
        .await
        .expect_err("bad status");
    assert_eq!(e.status.as_u16(), 422, "{e}");
}

#[tokio::test]
async fn day_close_moves_the_business_date() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger-day").await;
    basic_books(&h.ctx(&a)).await;

    let state = h
        .call(&a, "sb_ledger.close.get", json!({}))
        .await
        .expect("close state");
    let bd = state["business_date"].as_str().expect("date").to_string();
    assert_eq!(state["checks"][0]["code"], "drafts");
    assert_eq!(state["checks"][0]["ok"], true);
    assert_eq!(state["periods"].as_array().unwrap().len(), 6);
    // the latest counted entry date is always answered (null for an empty book); D21
    assert!(state.get("latest_posted_date").is_some());

    let out = h
        .call(&a, "sb_ledger.close.day", json!({}))
        .await
        .expect("close day");
    assert_eq!(out["ok"], true);
    let next = out["next_date"].as_str().expect("next").to_string();
    assert!(next > bd, "{next} after {bd}");

    let state = h
        .call(&a, "sb_ledger.close.get", json!({}))
        .await
        .expect("close state after");
    assert_eq!(state["business_date"], next.as_str());
}

#[tokio::test]
async fn an_earlier_day_can_be_closed_and_a_future_day_cannot() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger-late").await;
    let books = basic_books(&h.ctx(&a)).await;
    h.call(&a, "sb_ledger.close.day", json!({"date": "2026-03-10"}))
        .await
        .expect("late close");
    let entry = |date: &str| {
        json!({"date": date,
               "lines": [line(books.account("cash"), 5, 0), line(books.account("sales"), 0, 5)]})
    };
    let e = h
        .call(&a, "sb_ledger.journal.post", entry("2026-03-10"))
        .await
        .expect_err("closed day");
    assert_eq!(e.code, "period_closed", "{e}");
    h.call(&a, "sb_ledger.journal.post", entry("2026-03-11"))
        .await
        .expect("the next day is open");
    for date in ["2999-01-01", "not-a-date"] {
        let e = h
            .call(&a, "sb_ledger.close.day", json!({"date": date}))
            .await
            .expect_err("refused");
        assert_eq!(e.status.as_u16(), 422, "{e}");
    }
}

#[tokio::test]
async fn clerk_reads_but_cannot_post() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("ledger-owner").await;
    let books = basic_books(&h.ctx(&owner)).await;
    let clerk = h.member(&owner, "clerk", &["ledger.clerk"]).await;

    h.call(
        &clerk,
        "sb_ledger.report.trial_balance",
        json!({ "from": "2026-01-01", "to": "2026-12-31" }),
    )
    .await
    .expect("clerk reads reports");
    h.call(&clerk, "sb_ledger.account.list", json!({}))
        .await
        .expect("clerk reads the chart");

    let e = h
        .call(
            &clerk,
            "sb_ledger.journal.post",
            json!({
                "date": "2026-03-10",
                "lines": [line(books.account("cash"), 5, 0), line(books.account("sales"), 0, 5)]
            }),
        )
        .await
        .expect_err("clerk posts");
    assert_eq!(e.status.as_u16(), 403, "{e}");
    let e = h
        .call(
            &clerk,
            "sb_ledger.close.period",
            json!({ "month": "2026-11-01", "status": "closed" }),
        )
        .await
        .expect_err("clerk closes");
    assert_eq!(e.status.as_u16(), 403, "{e}");
}

#[tokio::test]
async fn opening_document_posts_money_against_opening_balance() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let ctx = h.ctx(&a);
    let books = basic_books(&ctx).await;
    let make = async |app: &str, model: &str, v: Value| {
        let r = st::create(&ctx, app, model, &st::rec(v), &[])
            .await
            .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
        st::id_of(&r).expect("id").to_string()
    };
    let cash = make(
        "money",
        "cash_account",
        json!({ "code": "TILL", "name": "Till", "kind": "cash", "unit": books.iqd.to_string(),
                "account": books.account("cash").to_string(), "active": true }),
    )
    .await;
    let owes = make(
        "party",
        "party",
        json!({ "code": "OP1", "name": "A", "kind": "customer" }),
    )
    .await;
    let owed = make(
        "party",
        "party",
        json!({ "code": "OP2", "name": "B", "kind": "supplier" }),
    )
    .await;
    let res = h
        .call(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "lines": [
                { "account_id": cash, "amount_minor": "5000" },
                { "party_id": owes, "side": "owes_us", "amount_minor": "700" },
                { "party_id": owed, "side": "we_owe", "amount_minor": "200" }
            ] }),
        )
        .await
        .expect("opening");
    assert!(res["number"].as_str().is_some(), "{res}");
    let tb = h
        .call(
            &a,
            "sb_ledger.report.trial_balance",
            json!({ "from": "2026-01-01", "to": "2026-12-31" }),
        )
        .await
        .expect("trial balance");
    let net = |name: &str| {
        let r = tb["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == name)
            .unwrap_or_else(|| panic!("{name} in {tb}"));
        r.clone()
    };
    assert_eq!(minor(&net("cash")["debit"]), "5000");
    assert_eq!(minor(&net("ar")["debit"]), "700");
    assert_eq!(minor(&net("ap")["credit"]), "200");
    assert_eq!(minor(&net("opening_balance")["credit"]), "5500");

    let e = h
        .call(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "lines": [{ "amount_minor": "1" }] }),
        )
        .await
        .expect_err("a line needs an account or a party");
    assert_eq!(e.status.as_u16(), 422, "{e}");

    // a dollar box needs its base value, then posts in its own unit
    let box_usd = make(
        "money",
        "cash_account",
        json!({ "code": "TILLUSD", "name": "Dollar till", "kind": "cash", "unit": books.usd.to_string(),
                "account": books.account("cash").to_string(), "active": true }),
    )
    .await;
    let e = h
        .call(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "lines": [{ "account_id": box_usd, "amount_minor": "100" }] }),
        )
        .await
        .expect_err("a dollar box needs base_minor");
    assert_eq!(e.status.as_u16(), 422, "{e}");
    let ok = h
        .exec(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "lines": [{ "account_id": box_usd, "amount_minor": "100", "base_minor": "4200" }] }),
        )
        .await
        .expect("foreign opening");
    assert!(ok["id"].is_string(), "{ok}");

    // a party may owe us in dollars: its own unit needs the base worth too
    let e = h
        .call(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "lines": [
                { "party_id": owes, "side": "owes_us", "amount_minor": "400", "unit": "USD" }] }),
        )
        .await
        .expect_err("a dollar party line needs base_minor");
    assert_eq!(e.status.as_u16(), 422, "{e}");
    let ok = h
        .exec(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "lines": [
                { "party_id": owes, "side": "owes_us", "amount_minor": "400", "unit": "USD",
                  "base_minor": "16800" }] }),
        )
        .await
        .expect("foreign party opening");
    assert!(ok["id"].is_string(), "{ok}");

    // a document rate needs the document currency it belongs to
    let e = h
        .call(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "rate": "1500", "lines": [
                { "party_id": owes, "side": "owes_us", "amount_minor": "400" }] }),
        )
        .await
        .expect_err("a rate without a currency");
    assert_eq!(e.status.as_u16(), 422, "{e}");
    // document currency + rate: party lines without their own unit are held in it
    let ok = h
        .exec(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "currency": "USD", "rate": "1500", "lines": [
                { "party_id": owes, "side": "owes_us", "amount_minor": "400" }] }),
        )
        .await
        .expect("document currency and rate");
    assert!(ok["id"].is_string(), "{ok}");
}

#[tokio::test]
async fn chart_and_currencies_are_edited() {
    let Some(h) = harness!() else { return };
    let a = h.admin.clone();
    let books = basic_books(&h.ctx(&a)).await;
    let cash = books.account("cash");

    let group = h
        .exec(
            &a,
            "sb_ledger.account.save",
            json!({ "code": "5900", "name": "Running costs", "type": "expense", "is_group": true }),
        )
        .await
        .expect("group")["id"]
        .clone();
    let child = h
        .exec(
            &a,
            "sb_ledger.account.save",
            json!({ "code": "5901", "name": "Power", "type": "expense", "parent_id": group }),
        )
        .await
        .expect("child")["id"]
        .clone();

    let refused = [
        (
            json!({ "code": "5901", "name": "Twice", "type": "expense" }),
            "account.code_taken",
        ),
        (
            json!({ "code": "5902", "name": "Odd", "type": "income", "parent_id": group }),
            "account.parent_invalid",
        ),
        (
            json!({ "id": group, "code": "5900", "name": "Loop", "type": "expense",
                    "parent_id": group, "is_group": true }),
            "account.parent_invalid",
        ),
        (
            json!({ "id": group, "code": "5900", "name": "Leaf", "type": "expense" }),
            "account.in_use",
        ),
    ];
    for (input, code) in refused {
        let e = h
            .exec(&a, "sb_ledger.account.save", input)
            .await
            .expect_err("must be refused");
        assert_eq!(e.errors[0].code, code, "{e}");
    }

    h.exec(
        &a,
        "sb_ledger.account.save",
        json!({ "id": child, "code": "5901", "name": "Electricity", "type": "expense",
                "parent_id": group, "active": false }),
    )
    .await
    .expect("rename and hide");
    let chart = h
        .call(&a, "sb_ledger.account.list", json!({}))
        .await
        .expect("list");
    let row = |id: &Value| {
        chart
            .as_array()
            .unwrap()
            .iter()
            .find(|r| &r["id"] == id)
            .cloned()
            .expect("row")
    };
    assert_eq!(row(&child)["name"], "Electricity");
    assert_eq!(row(&child)["active"], false);
    assert_eq!(row(&json!(cash.to_string()))["system"], true);
    assert_eq!(row(&json!(cash.to_string()))["key"], "cash");

    // currencies
    let eur = h
        .exec(
            &a,
            "sb_ledger.unit.save",
            json!({ "code": "eur", "name": "Euro", "scale": 2 }),
        )
        .await
        .expect("add currency")["id"]
        .clone();
    let e = h
        .exec(
            &a,
            "sb_ledger.unit.save",
            json!({ "code": "EUR", "name": "Again" }),
        )
        .await
        .expect_err("same code");
    assert_eq!(e.errors[0].code, "currency.code_taken", "{e}");
    h.exec(
        &a,
        "sb_ledger.unit.save",
        json!({ "id": eur, "name": "Euro (old)", "active": false }),
    )
    .await
    .expect("hide");
    let units = h
        .call(&a, "sb_ledger.unit.list", json!({}))
        .await
        .expect("units");
    let units = units.as_array().unwrap();
    let find = |code: &str| units.iter().find(|u| u["code"] == code).expect("unit");
    assert_eq!(find("EUR")["active"], false);
    assert_eq!(find("EUR")["name"], "Euro (old)");
    assert_eq!(find("IQD")["base"], true);
    let e = h
        .exec(
            &a,
            "sb_ledger.unit.save",
            json!({ "id": find("IQD")["id"], "name": "Dinar", "active": false }),
        )
        .await
        .expect_err("base stays");
    assert_eq!(e.errors[0].code, "currency.base", "{e}");
}

#[tokio::test]
async fn capital_documents_and_year_closing() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let ctx = h.ctx(&a);
    let books = basic_books(&ctx).await;
    let till = st::create(
        &ctx,
        "money",
        "cash_account",
        &st::rec(json!({ "code": "TILL", "name": "Till", "kind": "cash",
            "unit": books.iqd.to_string(), "account": books.account("cash").to_string(),
            "active": true })),
        &[],
    )
    .await
    .expect("till");
    let till = st::id_of(&till).expect("id").to_string();
    for (kind, amount) in [("capital_in", "5000"), ("capital_out", "2000")] {
        h.call(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-01", "kind": kind,
                "lines": [{ "account_id": till, "amount_minor": amount }] }),
        )
        .await
        .expect(kind);
    }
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
    let report = async |id: &str| {
        h.call(&a, &format!("sb_ledger.report.{id}"), range_of_2026())
            .await
            .unwrap_or_else(|e| panic!("{id}: {e}"))
    };
    let net = |r: &Value, name: &str, col: &str| {
        r["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["name"] == name)
            .map(|x| minor(&x[col]).to_string())
    };
    let tb = report("trial_balance").await;
    assert_eq!(net(&tb, "cash", "debit").as_deref(), Some("3900"), "{tb}");
    assert_eq!(
        net(&tb, "opening_balance", "credit").as_deref(),
        Some("3000"),
        "{tb}"
    );
    assert_eq!(
        net(&tb, "retained_earnings", "credit").as_deref(),
        Some("900"),
        "{tb}"
    );
    assert_eq!(net(&tb, "sales", "credit"), None, "{tb}");
    // the profit of the closed year still reads as earned
    let pl = report("profit_loss").await;
    assert_eq!(minor(&pl["totals"]["amount"]), "900", "{pl}");

    let e = h
        .call(&a, "sb_ledger.close.year", json!({ "date": "2026-12-31" }))
        .await
        .expect_err("already closed");
    assert_eq!(e.status.as_u16(), 422, "{e}");

    // undoing the closing entry does not count its mirror as profit
    h.call(
        &a,
        "sb_ledger.journal.reverse",
        json!({ "entry_id": closed["id"], "date": "2026-12-31" }),
    )
    .await
    .expect("reverse");
    let pl = report("profit_loss").await;
    assert_eq!(minor(&pl["totals"]["amount"]), "900", "{pl}");
}

/// The document amount is the sum of positive per-account net debits, so an entry that debits and
/// credits the same account (an exchange entry) is not counted twice.
#[tokio::test]
async fn document_amount_is_the_sum_of_positive_net_debits() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let books = basic_books(&h.ctx(&a)).await;
    let cash = books.account("cash");
    let sales = books.account("sales");
    let posted = h
        .call(
            &a,
            "sb_ledger.journal.post",
            json!({ "date": "2026-03-11", "memo": "exchange", "lines": [
                line(cash, 1000, 0), line(cash, 0, 400), line(sales, 0, 600)
            ] }),
        )
        .await
        .expect("post");
    let id = posted["id"].as_str().expect("id").to_string();
    let docs = h
        .call(&a, "sb_ledger.document.list", json!({}))
        .await
        .expect("documents");
    let doc = docs
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["id"] == id.as_str())
        .expect("entry in the document list");
    assert_eq!(
        minor(&doc["amount"]),
        "600",
        "cash nets +600, sales nets -600: {doc}"
    );
}

#[tokio::test]
async fn foreign_opening_takes_its_base_value_from_the_rate_table() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let ctx = h.ctx(&a);
    let books = basic_books(&ctx).await;
    let make = async |app: &str, model: &str, v: Value| {
        let r = st::create(&ctx, app, model, &st::rec(v), &[])
            .await
            .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
        st::id_of(&r).expect("id").to_string()
    };
    let box_usd = make(
        "money",
        "cash_account",
        json!({ "code": "TILLUSD", "name": "Dollar till", "kind": "cash", "unit": books.usd.to_string(),
                "account": books.account("cash").to_string(), "active": true }),
    )
    .await;
    let line = json!({ "account_id": box_usd, "amount_minor": "100" });

    // no rate anywhere: a rate_missing error that names the base_minor field
    let e = h
        .call(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "lines": [line.clone()] }),
        )
        .await
        .expect_err("no rate");
    assert_eq!(e.status.as_u16(), 422, "{e}");
    assert_eq!(e.code, "rate_missing", "{e}");
    assert!(format!("{e:?}").contains("lines/0/base_minor"), "{e:?}");

    // a rate on the document date: the base value is computed, never typed
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).unwrap(),
        st::version_of(&company),
        &st::rec(
            json!({ "currency_rates": [{"code": "USD", "rate": "1500", "date": "2026-03-01"}] }),
        ),
        &[],
    )
    .await
    .expect("rates");
    let ok = h
        .exec(
            &a,
            "sb_ledger.opening.post",
            json!({ "date": "2026-03-10", "lines": [line.clone()] }),
        )
        .await
        .expect("auto base");
    let id: uuid::Uuid = ok["id"].as_str().unwrap().parse().unwrap();
    let lines = st::list_all(
        &ctx,
        "ledger",
        "journal_line",
        Some(json!({ "entry": id.to_string() })),
        &[],
    )
    .await
    .expect("lines");
    assert!(
        lines.iter().any(|l| st::str_of(l, "rate") == Some("1500")),
        "the rate used is kept on the line"
    );

    // a typed base value still wins
    h.exec(
        &a,
        "sb_ledger.opening.post",
        json!({ "date": "2026-03-10", "lines": [
            { "account_id": box_usd, "amount_minor": "100", "base_minor": "4200" }] }),
    )
    .await
    .expect("typed base");
}

/// FLOW-7.4: with the company switch on, a non-admin's entry stays a draft until an admin approves it.
#[tokio::test]
async fn approval_required_holds_a_members_entry_until_an_admin_approves() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("ledger-appr").await;
    let books = basic_books(&h.ctx(&owner)).await;
    let cash = books.account("cash");
    let sales = books.account("sales");
    let acct = h.member(&owner, "acct", &["ledger.accountant"]).await;
    let entry = json!({
        "date": "2026-03-10", "memo": "held",
        "lines": [line(cash, 700, 0), line(sales, 0, 700)]
    });

    h.call(
        &owner,
        "sb_setup.settings.save",
        json!({"section": "company", "value": {"name": "Gold Ltd", "legal_name": "", "tax_id": "",
               "phone": "", "address": "", "city": "", "approval_required": true}}),
    )
    .await
    .expect("switch on");
    let held = h
        .call(&acct, "sb_ledger.journal.post", entry.clone())
        .await
        .expect("member posts");
    assert_eq!(held["number"], "", "{held}");
    let id = held["id"].as_str().expect("id").to_string();
    let docs = h
        .call(&owner, "sb_ledger.document.list", json!({}))
        .await
        .expect("documents");
    assert_eq!(docs[0]["approval_entry_id"], json!(id), "{docs}");
    let e = h
        .call(
            &acct,
            "sb_ledger.journal.approve",
            json!({"entry_ids": [id]}),
        )
        .await
        .expect_err("member cannot approve");
    assert_eq!(e.status.as_u16(), 403, "{e}");

    // an owner's own entry is never held
    let own = h
        .call(&owner, "sb_ledger.journal.post", entry.clone())
        .await
        .expect("owner posts");
    assert_ne!(own["number"], "", "{own}");

    let done = h
        .call(&owner, "sb_ledger.journal.approve", json!({"all": true}))
        .await
        .expect("approve all");
    assert_eq!(done["approved"], 1, "{done}");
    let again = h
        .call(
            &owner,
            "sb_ledger.journal.approve",
            json!({"entry_ids": [id]}),
        )
        .await
        .expect("replay");
    assert_eq!(again["approved"], 0, "{again}");

    // a held entry can be refused, by an admin only, and never reaches the books
    let bad = h
        .call(&acct, "sb_ledger.journal.post", entry)
        .await
        .expect("member posts");
    let reject = json!({"entry_id": bad["id"], "reason": "wrong account"});
    let e = h
        .call(&acct, "sb_ledger.journal.reject", reject.clone())
        .await
        .expect_err("member cannot reject");
    assert_eq!(e.status.as_u16(), 403, "{e}");
    let e = h
        .call(
            &acct,
            "sb_ledger.journal.reverse",
            json!({"entry_id": bad["id"], "date": "2026-03-10"}),
        )
        .await
        .expect_err("a held entry is not reversed");
    assert_eq!(e.code.as_str(), "bad_transition", "{e}");
    h.call(&owner, "sb_ledger.journal.reject", reject.clone())
        .await
        .expect("reject");
    let got = h
        .call(
            &owner,
            "sb_ledger.journal.get",
            json!({"entry_id": bad["id"]}),
        )
        .await
        .expect("get");
    assert_eq!(got["state"], "rejected", "{got}");
    let late = h
        .call(
            &owner,
            "sb_ledger.journal.approve",
            json!({"entry_ids": [bad["id"]]}),
        )
        .await
        .expect("approve after reject");
    assert_eq!(late["approved"], 0, "{late}");
    let e = h
        .call(&owner, "sb_ledger.journal.reject", json!({"entry_id": id}))
        .await
        .expect_err("a posted entry is not rejected");
    assert_eq!(e.code.as_str(), "bad_transition", "{e}");
}

/// The year is closed after its last day was closed; an ordinary entry stays refused on that day.
#[tokio::test]
async fn the_year_can_be_closed_after_its_days_were() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let books = basic_books(&h.ctx(&a)).await;
    let sale = |date: &str| {
        json!({ "date": date, "memo": "sale",
            "lines": [line(books.account("cash"), 900, 0), line(books.account("sales"), 0, 900)] })
    };
    h.call(&a, "sb_ledger.journal.post", sale("2024-12-30"))
        .await
        .expect("sale");
    h.call(&a, "sb_ledger.close.day", json!({"date": "2024-12-31"}))
        .await
        .expect("day closed");
    let e = h
        .call(&a, "sb_ledger.journal.post", sale("2024-12-31"))
        .await
        .expect_err("the day is closed");
    assert_eq!(e.code, "period_closed", "{e}");
    h.call(&a, "sb_ledger.close.year", json!({"date": "2024-12-31"}))
        .await
        .expect("the year closes");
}

/// More than sixty reopened days in a row do not hide the older day that is still closed.
#[tokio::test]
async fn an_old_day_lock_survives_many_reopened_days() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledger").await;
    let ctx = h.ctx(&a);
    basic_books(&ctx).await;
    h.call(&a, "sb_ledger.close.day", json!({"date": "2025-01-01"}))
        .await
        .expect("day closed");
    for n in 0..61 {
        let date = format!("2025-{:02}-{:02}", 2 + n / 28, 1 + n % 28);
        st::create(
            &ctx,
            "ledger",
            "day_close",
            &st::rec(json!({ "date": date, "reopened": true })),
            &[],
        )
        .await
        .expect("reopened day");
    }
    let state = h
        .call(&a, "sb_ledger.close.get", json!({}))
        .await
        .expect("state");
    assert_eq!(state["lock_date"], "2025-01-01", "{state}");
    let open = h
        .call(&a, "sb_ledger.close.unlock", json!({}))
        .await
        .expect("unlock");
    assert_eq!(open["lock_date"], Value::Null, "{open}");
}

/// Approving several held entries is all or nothing: one that cannot be posted leaves the rest held.
#[tokio::test]
async fn approving_many_entries_is_one_unit() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("ledger-appr").await;
    let ctx = h.ctx(&owner);
    let books = basic_books(&ctx).await;
    let acct = h.member(&owner, "acct", &["ledger.accountant"]).await;
    h.call(
        &owner,
        "sb_setup.settings.save",
        json!({"section": "company", "value": {"name": "Gold Ltd", "legal_name": "", "tax_id": "",
               "phone": "", "address": "", "city": "", "approval_required": true}}),
    )
    .await
    .expect("switch on");
    let mut ids = Vec::new();
    for date in ["2026-03-12", "2026-03-10"] {
        let held = h
            .call(
                &acct,
                "sb_ledger.journal.post",
                json!({ "date": date, "memo": "held",
                    "lines": [line(books.account("cash"), 700, 0), line(books.account("sales"), 0, 700)] }),
            )
            .await
            .expect("held");
        ids.push(held["id"].as_str().expect("id").to_string());
    }
    h.call(&owner, "sb_ledger.close.day", json!({"date": "2026-03-11"}))
        .await
        .expect("day closed");
    let e = h
        .call(
            &owner,
            "sb_ledger.journal.approve",
            json!({ "entry_ids": ids }),
        )
        .await
        .expect_err("the second entry is on a closed day");
    assert_eq!(e.code, "period_closed", "{e}");
    let first = st::get(&ctx, "ledger", "journal_entry", ids[0].parse().expect("id"))
        .await
        .expect("entry");
    assert_eq!(st::str_of(&first, "state"), Some("draft"), "{first:?}");
}

/// Company setting `backdate_days`: a member may not date an entry further back than that; an
/// owner may, and an empty setting removes the limit.
#[tokio::test]
async fn members_cannot_post_further_back_than_the_company_allows() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("ledger-back").await;
    let books = basic_books(&h.ctx(&owner)).await;
    let cash = books.account("cash");
    let sales = books.account("sales");
    let acct = h.member(&owner, "acct", &["ledger.accountant"]).await;
    let limit = |days: Value| {
        json!({"section": "company", "value": {"name": "Gold", "legal_name": "", "tax_id": "",
               "phone": "", "address": "", "city": "", "backdate_days": days}})
    };
    let entry = |date: &str| json!({"date": date, "memo": "", "lines": [line(cash, 700, 0), line(sales, 0, 700)]});
    h.call(&owner, "sb_setup.settings.save", limit(json!(3)))
        .await
        .expect("limit");
    let err = h
        .call(&acct, "sb_ledger.journal.post", entry("2026-01-10"))
        .await
        .expect_err("too old for a member");
    assert_eq!(err.status.as_u16(), 422, "{err}");
    assert!(
        format!("{err}{err:?}").contains("ledger.date_too_old"),
        "{err}"
    );
    let today = sarbast_posting::clock::today(&h.ctx(&owner))
        .await
        .expect("today");
    h.call(&acct, "sb_ledger.journal.post", entry(&today))
        .await
        .expect("today is fine");
    h.call(&owner, "sb_ledger.journal.post", entry("2026-01-10"))
        .await
        .expect("owner");
    h.call(&owner, "sb_setup.settings.save", limit(json!(9999)))
        .await
        .expect_err("too many days");

    h.call(&owner, "sb_setup.settings.save", limit(Value::Null))
        .await
        .expect("no limit");
    h.call(&acct, "sb_ledger.journal.post", entry("2026-01-11"))
        .await
        .expect("no limit");
}

#[tokio::test]
async fn a_line_keeps_its_own_note_and_the_list_counts_the_lines() {
    let Some(h) = harness!() else { return };
    let a = h.actor("ledgernote").await;
    let books = basic_books(&h.ctx(&a)).await;
    let mut noted = line(books.account("cash"), 1000, 0);
    noted["memo"] = json!("from the drawer");
    let entry = |first: Value| {
        json!({ "date": "2026-03-10", "memo": "cash sale",
                "lines": [first, line(books.account("sales"), 0, 1000)] })
    };
    let posted = h
        .call(&a, "sb_ledger.journal.post", entry(noted.clone()))
        .await
        .expect("post");
    let got = h
        .call(
            &a,
            "sb_ledger.journal.get",
            json!({ "entry_id": posted["id"] }),
        )
        .await
        .expect("get");
    let notes: Vec<&str> = got["lines"]
        .as_array()
        .expect("lines")
        .iter()
        .map(|l| l["memo"].as_str().unwrap_or(""))
        .collect();
    assert!(notes.contains(&"from the drawer"), "{got}");
    assert!(notes.contains(&"cash sale"), "{got}");
    let docs = h
        .call(&a, "sb_ledger.document.list", json!({}))
        .await
        .expect("documents");
    assert_eq!(docs[0]["lines"], 2, "{docs}");

    noted["memo"] = json!("x".repeat(301));
    assert!(
        h.call(&a, "sb_ledger.journal.post", entry(noted))
            .await
            .is_err()
    );
}
