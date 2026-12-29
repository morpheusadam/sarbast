//! Money in the Sales & Inventory edition: paying across currencies, one amount over several
//! invoices, correcting a saved document, the expense list and the end of the day.

use sarbast_posting::records::{self, INVOICE};
use sarbast_posting::st;
use sarbast_testkit::Harness;
use sarbast_testkit::fixtures::{Books, basic_books};
use sarbast_testkit::harness;
use serde_json::{Value, json};
use uuid::Uuid;

struct Shop {
    books: Books,
    till: String,
    dollars: String,
    bank: String,
    customer: String,
}

async fn make(h: &Harness, app: &str, model: &str, v: Value) -> String {
    let r = st::create(&h.ctx(&h.admin), app, model, &st::rec(v), &[])
        .await
        .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
    st::id_of(&r).expect("id").to_string()
}

async fn shop(h: &Harness) -> Shop {
    let ctx = h.ctx(&h.admin);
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
    let account = |code: &str, kind: &str, unit: Uuid, key: &str| {
        json!({"code": code, "name": code, "kind": kind, "unit": unit.to_string(),
               "account": books.account(key).to_string()})
    };
    let till = make(
        h,
        "money",
        "cash_account",
        account("C1", "cash", books.iqd, "cash"),
    )
    .await;
    let dollars = make(
        h,
        "money",
        "cash_account",
        account("U1", "cash", books.usd, "cash"),
    )
    .await;
    let bank = make(
        h,
        "money",
        "cash_account",
        account("B1", "bank", books.iqd, "bank"),
    )
    .await;
    let customer = make(
        h,
        "party",
        "party",
        json!({"code": "C001", "name": "Customer One", "kind": "customer"}),
    )
    .await;
    Shop {
        books,
        till,
        dollars,
        bank,
        customer,
    }
}

async fn exec(h: &Harness, cap: &str, input: Value) -> Value {
    h.exec(&h.admin, cap, input)
        .await
        .unwrap_or_else(|e| panic!("{cap}: {e} {:?}", e.errors))
}

async fn sale(h: &Harness, s: &Shop, number: &str, date: &str, unit: Uuid, total: &str) -> String {
    let r = records::create(
        &h.ctx(&h.admin),
        &INVOICE,
        st::rec(json!({
            "kind": "sale", "number": number, "party": s.customer, "date": date,
            "unit": unit.to_string(), "total_minor": total, "paid_minor": "0", "state": "posted",
        })),
    )
    .await
    .expect("invoice");
    st::id_of(&r).expect("id").to_string()
}

async fn paid(h: &Harness, invoice: &str) -> i128 {
    let r = records::get(&h.ctx(&h.admin), &INVOICE, invoice.parse().expect("id"))
        .await
        .expect("invoice");
    st::minor_of(&r, "paid_minor")
}

async fn balance(h: &Harness, s: &Shop, key: &str, unit: Uuid) -> i128 {
    sarbast_money::common::ledger_balance(&h.ctx(&h.admin), s.books.account(key), unit)
        .await
        .expect("balance")
}

#[tokio::test]
async fn a_dinar_invoice_is_paid_in_dollars_and_the_residue_closes_it() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let inv = sale(&h, &s, "S-1", "2026-01-01", s.books.iqd, "100000").await;
    // $76.34 at 1310 is worth 100,005 dinars: the invoice is closed, the rest is a gain
    exec(
        &h,
        "sb_money.payment.record",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.dollars,
               "date": "2026-03-04", "amount_minor": "7634", "rate": "1310",
               "invoice_ids": [inv]}),
    )
    .await;
    assert_eq!(paid(&h, &inv).await, 100_000);
    assert_eq!(balance(&h, &s, "ar", s.books.iqd).await, -100_000);
    assert_eq!(balance(&h, &s, "cash", s.books.usd).await, 7_634);
}

#[tokio::test]
async fn a_dollar_invoice_is_paid_from_the_dinar_till() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let first = sale(&h, &s, "S-1", "2026-01-01", s.books.usd, "10000").await;
    exec(
        &h,
        "sb_money.payment.record",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
               "date": "2026-03-04", "amount_minor": "131000", "settle_rate": "1310",
               "invoice_ids": [first]}),
    )
    .await;
    assert_eq!(paid(&h, &first).await, 10_000);
    // the plain save works it out too, without being told the invoice's currency
    let second = sale(&h, &s, "S-2", "2026-01-02", s.books.usd, "10000").await;
    exec(
        &h,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
               "date": "2026-03-04", "amount_minor": "65500", "settle_rate": "1310",
               "invoice_id": second}),
    )
    .await;
    assert_eq!(paid(&h, &second).await, 5_000);
    assert_eq!(balance(&h, &s, "cash", s.books.iqd).await, 196_500);
    // a screen may tell how much of the invoice the amount pays; that is kept, not the rate's sum
    let third = sale(&h, &s, "S-3", "2026-01-03", s.books.usd, "10000").await;
    exec(
        &h,
        "sb_money.payment.record",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
               "date": "2026-03-04", "amount_minor": "65500", "settle_rate": "1310",
               "settle_minor": "5100", "invoice_ids": [third]}),
    )
    .await;
    assert_eq!(paid(&h, &third).await, 5_100);
}

#[tokio::test]
async fn one_cheque_settles_invoices_oldest_first_and_is_corrected_as_a_whole() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let newer = sale(&h, &s, "S-2", "2026-01-02", s.books.iqd, "2000").await;
    let older = sale(&h, &s, "S-1", "2026-01-01", s.books.iqd, "1000").await;
    let done = exec(
        &h,
        "sb_money.payment.record",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
               "method": "cheque", "cheque_number": "CH-1", "cheque_bank": "Test Bank",
               "cheque_due_date": "2026-04-01", "date": "2026-03-04", "amount_minor": "2500",
               "invoice_ids": [newer, older]}),
    )
    .await;
    assert_eq!(done["ids"].as_array().unwrap().len(), 2);
    assert_eq!(paid(&h, &older).await, 1_000);
    assert_eq!(paid(&h, &newer).await, 1_500);
    let cheques = exec(&h, "sb_money.cheque.list", json!({})).await;
    assert_eq!(cheques.as_array().unwrap().len(), 1, "one cheque");

    let page = exec(&h, "sb_money.payment.page", json!({"search": "S-2"})).await;
    assert_eq!(page["count"], 1);
    assert_eq!(page["rows"][0]["invoice_number"], "S-2");
    assert_eq!(page["rows"][0]["cheque_status"], "on_hand");
    assert_eq!(page["rows"][0]["batch_amount"]["minor"], "2500");

    // it was 500 in cash all along
    exec(
        &h,
        "sb_money.payment.record",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
               "date": "2026-03-04", "amount_minor": "500", "invoice_ids": [older, newer],
               "replaces": done["ids"][1]}),
    )
    .await;
    assert_eq!(paid(&h, &older).await, 500);
    assert_eq!(paid(&h, &newer).await, 0);
    assert_eq!(balance(&h, &s, "cash", s.books.iqd).await, 500);
    let cheques = exec(&h, "sb_money.cheque.list", json!({})).await;
    assert_eq!(cheques[0]["status"], "returned");
}

#[tokio::test]
async fn a_cash_to_bank_transfer_is_corrected_and_voided() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let mut v = json!({"from_account_id": s.till, "to_account_id": s.bank,
                       "amount_minor": "1000", "date": "2026-03-04"});
    let first = exec(&h, "sb_money.transfer.save", v.clone()).await;
    v["amount_minor"] = json!("400");
    v["replaces"] = first["id"].clone();
    let second = exec(&h, "sb_money.transfer.save", v).await;
    assert_eq!(balance(&h, &s, "bank", s.books.iqd).await, 400);
    exec(&h, "sb_money.transfer.void", json!({"id": second["id"]})).await;
    assert_eq!(balance(&h, &s, "bank", s.books.iqd).await, 0);
    assert_eq!(balance(&h, &s, "cash", s.books.iqd).await, 0);
}

#[tokio::test]
async fn expenses_are_listed_corrected_and_suggested_again_each_month() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let mut v = json!({"kind": "expense", "reason": "rent", "account_id": s.till,
                       "date": "2026-02-01", "amount_minor": "300", "receipt_no": "R-9",
                       "repeat": true});
    let first = exec(&h, "sb_money.expense.save", v.clone()).await;
    v["amount_minor"] = json!("350");
    v["replaces"] = first["id"].clone();
    exec(&h, "sb_money.expense.save", v).await;
    let page = exec(
        &h,
        "sb_money.expense.page",
        json!({"kind": "expense", "search": "R-9", "month_from": "2026-03-01"}),
    )
    .await;
    assert_eq!(page["count"], 1, "the corrected one is left out");
    assert_eq!(page["total"]["minor"], "350");
    assert_eq!(page["rows"][0]["receipt_no"], "R-9");
    assert_eq!(page["rows"][0]["cash_name"], "C1");
    assert_eq!(page["categories"][0]["count"], 1);
    assert_eq!(page["repeats"].as_array().unwrap().len(), 1);
    // nothing said: paid from a cash box means cash; what is said is kept
    assert_eq!(page["rows"][0]["method"], "cash");
    exec(
        &h,
        "sb_money.expense.save",
        json!({"kind": "expense", "reason": "paper", "account_id": s.bank,
               "date": "2026-02-02", "amount_minor": "10", "method": "cheque"}),
    )
    .await;
    let page = exec(&h, "sb_money.expense.page", json!({"search": "paper"})).await;
    assert_eq!(page["rows"][0]["method"], "cheque");
}

#[tokio::test]
async fn the_day_shows_what_each_drawer_should_hold() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    exec(
        &h,
        "sb_money.payment.record",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
               "amount_minor": "700"}),
    )
    .await;
    let day = exec(&h, "sb_money.cashcount.day", json!({})).await;
    let till = day["boxes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["account_id"] == json!(s.till))
        .expect("till");
    assert_eq!(till["received"]["minor"], "700");
    assert_eq!(till["expected"]["minor"], "700");
    assert_eq!(till["opening"]["minor"], "0");
}

/// The store takes at most 500 values in one `in` filter: the lists must go on working past that.
#[tokio::test]
async fn lists_name_more_parties_than_one_filter_takes() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let mut ids = Vec::new();
    for i in 0..501 {
        let id = make(
            &h,
            "party",
            "party",
            json!({"code": format!("P{i:04}"), "name": format!("Person {i}"), "kind": "customer"}),
        )
        .await;
        records::create(
            &h.ctx(&h.admin),
            &INVOICE,
            st::rec(json!({
                "kind": "sale", "number": format!("S-{i}"), "party": id, "date": "2026-02-01",
                "unit": s.books.iqd.to_string(), "total_minor": "10", "paid_minor": "0",
                "state": "posted",
            })),
        )
        .await
        .expect("invoice");
        ids.push(id.parse::<Uuid>().expect("id"));
    }
    let names = sarbast_money::common::party_names(&h.ctx(&h.admin), &ids)
        .await
        .expect("names");
    assert_eq!(names.len(), 501);
    let list = exec(&h, "sb_trade.invoice.list", json!({ "kind": "sale" })).await;
    let rows = list.as_array().expect("rows");
    assert_eq!(rows.len(), 501);
    assert!(rows.iter().all(|r| r["party_name"] != ""));
    // the next code and the duplicate check read the table, not a list of everybody
    let new = exec(
        &h,
        "sb_party.party.create",
        json!({"name": "One More", "kind": "customer"}),
    )
    .await;
    assert_eq!(new["code"], "C-0001");
    let second = exec(
        &h,
        "sb_party.party.create",
        json!({"name": "Another", "kind": "customer"}),
    )
    .await;
    assert_eq!(second["code"], "C-0002");
    let taken = h
        .exec(
            &h.admin,
            "sb_party.party.create",
            json!({"name": "person 7", "kind": "customer"}),
        )
        .await;
    assert!(taken.is_err(), "a name in use is refused whatever its case");
    // records stored without the folded search columns are still found
    let hit = exec(&h, "sb_party.party.search", json!({"q": "PERSON 500"})).await;
    assert_eq!(hit["items"][0]["name"], "Person 500");
    // the catalogue comes in the order of its codes
    let all = exec(&h, "sb_party.party.list", json!({ "kind": "all" })).await;
    let codes: Vec<&str> = all
        .as_array()
        .expect("parties")
        .iter()
        .filter_map(|p| p["code"].as_str())
        .collect();
    assert_eq!(codes.len(), 504);
    assert_eq!(codes.first(), Some(&"C-0001"));
    assert_eq!(codes.last(), Some(&"P0500"));
    let born = exec(&h, "sb_party.party.list", json!({ "born": true })).await;
    assert_eq!(born, json!([]));
    let suppliers = exec(&h, "sb_party.party.list", json!({ "kind": "supplier" })).await;
    let suppliers = suppliers.as_array().expect("suppliers");
    assert!(suppliers.len() < codes.len());
    assert!(suppliers.iter().all(|p| p["kind"] != "customer"));
    // the desk takes the newest documents without putting all of them in order first
    let desk = exec(&h, "sb_setup.home.desk", json!({})).await;
    let docs = exec(&h, "sb_ledger.document.list", json!({})).await;
    assert_eq!(
        desk["recent"].as_array().expect("recent").as_slice(),
        &docs.as_array().expect("documents")[..6]
    );
}

#[tokio::test]
async fn a_split_sum_is_voided_and_corrected_as_one() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let first = sale(&h, &s, "S-1", "2026-01-01", s.books.iqd, "1000").await;
    let second = sale(&h, &s, "S-2", "2026-01-02", s.books.iqd, "2000").await;
    let receipt = json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
                         "date": "2026-03-04", "amount_minor": "2500",
                         "invoice_ids": [first, second]});
    let done = exec(&h, "sb_money.payment.record", receipt.clone()).await;
    exec(&h, "sb_money.payment.void", json!({"id": done["ids"][1]})).await;
    assert_eq!(paid(&h, &first).await, 0);
    assert_eq!(paid(&h, &second).await, 0);
    assert_eq!(balance(&h, &s, "cash", s.books.iqd).await, 0);

    // one part taken back with its cancelled invoice: the rest is still corrected
    let done = exec(&h, "sb_money.payment.record", receipt).await;
    let one = json!({"id": done["ids"][1], "date": "2026-03-04"});
    sarbast_money::payments::void_part(&h.ctx(&h.admin), &one)
        .await
        .expect("part");
    let page = exec(&h, "sb_money.payment.page", json!({"search": "S-1"})).await;
    let row = page["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["status"] == "posted")
        .expect("posted part");
    assert_eq!(row["batch_amount"]["minor"], "1000");
    assert_eq!(row["settles"].as_array().unwrap().len(), 1);
    assert_eq!(row["settles"][0]["open"]["minor"], "1000");
    exec(
        &h,
        "sb_money.payment.record",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
               "date": "2026-03-04", "amount_minor": "700", "invoice_ids": [first],
               "replaces": done["ids"][0]}),
    )
    .await;
    assert_eq!(paid(&h, &first).await, 700);
    assert_eq!(balance(&h, &s, "cash", s.books.iqd).await, 700);
}

#[tokio::test]
async fn an_unchanged_correction_keeps_the_rates_and_the_day() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let inv = sale(&h, &s, "S-1", "2026-01-01", s.books.usd, "10000").await;
    let done = exec(
        &h,
        "sb_money.payment.record",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
               "date": "2026-03-04", "amount_minor": "65000", "settle_rate": "1300",
               "invoice_ids": [inv]}),
    )
    .await;
    let row = exec(&h, "sb_money.payment.page", json!({})).await["rows"][0].clone();
    assert_eq!(row["settle_rate"], "1300");
    assert_eq!(row["settles"][0]["open"]["minor"], "10000");
    exec(
        &h,
        "sb_money.payment.record",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
               "date": "2026-03-04", "amount_minor": "65000", "settle_rate": row["settle_rate"],
               "invoice_ids": [inv], "replaces": done["id"]}),
    )
    .await;
    assert_eq!(paid(&h, &inv).await, 5_000);
    assert_eq!(balance(&h, &s, "cash", s.books.iqd).await, 65_000);
    // the reversal is dated with the original, so that day nets out
    let page = exec(&h, "sb_money.payment.page", json!({"from": "2026-03-04"})).await;
    assert_eq!(page["totals"]["received"]["minor"], "65000");
    let dated = st::list_all(
        &h.ctx(&h.admin),
        "ledger",
        "journal_entry",
        Some(json!({ "source_kind": "reversal" })),
        &[],
    )
    .await
    .expect("reversals");
    assert_eq!(st::str_of(&dated[0], "date"), Some("2026-03-04"));
}

#[tokio::test]
async fn a_corrected_transfer_keeps_its_fee() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let mut v = json!({"from_account_id": s.till, "to_account_id": s.bank,
                       "amount_minor": "1000", "fee_minor": "20", "date": "2026-03-04"});
    let first = exec(&h, "sb_money.transfer.save", v.clone()).await;
    let row = exec(&h, "sb_money.payment.page", json!({})).await["rows"][0].clone();
    assert_eq!(row["fee_minor"], "20");
    v["fee_account_id"] = row["fee_account_id"].clone();
    v["replaces"] = first["id"].clone();
    exec(&h, "sb_money.transfer.save", v).await;
    assert_eq!(balance(&h, &s, "bank", s.books.iqd).await, 1_000);
    assert_eq!(balance(&h, &s, "cash", s.books.iqd).await, -1_020);
}

#[tokio::test]
async fn a_corrected_expense_keeps_its_file() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let mut v = json!({"kind": "expense", "reason": "rent", "account_id": s.till,
                       "date": "2026-02-01", "amount_minor": "300"});
    let first = exec(&h, "sb_money.expense.save", v.clone()).await;
    make(
        &h,
        "setup",
        "attachment_link",
        json!({"owner_kind": "journal", "owner_id": first["id"], "role": "receipt",
               "blob_sha256": "0".repeat(64)}),
    )
    .await;
    v["replaces"] = first["id"].clone();
    let second = exec(&h, "sb_money.expense.save", v).await;
    let links = st::list_all(
        &h.ctx(&h.admin),
        "setup",
        "attachment_link",
        Some(json!({ "owner_id": second["id"] })),
        &[],
    )
    .await
    .expect("links");
    assert_eq!(links.len(), 1);
}
