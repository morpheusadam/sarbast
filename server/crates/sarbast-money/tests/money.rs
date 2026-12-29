//! Money area: receipts, payments, transfers, cheques, bank reconciliation and the cash count,
//! all posted through `sarbast_posting` (needs the test database).

use sarbast_posting::records::{self, INVOICE};
use sarbast_posting::st;
use sarbast_testkit::fixtures::{Books, basic_books};
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use uuid::Uuid;

struct Setup {
    books: Books,
    cash: String,
    bank: String,
}

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
    st::id_of(&r).expect("id").to_string()
}

async fn setup(h: &Harness) -> Setup {
    let ctx = h.ctx(&h.admin);
    let books = basic_books(&ctx).await;
    let cash = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "C1", "name": "Till", "kind": "cash",
               "unit": books.iqd.to_string(), "account": books.account("cash").to_string()}),
    )
    .await;
    let bank = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "B1", "name": "Bank", "kind": "bank",
               "unit": books.iqd.to_string(), "account": books.account("bank").to_string()}),
    )
    .await;
    Setup { books, cash, bank }
}

async fn party(h: &Harness, code: &str, kind: &str) -> String {
    make(
        &h.ctx(&h.admin),
        "party",
        "party",
        json!({"code": code, "name": format!("Party {code}"), "kind": kind}),
    )
    .await
}

async fn exec(h: &Harness, a: &Actor, cap: &str, input: Value) -> Value {
    h.exec(a, cap, input)
        .await
        .unwrap_or_else(|e| panic!("{cap}: {e} {:?}", e.errors))
}

async fn err(h: &Harness, cap: &str, input: Value) -> sotun_types::Error {
    h.exec(&h.admin, cap, input)
        .await
        .expect_err("must be refused")
}

fn balance_of(accounts: &Value, id: &str) -> String {
    accounts
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["id"] == json!(id))
        .map(|a| a["balance"]["minor"].as_str().unwrap().to_string())
        .expect("account listed")
}

/// Ledger balance (debit minus credit) of a system account in IQD.
async fn ledger(h: &Harness, b: &Books, key: &str) -> i128 {
    let ctx = h.ctx(&h.admin);
    sarbast_money::common::ledger_balance(&ctx, b.account(key), b.iqd)
        .await
        .expect("balance")
}

/// F49: a payment may name a third-party destination account; the ledger legs stay on the party.
#[tokio::test]
async fn payment_keeps_an_optional_destination_account() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let supp = party(&h, "S049", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "payment", "party_id": supp, "account_id": s.cash,
               "date": "2026-03-02", "amount_minor": 40000,
               "destination_account": "IR55 0000", "destination_name": "Fatemeh Rahimi"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "ap").await, 40000);
    let list = exec(&h, &h.admin, "sb_money.payment.list", json!({})).await;
    assert_eq!(list[0]["destination_account"], json!("IR55 0000"));
    assert_eq!(list[0]["destination_name"], json!("Fatemeh Rahimi"));
}

#[tokio::test]
async fn receipt_and_payment_post_and_move_balances() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let supp = party(&h, "S001", "supplier").await;

    let r = exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": "150000", "method": "cash"}),
    )
    .await;
    assert!(!r["number"].as_str().unwrap().is_empty());
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "payment", "party_id": supp, "account_id": s.cash,
               "date": "2026-03-02", "amount_minor": 40000}),
    )
    .await;

    let accs = exec(&h, &h.admin, "sb_money.account.list", json!({})).await;
    assert_eq!(balance_of(&accs, &s.cash), "110000");
    assert_eq!(balance_of(&accs, &s.bank), "0");
    assert_eq!(ledger(&h, &s.books, "cash").await, 110000);
    assert_eq!(ledger(&h, &s.books, "ar").await, -150000);
    assert_eq!(ledger(&h, &s.books, "ap").await, 40000);

    let list = exec(&h, &h.admin, "sb_money.payment.list", json!({})).await;
    let rows = list.as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["kind"], json!("payment"), "newest first");
    assert_eq!(rows[1]["party_name"], json!("Party C001"));
    assert_eq!(rows[1]["status"], json!("posted"));
    assert_eq!(rows[1]["amount"], json!({"unit": "IQD", "minor": "150000"}));

    let only = exec(
        &h,
        &h.admin,
        "sb_money.payment.list",
        json!({"party_id": cust}),
    )
    .await;
    assert_eq!(only.as_array().unwrap().len(), 1);

    // void gives the money back
    let id = rows[1]["id"].as_str().unwrap();
    exec(
        &h,
        &h.admin,
        "sb_money.payment.void",
        json!({"reason": "wrong entry", "id": id, "date": "2026-03-05"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "cash").await, -40000);
    let e = err(
        &h,
        "sb_money.payment.void",
        json!({"reason": "wrong entry", "id": id}),
    )
    .await;
    assert_eq!(e.code.as_str(), "bad_transition");
}

#[tokio::test]
async fn expense_on_credit_and_party_transfer_move_party_balances() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let supp = party(&h, "S010", "supplier").await;
    let cust = party(&h, "C010", "customer").await;
    // an expense owed to a supplier: no box, the supplier is owed 60 000
    let e = exec(
        &h,
        &h.admin,
        "sb_money.expense.save",
        json!({"kind": "expense", "reason": "repairs", "party_id": supp,
               "date": "2026-03-03", "amount_minor": "60000"}),
    )
    .await;
    assert!(!e["number"].as_str().unwrap().is_empty());
    assert_eq!(ledger(&h, &s.books, "ap").await, -60000);
    assert_eq!(ledger(&h, &s.books, "cash").await, 0);
    // the customer pays the supplier through us
    exec(
        &h,
        &h.admin,
        "sb_money.party.transfer",
        json!({"from_party_id": cust, "to_party_id": supp, "date": "2026-03-04",
               "amount_minor": "25000", "reason": "hawale"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "ap").await, -35000);
    assert_eq!(ledger(&h, &s.books, "ar").await, -25000);
    let same = err(
        &h,
        "sb_money.party.transfer",
        json!({"from_party_id": cust, "to_party_id": cust, "date": "2026-03-04", "amount_minor": "1"}),
    )
    .await;
    assert_eq!(same.code.as_str(), "validation");
}

/// A dollar debt paid in base money at the document rate: the party's dollars go to zero, the
/// difference against the carried cost is booked to FX gain/loss, and nothing is left in base.
#[tokio::test]
async fn dollar_debt_paid_in_base_clears_in_dollars_with_an_fx_difference() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    let supp = party(&h, "S021", "supplier").await;
    // 100.00 USD owed, carried at 60,000 base (600 per dollar)
    exec(
        &h,
        &h.admin,
        "sb_money.expense.save",
        json!({"kind": "expense", "reason": "rent", "party_id": supp, "unit": "USD",
               "date": "2026-03-03", "amount_minor": "10000", "base_minor": "60000"}),
    )
    .await;
    // paid 61,000 base at 610 per dollar -> the whole 100.00 USD is settled, loss 1,000
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "payment", "party_id": supp, "account_id": s.cash,
               "date": "2026-03-04", "amount_minor": "61000",
               "settle_unit": "USD", "settle_rate": "610"}),
    )
    .await;
    let usd = sarbast_money::common::ledger_balance(&ctx, s.books.account("ap"), s.books.usd)
        .await
        .expect("usd");
    assert_eq!(usd, 0, "the dollar debt is cleared");
    assert_eq!(
        ledger(&h, &s.books, "ap").await,
        0,
        "nothing in base either"
    );
    let basis =
        sarbast_money::common::ledger_base_balance(&ctx, s.books.account("ap"), s.books.usd)
            .await
            .expect("basis");
    assert_eq!(basis, 0, "the carried cost is cleared");
    let fx =
        sarbast_money::common::ledger_balance(&ctx, s.books.account("fx_gain_loss"), s.books.iqd)
            .await
            .expect("fx");
    assert_eq!(fx, 1_000, "paying above the carried cost is a loss (debit)");
    // an unknown settle currency is refused, never guessed
    let e = err(
        &h,
        "sb_money.payment.save",
        json!({"kind": "payment", "party_id": supp, "account_id": s.cash,
               "date": "2026-03-05", "amount_minor": "100", "settle_unit": "USD"}),
    )
    .await;
    assert_eq!(e.code, "rate_missing", "{e}");
}

/// The typed base amount may be above what the party owes (even nothing at all): the party is
/// credited with exactly that amount and the difference to the money's value is an exchange loss.
#[tokio::test]
async fn dollars_received_settle_a_typed_base_amount_above_the_balance() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    let cust = party(&h, "C022", "customer").await;
    let usd_box = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "U1", "name": "Dollar box", "kind": "cash",
               "unit": s.books.usd.to_string(), "account": s.books.account("cash").to_string()}),
    )
    .await;
    // 100.00 USD worth 61,000 taken as 70,000, twice: first with no balance, then above one
    for (n, fx) in [(1, 9_000), (2, 18_000)] {
        exec(
            &h,
            &h.admin,
            "sb_money.payment.save",
            json!({"kind": "receipt", "party_id": cust, "account_id": usd_box,
                   "date": "2026-03-04", "amount_minor": "10000", "base_minor": "61000",
                   "settle_unit": "IQD", "settle_minor": "70000"}),
        )
        .await;
        assert_eq!(ledger(&h, &s.books, "ar").await, -70_000 * n);
        assert_eq!(ledger(&h, &s.books, "fx_gain_loss").await, fx);
    }
}

/// A count of a dollar box, and a count with no party at all, post a difference to cash over/short.
#[tokio::test]
async fn cash_count_difference_posts_without_a_party() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    exec(
        &h,
        &h.admin,
        "sb_money.cashcount.save",
        json!({"account_id": s.cash, "counted_minor": "500", "date": "2026-03-06"}),
    )
    .await;
    let os = sarbast_money::common::ledger_balance(
        &ctx,
        s.books.account("cash_over_short"),
        s.books.iqd,
    )
    .await
    .expect("os");
    assert_eq!(os, -500, "an overage is a credit to over/short");
}

/// F43: an expense on credit can be owed in a foreign currency: the supplier's leg is in that unit
/// (the dollars owed), the base value rides on it from a typed base or the rate table.
#[tokio::test]
async fn expense_on_credit_can_be_owed_in_dollars() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    let supp = party(&h, "S020", "supplier").await;
    // 600.00 USD owed, the base value typed
    exec(
        &h,
        &h.admin,
        "sb_money.expense.save",
        json!({"kind": "expense", "reason": "rent", "party_id": supp, "unit": "USD",
               "date": "2026-03-03", "amount_minor": "60000", "base_minor": "780000"}),
    )
    .await;
    let usd = sarbast_money::common::ledger_balance(&ctx, s.books.account("ap"), s.books.usd)
        .await
        .expect("usd");
    assert_eq!(usd, -60_000, "owed in dollars");
    assert_eq!(ledger(&h, &s.books, "ap").await, 0, "nothing owed in base");
    let base = sarbast_money::common::ledger_base_balance(&ctx, s.books.account("ap"), s.books.usd)
        .await
        .expect("base");
    assert_eq!(base, -780_000);
    // no typed base and no rate on the date: refused, never a silent 1:1
    let e = err(
        &h,
        "sb_money.expense.save",
        json!({"kind": "expense", "reason": "rent", "party_id": supp, "unit": "USD",
               "date": "2026-03-04", "amount_minor": "100"}),
    )
    .await;
    assert_eq!(e.code, "rate_missing", "{e}");
    // an unknown currency is a field error
    let e = err(
        &h,
        "sb_money.expense.save",
        json!({"kind": "expense", "reason": "rent", "party_id": supp, "unit": "ZZZ",
               "date": "2026-03-04", "amount_minor": "100"}),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation");
}

#[tokio::test]
async fn save_rejects_a_bad_value_date() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let e = err(
        &h,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash, "amount_minor": "5",
               "value_date": "tomorrow"}),
    )
    .await;
    assert_eq!(e.errors[0].path, "value_date");
}

#[tokio::test]
async fn save_validates_input() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let e = err(
        &h,
        "sb_money.payment.save",
        json!({"kind": "receipt", "account_id": s.cash, "amount_minor": "10"}),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation");
    assert_eq!(e.errors[0].path, "party_id");
    let e = err(
        &h,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash, "amount_minor": "0"}),
    )
    .await;
    assert_eq!(e.errors[0].path, "amount");
    let e = err(
        &h,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": Uuid::new_v4().to_string(),
               "amount_minor": "5"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "money.account_required");
    let e = err(
        &h,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash, "amount_minor": "5",
               "date": "2025-06-01"}),
    )
    .await;
    assert_eq!(e.code.as_str(), "period_closed");
    // nothing was left behind by the refused posting
    let list = exec(&h, &h.admin, "sb_money.payment.list", json!({})).await;
    assert_eq!(list.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn transfer_reading_refuses_assigning_more_than_the_request() {
    let Some(h) = harness!() else { return };
    let _s = setup(&h).await;
    let creditor = party(&h, "C100", "supplier").await;
    let payer = party(&h, "C101", "customer").await;
    let req = exec(
        &h,
        &h.admin,
        "sb_money.transfer_read.create",
        json!({"party_id": creditor, "amount_minor": "1000", "account_ref": "IR00", "date": "2026-03-01"}),
    )
    .await;
    let rid = req["id"].as_str().unwrap().to_string();
    let e = err(
        &h,
        "sb_money.transfer_read.assign",
        json!({"request_id": rid, "party_id": payer, "amount_minor": "1001", "date": "2026-03-01"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "over_allocation");
    exec(
        &h,
        &h.admin,
        "sb_money.transfer_read.assign",
        json!({"request_id": rid, "party_id": payer, "amount_minor": "1000", "date": "2026-03-01"}),
    )
    .await;
    let e = err(
        &h,
        "sb_money.transfer_read.assign",
        json!({"request_id": rid, "party_id": payer, "amount_minor": "1", "date": "2026-03-01"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "over_allocation");
}

#[tokio::test]
async fn receipt_settles_an_invoice_and_refuses_over_allocation() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let ctx = h.ctx(&h.admin);
    let inv = records::create(
        &ctx,
        &INVOICE,
        st::rec(json!({"kind": "sale", "party": cust, "date": "2026-02-01",
                       "unit": s.books.iqd.to_string(), "state": "posted",
                       "total_minor": "100000"})),
    )
    .await
    .expect("invoice");
    let inv_id = st::id_of(&inv).unwrap().to_string();

    let e = err(
        &h,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": "100001", "invoice_id": inv_id}),
    )
    .await;
    assert_eq!(e.code.as_str(), "over_allocation");

    let e = err(
        &h,
        "sb_money.payment.save",
        json!({"kind": "payment", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": "10", "invoice_id": inv_id}),
    )
    .await;
    assert_eq!(e.errors[0].code, "money.invoice_kind");

    let r = exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.bank,
               "date": "2026-03-01", "amount_minor": "60000", "invoice_id": inv_id}),
    )
    .await;
    let inv = records::get(&ctx, &INVOICE, st::id_of(&inv).unwrap())
        .await
        .unwrap();
    assert_eq!(st::minor_of(&inv, "paid_minor"), 60000);

    exec(
        &h,
        &h.admin,
        "sb_money.payment.void",
        json!({"reason": "wrong entry", "id": r["id"], "date": "2026-03-02"}),
    )
    .await;
    let inv = records::get(&ctx, &INVOICE, st::id_of(&inv).unwrap())
        .await
        .unwrap();
    assert_eq!(st::minor_of(&inv, "paid_minor"), 0);
}

#[tokio::test]
async fn transfer_moves_money_between_accounts() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": "90000"}),
    )
    .await;
    let t = exec(
        &h,
        &h.admin,
        "sb_money.transfer.save",
        json!({"from_account_id": s.cash, "to_account_id": s.bank,
               "date": "2026-03-02", "amount_minor": "30000", "memo": "deposit"}),
    )
    .await;
    let accs = exec(&h, &h.admin, "sb_money.account.list", json!({})).await;
    assert_eq!(balance_of(&accs, &s.cash), "60000");
    assert_eq!(balance_of(&accs, &s.bank), "30000");
    let list = exec(
        &h,
        &h.admin,
        "sb_money.payment.list",
        json!({"account_id": s.bank}),
    )
    .await;
    let rows = list.as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["kind"], json!("transfer"));
    assert_eq!(rows[0]["account_name"], json!("Till → Bank"));

    let e = err(
        &h,
        "sb_money.transfer.save",
        json!({"from_account_id": s.cash, "to_account_id": s.cash, "amount_minor": "1"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "money.same_account");

    exec(
        &h,
        &h.admin,
        "sb_money.transfer.void",
        json!({"reason": "wrong entry", "id": t["id"], "date": "2026-03-03"}),
    )
    .await;
    let accs = exec(&h, &h.admin, "sb_money.account.list", json!({})).await;
    assert_eq!(balance_of(&accs, &s.bank), "0");
}

#[tokio::test]
async fn bounced_cheque_voids_its_receipt() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.bank,
               "date": "2026-03-01", "amount_minor": "70000", "method": "cheque",
               "cheque_number": "CH-9", "cheque_bank": "Rafidain",
               "cheque_due_date": "2026-04-01", "cheque_date": "2026-02-20",
               "cheque_note": "post-dated"}),
    )
    .await;
    // a document that holds a cheque is not voided directly: the cheque must bounce
    let docs = exec(&h, &h.admin, "sb_money.payment.list", json!({})).await;
    let e = err(
        &h,
        "sb_money.payment.void",
        json!({"reason": "wrong entry", "id": docs[0]["id"]}),
    )
    .await;
    assert_eq!(e.code, "bad_transition", "{e}");
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    let c = &list.as_array().unwrap()[0];
    assert_eq!(c["number"], json!("CH-9"));
    assert_eq!(c["status"], json!("on_hand"));
    assert_eq!(c["direction"], json!("received"));
    assert_eq!(c["due_date"], json!("2026-04-01"));
    assert_eq!(c["received_date"], json!("2026-03-01"));
    assert_eq!(c["written_date"], json!("2026-02-20"));
    assert_eq!(c["note"], json!("post-dated"));
    let id = c["id"].as_str().unwrap().to_string();

    let e = err(
        &h,
        "sb_money.cheque.set_status",
        json!({"id": id, "status": "cleared"}),
    )
    .await;
    assert_eq!(e.code.as_str(), "bad_transition");

    exec(
        &h,
        &h.admin,
        "sb_money.cheque.set_status",
        json!({"id": id, "status": "deposited"}),
    )
    .await;
    // deposited is not collected yet: the cheque still waits in cheques on hand
    assert_eq!(ledger(&h, &s.books, "bank").await, 0);
    exec(
        &h,
        &h.admin,
        "sb_money.cheque.set_status",
        json!({"id": id, "status": "bounced"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "bank").await, 0);
    assert_eq!(ledger(&h, &s.books, "ar").await, 0);
    let pays = exec(&h, &h.admin, "sb_money.payment.list", json!({})).await;
    assert_eq!(pays[0]["status"], json!("void"));
    // a bounced cheque can still be handed back to whoever gave it; nothing posts twice
    exec(
        &h,
        &h.admin,
        "sb_money.cheque.set_status",
        json!({"id": id, "status": "returned"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    assert_eq!(list.as_array().unwrap()[0]["status"], json!("returned"));
    assert_eq!(ledger(&h, &s.books, "ar").await, 0);
}

#[tokio::test]
async fn cheques_reach_the_bank_only_when_collected_or_paid() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let supp = party(&h, "S001", "supplier").await;
    let status = |id: String, to: &'static str| {
        let h = &h;
        async move {
            exec(
                h,
                &h.admin,
                "sb_money.cheque.set_status",
                json!({"id": id, "status": to, "date": "2026-03-10"}),
            )
            .await;
        }
    };
    let cheque = |n: &'static str| {
        let h = &h;
        async move {
            let list = exec(h, &h.admin, "sb_money.cheque.list", json!({})).await;
            let c = list
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["number"] == json!(n))
                .cloned();
            c.expect("cheque")["id"].as_str().unwrap().to_string()
        }
    };
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.bank,
               "date": "2026-03-01", "amount_minor": "70000", "method": "cheque",
               "cheque_number": "CH-1", "cheque_due_date": "2026-03-10"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "bank").await, 0);
    assert_eq!(ledger(&h, &s.books, "ar").await, -70000);
    status(cheque("CH-1").await, "deposited").await;
    assert_eq!(ledger(&h, &s.books, "bank").await, 0);
    status(cheque("CH-1").await, "cleared").await;
    assert_eq!(ledger(&h, &s.books, "bank").await, 70000);
    // an issued cheque leaves the bank when the bank pays it
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "payment", "party_id": supp, "account_id": s.bank,
               "date": "2026-03-02", "amount_minor": "30000", "method": "cheque",
               "cheque_number": "CH-2", "cheque_due_date": "2026-03-10"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "bank").await, 70000);
    assert_eq!(ledger(&h, &s.books, "ap").await, 30000);
    status(cheque("CH-2").await, "paid").await;
    assert_eq!(ledger(&h, &s.books, "bank").await, 40000);
    // a cheque handed back to its owner takes the receipt back
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.bank,
               "date": "2026-03-03", "amount_minor": "50000", "method": "cheque",
               "cheque_number": "CH-3", "cheque_due_date": "2026-03-10"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "ar").await, -120000);
    status(cheque("CH-3").await, "returned").await;
    assert_eq!(ledger(&h, &s.books, "ar").await, -70000);
    assert_eq!(ledger(&h, &s.books, "bank").await, 40000);
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    let c = list
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["number"] == json!("CH-3"))
        .unwrap();
    assert_eq!(c["status"], json!("returned"));
}
#[tokio::test]
async fn endorsed_cheque_pays_a_third_party_and_bounces_back() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let supp = party(&h, "S001", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.bank,
               "date": "2026-03-01", "amount_minor": "70000", "method": "cheque",
               "cheque_number": "CH-7", "cheque_due_date": "2026-04-01"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    let id = list[0]["id"].as_str().unwrap().to_string();

    let e = err(
        &h,
        "sb_money.cheque.endorse",
        json!({"id": id, "party_id": cust, "date": "2026-03-02"}),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation");

    exec(
        &h,
        &h.admin,
        "sb_money.cheque.endorse",
        json!({"id": id, "party_id": supp, "date": "2026-03-02"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["status"], json!("endorsed"));
    assert_eq!(list[0]["endorsed_to"], json!("Party S001"));
    assert_eq!(ledger(&h, &s.books, "bank").await, 0);
    assert_eq!(ledger(&h, &s.books, "ap").await, 70000);

    // neither document of the cheque is voided directly
    let docs = exec(&h, &h.admin, "sb_money.payment.list", json!({})).await;
    for d in docs.as_array().unwrap() {
        let e = err(
            &h,
            "sb_money.payment.void",
            json!({"reason": "wrong entry", "id": d["id"]}),
        )
        .await;
        assert_eq!(e.code, "bad_transition", "{e}");
    }

    exec(
        &h,
        &h.admin,
        "sb_money.cheque.set_status",
        json!({"id": id, "status": "bounced"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "ar").await, 0);
    assert_eq!(ledger(&h, &s.books, "ap").await, 0);
    assert_eq!(ledger(&h, &s.books, "bank").await, 0);
}

/// A held foreign cheque is endorsed after the rate moved: the shop passes it on at the value it
/// came in at, every other edition values it at the rate of the day, as before.
#[tokio::test]
async fn endorsed_foreign_cheque_keeps_its_booked_value_in_the_shop_only() {
    for (edition, base) in [("gold", 150_000_i128), ("inventory", 130_000)] {
        let Some(h) = harness!() else { return };
        let s = setup(&h).await;
        let ctx = h.ctx(&h.admin);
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
            &st::rec(json!({ "edition_profile": edition })),
            &[],
        )
        .await
        .expect("edition");
        let dollars = make(
            &ctx,
            "money",
            "cash_account",
            json!({"code": "B2", "name": "Dollar bank", "kind": "bank",
                   "unit": s.books.usd.to_string(), "account": s.books.account("bank").to_string()}),
        )
        .await;
        let cust = party(&h, "C001", "customer").await;
        let supp = party(&h, "S001", "supplier").await;
        for (date, rate) in [("2026-03-01", "1300"), ("2026-03-10", "1500")] {
            exec(
                &h,
                &h.admin,
                "sb_money.rate.set",
                json!({"code": "USD", "rate": rate, "date": date}),
            )
            .await;
        }
        exec(
            &h,
            &h.admin,
            "sb_money.payment.save",
            json!({"kind": "receipt", "party_id": cust, "account_id": dollars,
                   "date": "2026-03-01", "amount_minor": "10000", "method": "cheque",
                   "cheque_number": "CH-8", "cheque_due_date": "2026-04-01"}),
        )
        .await;
        let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
        exec(
            &h,
            &h.admin,
            "sb_money.cheque.endorse",
            json!({"id": list[0]["id"], "party_id": supp, "date": "2026-03-10"}),
        )
        .await;
        let cheque = st::list(&ctx, "money", "cheque", None, &[], 1)
            .await
            .expect("cheque")
            .remove(0);
        assert!(st::bool_of(&cheque, "held"), "{edition}: held cheque");
        let paid = st::uuid_of(&cheque, "endorse_payment").expect("endorse payment");
        let paid = records::get(&ctx, &sarbast_posting::records::PAYMENT, paid)
            .await
            .expect("payment");
        assert_eq!(st::minor_of(&paid, "base_minor"), base, "{edition}");
    }
}

#[tokio::test]
async fn bank_reconciliation_matches_lines() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.bank,
               "date": "2026-03-01", "amount_minor": "25000"}),
    )
    .await;
    let ctx = h.ctx(&h.admin);
    let line = make(
        &ctx,
        "money",
        "statement_line",
        json!({"cash_account": s.bank, "date": "2026-03-02", "memo": "credit",
               "amount_minor": "25000"}),
    )
    .await;
    let rec = exec(
        &h,
        &h.admin,
        "sb_money.bankrec.get",
        json!({"account_id": s.bank}),
    )
    .await;
    assert_eq!(rec["book_balance"]["minor"], json!("25000"));
    assert_eq!(rec["statement_balance"]["minor"], json!("25000"));
    let book_id = rec["book"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(rec["statement"][0]["match_id"], Value::Null);

    exec(
        &h,
        &h.admin,
        "sb_money.bankrec.match",
        json!({"statement_id": line, "book_id": book_id}),
    )
    .await;
    let rec = exec(
        &h,
        &h.admin,
        "sb_money.bankrec.get",
        json!({"account_id": s.bank}),
    )
    .await;
    assert_eq!(rec["statement"][0]["match_id"], json!(book_id));
    assert_eq!(rec["book"][0]["match_id"], json!(line));

    // a ledger line of another account is refused
    let other = exec(
        &h,
        &h.admin,
        "sb_money.bankrec.get",
        json!({"account_id": s.cash}),
    )
    .await;
    assert!(other["book"].as_array().unwrap().is_empty());
    let e = err(
        &h,
        "sb_money.bankrec.match",
        json!({"statement_id": line, "book_id": Uuid::new_v4().to_string()}),
    )
    .await;
    assert_eq!(e.errors[0].code, "money.book_line");

    exec(
        &h,
        &h.admin,
        "sb_money.bankrec.match",
        json!({"statement_id": line, "book_id": null}),
    )
    .await;
    let rec = exec(
        &h,
        &h.admin,
        "sb_money.bankrec.get",
        json!({"account_id": s.bank}),
    )
    .await;
    assert_eq!(rec["statement"][0]["match_id"], Value::Null);
}

#[tokio::test]
async fn cash_count_posts_the_difference() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": "50000"}),
    )
    .await;
    let setup = exec(&h, &h.admin, "sb_money.cashcount.setup", json!({})).await;
    assert_eq!(setup["account_id"], json!(s.cash));
    assert_eq!(setup["expected"]["minor"], json!("50000"));
    assert!(!setup["denominations"].as_array().unwrap().is_empty());

    exec(
        &h,
        &h.admin,
        "sb_money.cashcount.save",
        json!({"counted_minor": "49000", "note": "short", "date": "2026-03-02"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "cash").await, 49000);
    assert_eq!(ledger(&h, &s.books, "cash_over_short").await, 1000);

    exec(
        &h,
        &h.admin,
        "sb_money.cashcount.save",
        json!({"counted_minor": "49000", "note": "", "date": "2026-03-03"}),
    )
    .await;
    assert_eq!(
        ledger(&h, &s.books, "cash").await,
        49000,
        "no difference, no entry"
    );
}

#[tokio::test]
async fn http_cannot_write_payments_and_viewer_cannot_save() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let e = h
        .create(&h.admin, "money", "payment", json!({"kind": "receipt"}))
        .await
        .expect_err("direct create refused");
    assert_eq!(e.status.as_u16(), 403, "{e}");

    let viewer = h.as_role("money.viewer").await;
    let accs = h
        .call(&viewer, "sb_money.account.list", json!({}))
        .await
        .expect("viewer reads");
    assert_eq!(accs.as_array().unwrap().len(), 2);
    let e = h
        .call(
            &viewer,
            "sb_money.payment.save",
            json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
                   "amount_minor": "5"}),
        )
        .await
        .expect_err("viewer cannot save");
    assert_eq!(e.status.as_u16(), 403, "{e}");

    let manager = h.as_role("money.manager").await;
    h.call(
        &manager,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": "5"}),
    )
    .await
    .expect("manager saves");
}

#[tokio::test]
async fn cash_accounts_are_added_edited_and_hidden() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let a = h.admin.clone();
    let list = |all: bool| json!({ "all": all });

    let id = exec(
        &h,
        &a,
        "sb_money.account.save",
        json!({ "name": "Second bank", "kind": "bank", "account_no": "IQ-7" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let rows = exec(&h, &a, "sb_money.account.list", list(false)).await;
    assert_eq!(balance_of(&rows, &id), "0");

    exec(
        &h,
        &a,
        "sb_money.account.save",
        json!({ "id": id, "name": "Old bank", "active": false }),
    )
    .await;
    let shown = exec(&h, &a, "sb_money.account.list", list(false)).await;
    assert!(
        !shown
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["id"] == json!(id))
    );
    let all = exec(&h, &a, "sb_money.account.list", list(true)).await;
    let row = all
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == json!(id))
        .expect("hidden account listed with all");
    assert_eq!(row["name"], "Old bank");
    assert_eq!(row["active"], false);

    // money in an account keeps it visible
    exec(
        &h,
        &a,
        "sb_money.transfer.save",
        json!({ "from_account_id": s.cash, "to_account_id": s.bank,
                "amount_minor": "500", "date": "2026-03-10" }),
    )
    .await;
    let e = err(
        &h,
        "sb_money.account.save",
        json!({ "id": s.bank, "name": "Bank", "active": false }),
    )
    .await;
    assert_eq!(e.errors[0].code, "account.has_balance", "{e}");
}

#[tokio::test]
async fn only_an_account_nothing_ever_named_is_deleted() {
    let Some(h) = harness!() else {
        return;
    };
    let s = setup(&h).await;
    let a = h.admin.clone();
    let add = |name: &str| json!({ "name": name, "kind": "bank" });
    let id_in = |v: Value| v["id"].as_str().unwrap().to_string();
    let spare = id_in(exec(&h, &a, "sb_money.account.save", add("Spare")).await);
    let used = id_in(exec(&h, &a, "sb_money.account.save", add("Used")).await);
    exec(
        &h,
        &a,
        "sb_money.transfer.save",
        json!({ "from_account_id": s.cash, "to_account_id": used,
                "amount_minor": "500", "date": "2026-03-10" }),
    )
    .await;

    let e = err(&h, "sb_money.account.delete", json!({ "id": used })).await;
    assert_eq!(e.errors[0].code, "account.used", "{e}");

    exec(&h, &a, "sb_money.account.delete", json!({ "id": spare })).await;
    let all = exec(&h, &a, "sb_money.account.list", json!({ "all": true })).await;
    assert!(
        !all.as_array()
            .unwrap()
            .iter()
            .any(|r| r["id"] == json!(spare))
    );
    // its chart code is free again for the next one
    exec(&h, &a, "sb_money.account.save", add("Next")).await;
}

/// A posted sale of `total` to `party`, as the trade area leaves it.
async fn sale(h: &Harness, s: &Setup, party: &str, total: i64) -> String {
    let ctx = h.ctx(&h.admin);
    let r = records::create(
        &ctx,
        &INVOICE,
        st::rec(json!({
            "kind": "sale", "number": "S-1", "party": party, "date": "2026-01-01",
            "unit": s.books.iqd.to_string(), "total_minor": total.to_string(),
            "paid_minor": "0", "state": "posted"
        })),
    )
    .await
    .expect("sale");
    st::id_of(&r).expect("id").to_string()
}

async fn paid(h: &Harness, id: &str) -> i128 {
    let ctx = h.ctx(&h.admin);
    let r = records::get(&ctx, &INVOICE, Uuid::parse_str(id).unwrap())
        .await
        .expect("invoice");
    st::minor_of(&r, "paid_minor")
}

#[tokio::test]
async fn instalments_settle_the_invoice_with_interest_and_late_fee() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let inv = sale(&h, &s, &cust, 100_000).await;
    let a = h.admin.clone();

    // 3 parts, 6 % flat interest, 0.1 % late per day
    exec(
        &h,
        &a,
        "sb_money.instalment.create",
        json!({ "invoice_id": inv, "count": 3, "date": "2026-01-01",
                "interest_bp": 600, "late_bp": 10 }),
    )
    .await;
    let e = err(
        &h,
        "sb_money.instalment.create",
        json!({ "invoice_id": inv, "count": 2 }),
    )
    .await;
    assert_eq!(e.errors[0].code, "money.plan_exists", "{e}");

    let plans = exec(
        &h,
        &a,
        "sb_money.instalment.list",
        json!({ "date": "2026-02-10" }),
    )
    .await;
    let lines = plans[0]["lines"].as_array().unwrap().clone();
    assert_eq!(lines.len(), 3);
    assert_eq!(lines[0]["due_date"], "2026-01-31");
    assert_eq!(lines[2]["amount"]["minor"], "35334");
    // 10 days late: 33333 + 2000 interest + 1 % of 35333
    assert_eq!(lines[0]["overdue_days"], 10);
    assert_eq!(lines[0]["payable"]["minor"], "35686");

    let first = lines[0]["id"].as_str().unwrap().to_string();
    let got = exec(
        &h,
        &a,
        "sb_money.instalment.pay",
        json!({ "id": first, "account_id": s.cash, "date": "2026-02-10" }),
    )
    .await;
    assert_eq!(paid(&h, &inv).await, 33_333);
    assert_eq!(ledger(&h, &s.books, "cash").await, 35_686);
    // the party owes nothing more for the charges: only the principal left the receivable
    assert_eq!(ledger(&h, &s.books, "ar").await, -33_333);

    exec(
        &h,
        &a,
        "sb_money.payment.void",
        json!({ "reason": "wrong entry", "id": got["id"], "date": "2026-02-11" }),
    )
    .await;
    assert_eq!(paid(&h, &inv).await, 0);
    assert_eq!(ledger(&h, &s.books, "ar").await, 0);
    assert_eq!(ledger(&h, &s.books, "cash").await, 0);

    // early with a discount at settlement
    exec(
        &h,
        &a,
        "sb_money.instalment.pay",
        json!({ "id": first, "account_id": s.cash, "date": "2026-01-05",
                "discount_minor": "333" }),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "cash").await, 35_000);
    assert_eq!(paid(&h, &inv).await, 33_333);
    let e = err(
        &h,
        "sb_money.instalment.cancel",
        json!({ "id": plans[0]["id"] }),
    )
    .await;
    assert_eq!(e.code.as_str(), "bad_transition", "{e}");
}

#[tokio::test]
async fn currency_exchange_posts_at_average_cost() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    let dollars = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D1", "name": "Dollar till", "kind": "cash",
               "unit": s.books.usd.to_string(), "account": s.books.account("cash").to_string()}),
    )
    .await;
    let cust = party(&h, "C001", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": "900000"}),
    )
    .await;

    let e = err(
        &h,
        "sb_money.transfer.save",
        json!({"from_account_id": s.cash, "to_account_id": dollars, "amount_minor": "600000"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "money.to_amount_required");

    // buy 400.00 USD for 600000 IQD, then sell 100.00 above and 100.00 below cost
    let swap = async |from: &str, to: &str, amount: &str, got: &str| {
        exec(
            &h,
            &h.admin,
            "sb_money.transfer.save",
            json!({"from_account_id": from, "to_account_id": to, "date": "2026-03-02",
                   "amount_minor": amount, "to_amount_minor": got}),
        )
        .await
    };
    swap(&s.cash, &dollars, "600000", "40000").await;
    swap(&dollars, &s.cash, "10000", "160000").await;
    assert_eq!(ledger(&h, &s.books, "fx_gain_loss").await, -10000);
    let loss = swap(&dollars, &s.cash, "10000", "140000").await;
    assert_eq!(ledger(&h, &s.books, "fx_gain_loss").await, 0);

    let accs = exec(&h, &h.admin, "sb_money.account.list", json!({})).await;
    assert_eq!(balance_of(&accs, &dollars), "20000");
    assert_eq!(balance_of(&accs, &s.cash), "600000");

    let pos = exec(&h, &h.admin, "sb_money.exchange.position", json!({})).await;
    assert_eq!(
        pos["positions"][0]["held"],
        json!({"unit": "USD", "minor": "20000"})
    );
    assert_eq!(
        pos["positions"][0]["cost"],
        json!({"unit": "IQD", "minor": "300000"})
    );
    assert_eq!(
        pos["positions"][0]["rate"],
        json!({"unit": "IQD", "minor": "1500"})
    );
    assert_eq!(pos["realised"], json!({"unit": "IQD", "minor": "0"}));

    let list = exec(
        &h,
        &h.admin,
        "sb_money.payment.list",
        json!({"account_id": dollars}),
    )
    .await;
    assert!(list.as_array().unwrap().iter().any(|r| {
        r["amount"] == json!({"unit": "IQD", "minor": "600000"})
            && r["received"] == json!({"unit": "USD", "minor": "40000"})
    }));

    exec(
        &h,
        &h.admin,
        "sb_money.transfer.void",
        json!({"reason": "wrong entry", "id": loss["id"], "date": "2026-03-03"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "fx_gain_loss").await, -10000);
}

#[tokio::test]
async fn two_sales_at_once_do_not_both_take_the_same_cost() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    let dollars = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D1", "name": "Dollar till", "kind": "cash",
               "unit": s.books.usd.to_string(), "account": s.books.account("cash").to_string()}),
    )
    .await;
    let swap = |from: String, to: String, amount: &'static str, got: &'static str| {
        let h = &h;
        async move {
            h.call(
                &h.admin,
                "sb_money.transfer.save",
                json!({"from_account_id": from, "to_account_id": to, "date": "2026-03-02",
                       "amount_minor": amount, "to_amount_minor": got}),
            )
            .await
        }
    };
    let till = || (dollars.to_string(), s.cash.to_string());
    swap(s.cash.to_string(), dollars.to_string(), "150000", "10000")
        .await
        .expect("buy 100.00 USD for 150000");
    // 75.00 USD each: the second one finds 25.00 left at cost and values the rest at its own rate
    let ((f1, t1), (f2, t2)) = (till(), till());
    let (one, two) = tokio::join!(
        swap(f1, t1, "7500", "120000"),
        swap(f2, t2, "7500", "120000")
    );
    one.expect("first sale");
    two.expect("second sale");
    assert_eq!(ledger(&h, &s.books, "fx_gain_loss").await, -10000);
}

#[tokio::test]
async fn revaluation_restates_foreign_balances_and_reverses() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let dollars = make(
        &h.ctx(&h.admin),
        "money",
        "cash_account",
        json!({"code": "D1", "name": "Dollar till", "kind": "cash",
               "unit": s.books.usd.to_string(), "account": s.books.account("cash").to_string()}),
    )
    .await;
    let cust = party(&h, "C001", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": "600000"}),
    )
    .await;
    // 400.00 USD bought for 600000 IQD (rate 1500), 200.00 USD sold back at cost
    exec(
        &h,
        &h.admin,
        "sb_money.transfer.save",
        json!({"from_account_id": s.cash, "to_account_id": dollars, "date": "2026-03-02",
               "amount_minor": "600000", "to_amount_minor": "40000"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_money.transfer.save",
        json!({"from_account_id": dollars, "to_account_id": s.cash, "date": "2026-03-02",
               "amount_minor": "20000", "to_amount_minor": "300000"}),
    )
    .await;
    let ask = json!({"unit": "USD", "rate": "1700", "date": "2026-03-31"});

    let view = exec(&h, &h.admin, "sb_money.fx.revalue_preview", ask.clone()).await;
    assert_eq!(view["total"], json!({"unit": "IQD", "minor": "40000"}));
    assert_eq!(view["rows"].as_array().unwrap().len(), 1);
    assert_eq!(
        view["rows"][0]["old_value"],
        json!({"unit": "IQD", "minor": "300000"})
    );
    assert_eq!(
        view["rows"][0]["new_value"],
        json!({"unit": "IQD", "minor": "340000"})
    );
    // a preview posts nothing
    assert_eq!(ledger(&h, &s.books, "fx_gain_loss").await, 0);

    let posted = exec(&h, &h.admin, "sb_money.fx.revalue", ask.clone()).await;
    assert!(posted["id"].is_string());
    assert_eq!(ledger(&h, &s.books, "fx_gain_loss").await, -40000);
    let ctx = h.ctx(&h.admin);
    let till = Uuid::parse_str(&s.books.account("cash").to_string()).unwrap();
    assert_eq!(
        sarbast_money::common::ledger_base_balance(&ctx, till, s.books.usd)
            .await
            .unwrap(),
        340000
    );
    // the foreign amount itself does not move
    assert_eq!(
        sarbast_money::common::ledger_balance(&ctx, till, s.books.usd)
            .await
            .unwrap(),
        20000
    );

    // the same rate again has nothing left to restate
    let e = err(&h, "sb_money.fx.revalue", ask.clone()).await;
    assert_eq!(e.errors[0].code, "money.nothing_to_revalue");
    let mut bad = ask.clone();
    bad["unit"] = json!("IQD");
    err(&h, "sb_money.fx.revalue_preview", bad).await;

    // voiding it restores the old value
    exec(
        &h,
        &h.admin,
        "sb_ledger.journal.reverse",
        json!({"entry_id": posted["id"], "date": "2026-04-01"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "fx_gain_loss").await, 0);
    assert_eq!(
        sarbast_money::common::ledger_base_balance(&ctx, till, s.books.usd)
            .await
            .unwrap(),
        300000
    );
}

#[tokio::test]
async fn transfer_reading_announces_a_deposit_between_two_parties() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let creditor = party(&h, "S9", "supplier").await;
    let debtor = party(&h, "C9", "customer").await;
    let a = &h.admin;
    let req = exec(
        &h,
        a,
        "sb_money.transfer_read.create",
        json!({"party_id": creditor, "account_ref": "IR12", "amount_minor": "1000"}),
    )
    .await;
    let rid = req["id"].as_str().unwrap().to_string();
    let base = json!({"request_id": rid, "party_id": debtor});
    let with = |extra: Value| {
        let mut v = base.clone();
        v.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        v
    };
    err(
        &h,
        "sb_money.transfer_read.assign",
        with(json!({"amount_minor": "1001"})),
    )
    .await;
    exec(
        &h,
        a,
        "sb_money.transfer_read.assign",
        with(json!({"amount_minor": "600"})),
    )
    .await;
    // assigning moves nothing
    assert_eq!(ledger(&h, &s.books, "ap").await, 0);
    err(
        &h,
        "sb_money.transfer_read.announce",
        with(json!({"amount_minor": "700", "tracking_code": "T1"})),
    )
    .await;
    let dep = exec(
        &h,
        a,
        "sb_money.transfer_read.announce",
        with(json!({"amount_minor": "400", "tracking_code": "T1"})),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "ap").await, 400);
    assert_eq!(ledger(&h, &s.books, "ar").await, -400);
    exec(&h, a, "sb_money.transfer_read.cancel", base.clone()).await;
    let list = exec(&h, a, "sb_money.transfer_read.list", json!({})).await;
    assert_eq!(list[0]["unassigned"]["minor"], json!("600"));
    assert_eq!(list[0]["payers"][0]["pending"]["minor"], json!("0"));
    err(
        &h,
        "sb_money.transfer_read.void",
        json!({"reason": "wrong entry", "id": rid}),
    )
    .await;
    exec(
        &h,
        a,
        "sb_money.transfer_read.void",
        json!({"reason": "wrong entry", "id": dep["id"]}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "ap").await, 0);
    exec(
        &h,
        a,
        "sb_money.transfer_read.void",
        json!({"reason": "wrong entry", "id": rid}),
    )
    .await;
}

/// E20 / E23: a partial cancel gives back only what was asked; a bank error is corrected in one
/// unit (void the wrong deposit, give back the wrong share, announce for the right payer).
#[tokio::test]
async fn transfer_reading_partial_cancel_and_bank_error_correction() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let creditor = party(&h, "S8", "supplier").await;
    let wrong = party(&h, "C8", "customer").await;
    let right = party(&h, "C8B", "customer").await;
    let a = &h.admin;
    let req = exec(
        &h,
        a,
        "sb_money.transfer_read.create",
        json!({"party_id": creditor, "account_ref": "IR99", "amount_minor": "1000"}),
    )
    .await;
    let rid = req["id"].as_str().unwrap().to_string();
    let call = |p: &String, extra: Value| {
        let mut v = json!({"request_id": rid, "party_id": p});
        v.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        v
    };
    exec(
        &h,
        a,
        "sb_money.transfer_read.assign",
        call(&wrong, json!({"amount_minor": "1000"})),
    )
    .await;
    // partial cancel: 300 of the 1000 pending go back, more than pending is refused
    err(
        &h,
        "sb_money.transfer_read.cancel",
        call(&wrong, json!({"amount_minor": "1001"})),
    )
    .await;
    exec(
        &h,
        a,
        "sb_money.transfer_read.cancel",
        call(&wrong, json!({"amount_minor": "300"})),
    )
    .await;
    let list = exec(&h, a, "sb_money.transfer_read.list", json!({})).await;
    assert_eq!(list[0]["unassigned"]["minor"], json!("300"));
    assert_eq!(list[0]["payers"][0]["pending"]["minor"], json!("700"));
    // the wrong payer's 700 is booked, then the bank error is corrected for the right payer
    let dep = exec(
        &h,
        a,
        "sb_money.transfer_read.announce",
        call(
            &wrong,
            json!({"amount_minor": "700", "tracking_code": "T9"}),
        ),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "ap").await, 700);
    exec(
        &h,
        a,
        "sb_money.transfer_read.correct",
        json!({"id": dep["id"], "party_id": right, "amount_minor": "700", "tracking_code": "T9B"}),
    )
    .await;
    assert_eq!(ledger(&h, &s.books, "ap").await, 700);
    assert_eq!(ledger(&h, &s.books, "ar").await, -700);
    let list = exec(&h, a, "sb_money.transfer_read.list", json!({})).await;
    let deposits = list[0]["deposits"].as_array().unwrap();
    assert_eq!(deposits.len(), 2);
    assert_eq!(deposits[0]["status"], json!("void"));
    assert_eq!(deposits[1]["tracking_code"], json!("T9B"));
}

/// TP-259: a per-user amount cap also covers receipts, payments and transfers.
#[tokio::test]
async fn user_amount_cap_covers_money_vouchers() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C-CAP", "customer").await;
    let manager = h.as_role("money.manager").await;
    exec(
        &h,
        &h.admin,
        "sb_setup.settings.save",
        json!({"section": "user", "value": {"id": manager.user_id.to_string(), "active": true,
               "limits": {"max_invoice_minor": "500"}}}),
    )
    .await;
    let receipt = |amount: &str| {
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": amount})
    };
    let e = h
        .call(&manager, "sb_money.payment.save", receipt("900"))
        .await
        .expect_err("over the cap");
    assert_eq!(e.status.as_u16(), 403, "{e}");
    h.call(&manager, "sb_money.payment.save", receipt("400"))
        .await
        .expect("under the cap");
    let e = h
        .call(
            &manager,
            "sb_money.transfer.save",
            json!({"from_account_id": s.cash, "to_account_id": s.bank,
                   "date": "2026-03-01", "amount_minor": "900"}),
        )
        .await
        .expect_err("transfer over the cap");
    assert_eq!(e.status.as_u16(), 403, "{e}");
    h.call(&h.admin, "sb_money.payment.save", receipt("900"))
        .await
        .expect("admin is never limited");
}

#[tokio::test]
async fn foreign_receipt_uses_the_rate_of_its_date() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    let dollars = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D1", "name": "Dollar till", "kind": "cash",
               "unit": s.books.usd.to_string(), "account": s.books.account("cash").to_string()}),
    )
    .await;
    let cust = party(&h, "C001", "customer").await;
    let receipt = |date: &str| {
        json!({"kind": "receipt", "party_id": cust, "account_id": dollars,
               "date": date, "amount_minor": "250000"})
    };
    // no rate yet: refused with rate_missing
    let e = err(&h, "sb_money.payment.save", receipt("2026-03-01")).await;
    assert_eq!(e.code, "rate_missing", "{e}");

    // a rate history: 1300 from 1 March, 1310 from 10 March (one dollar in dinars)
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    let rates = json!([
        {"code": "USD", "rate": "1300", "date": "2026-03-01"},
        {"code": "USD", "rate": "1310", "date": "2026-03-10"}
    ]);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).unwrap(),
        st::version_of(&company),
        &st::rec(json!({ "currency_rates": rates })),
        &[],
    )
    .await
    .expect("rates");

    let ar_base = || async {
        sarbast_money::common::ledger_base_balance(&ctx, s.books.account("ar"), s.books.usd)
            .await
            .expect("base balance")
    };
    // before the first dated rate there is still no rate
    let e = err(&h, "sb_money.payment.save", receipt("2026-02-20")).await;
    assert_eq!(e.code, "rate_missing", "{e}");
    // 2,500.00 USD on 5 March at 1300 and on 12 March at 1310
    exec(&h, &h.admin, "sb_money.payment.save", receipt("2026-03-05")).await;
    assert_eq!(ar_base().await, -3_250_000);
    exec(&h, &h.admin, "sb_money.payment.save", receipt("2026-03-12")).await;
    assert_eq!(ar_base().await, -3_250_000 - 3_275_000);
}

/// Exam row 11: a currency row may carry a buy and a sell rate; receipts use buy, payments sell.
#[tokio::test]
async fn foreign_payment_sides_use_the_buy_and_sell_rates() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    let dollars = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D1", "name": "Dollar till", "kind": "cash",
               "unit": s.books.usd.to_string(), "account": s.books.account("cash").to_string()}),
    )
    .await;
    // two people: paying the first one back would settle the advance at the value it came in at
    let (cust, other) = (
        party(&h, "C001", "customer").await,
        party(&h, "C002", "customer").await,
    );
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
        &st::rec(json!({ "currency_rates": [
            {"code": "USD", "rate": "1300", "buy_rate": "1290", "sell_rate": "1320", "date": "2026-03-01"}
        ] })),
        &[],
    )
    .await
    .expect("rates");
    let ar_base = || async {
        sarbast_money::common::ledger_base_balance(&ctx, s.books.account("ar"), s.books.usd)
            .await
            .expect("base balance")
    };
    let money = |kind: &str, who: &str| {
        json!({"kind": kind, "party_id": who, "account_id": dollars,
               "date": "2026-03-05", "amount_minor": "250000"})
    };
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        money("receipt", &cust),
    )
    .await;
    assert_eq!(ar_base().await, -3_225_000, "receipt at the buy rate");
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        money("payment", &other),
    )
    .await;
    assert_eq!(
        ar_base().await,
        -3_225_000 + 3_300_000,
        "payment at the sell rate"
    );
}

/// Exam row 45: a transfer in the base currency can carry a bank fee, posted as an expense.
#[tokio::test]
async fn transfer_fee_is_posted_to_expense_and_reversed_with_the_transfer() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": s.cash,
               "date": "2026-03-01", "amount_minor": "90000"}),
    )
    .await;
    let t = exec(
        &h,
        &h.admin,
        "sb_money.transfer.save",
        json!({"from_account_id": s.cash, "to_account_id": s.bank, "date": "2026-03-02",
               "amount_minor": "30000", "fee_minor": "500"}),
    )
    .await;
    let accs = exec(&h, &h.admin, "sb_money.account.list", json!({})).await;
    assert_eq!(balance_of(&accs, &s.cash), "59500");
    assert_eq!(balance_of(&accs, &s.bank), "30000");
    let e = err(
        &h,
        "sb_money.transfer.save",
        json!({"from_account_id": s.cash, "to_account_id": s.bank, "date": "2026-03-02",
               "amount_minor": "100", "fee_minor": "5", "fee_account_id": s.books.account("cash")}),
    )
    .await;
    assert_eq!(e.errors[0].path, "fee_account_id");
    exec(
        &h,
        &h.admin,
        "sb_money.transfer.void",
        json!({"reason": "wrong entry", "id": t["id"], "date": "2026-03-03"}),
    )
    .await;
    let accs = exec(&h, &h.admin, "sb_money.account.list", json!({})).await;
    assert_eq!(balance_of(&accs, &s.cash), "90000");
}

#[tokio::test]
async fn paylink_providers_attempts_and_settlement() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C777", "customer").await;
    let mk = |code: &str, kind: &str, adapter: &str| {
        json!({"code": code, "label": code, "kind": kind, "adapter": adapter,
               "cash_account_id": s.bank, "fee_bp": 100})
    };
    let mock = exec(
        &h,
        &h.admin,
        "sb_money.paylink.provider_save",
        mk("POS1", "pos", "mock"),
    )
    .await;
    let man = exec(
        &h,
        &h.admin,
        "sb_money.paylink.provider_save",
        mk("SNP", "credit", "snappay"),
    )
    .await;
    let e = err(&h, "sb_money.paylink.provider_save", mk("X", "pos", "nope")).await;
    assert_eq!(e.errors[0].path, "adapter");

    let ok = exec(
        &h,
        &h.admin,
        "sb_money.paylink.start",
        json!({"provider_id": mock["id"], "amount_minor": "5000", "date": "2026-03-01"}),
    )
    .await;
    assert_eq!(ok["state"], json!("approved"));
    assert_eq!(ok["tracking_code"], json!("MOCK-5000"));
    assert_eq!(ok["fee"]["minor"], json!("50"));
    let no = exec(
        &h,
        &h.admin,
        "sb_money.paylink.start",
        json!({"provider_id": mock["id"], "amount_minor": "4999", "date": "2026-03-01"}),
    )
    .await;
    assert_eq!(no["state"], json!("declined"));
    // G-A25: an optional unit must match the provider account's currency
    let e = err(
        &h,
        "sb_money.paylink.start",
        json!({"provider_id": mock["id"], "amount_minor": "5000", "date": "2026-03-01", "unit": "ZZZ"}),
    )
    .await;
    assert_eq!(e.errors[0].path, "unit");
    let same = exec(
        &h,
        &h.admin,
        "sb_money.paylink.start",
        json!({"provider_id": mock["id"], "amount_minor": "5000", "date": "2026-03-01",
               "unit": ok["amount"]["unit"]}),
    )
    .await;
    assert_eq!(same["state"], json!("approved"));

    let p = exec(
        &h,
        &h.admin,
        "sb_money.paylink.start",
        json!({"provider_id": man["id"], "amount_minor": "20000", "date": "2026-03-02",
               "party_id": cust}),
    )
    .await;
    assert_eq!(p["state"], json!("pending"));
    let e = err(
        &h,
        "sb_money.paylink.settle",
        json!({"id": p["id"], "outcome": "approved"}),
    )
    .await;
    assert_eq!(e.errors[0].path, "tracking_code");
    let done = exec(
        &h,
        &h.admin,
        "sb_money.paylink.settle",
        json!({"id": p["id"], "outcome": "approved", "tracking_code": "SNP-1", "slip_ref": "f1", "post": true}),
    )
    .await;
    assert_eq!(done["state"], json!("approved"));
    assert!(done["payment_id"].is_string());
    let accs = exec(&h, &h.admin, "sb_money.account.list", json!({})).await;
    assert_eq!(balance_of(&accs, &s.bank), "20000");
    let e = err(
        &h,
        "sb_money.paylink.settle",
        json!({"id": p["id"], "outcome": "cancelled"}),
    )
    .await;
    assert_eq!(e.errors[0].path, "id");

    let all = exec(
        &h,
        &h.admin,
        "sb_money.paylink.list",
        json!({"kind": "credit"}),
    )
    .await;
    assert_eq!(all.as_array().unwrap().len(), 1);
    assert!(
        h.create(
            &h.admin,
            "money",
            "pay_txn",
            json!({"provider": mock["id"]})
        )
        .await
        .is_err()
    );
}

#[tokio::test]
async fn bank_accounts_keep_bank_open_date_and_hide_flag_and_banks_are_listed() {
    let Some(h) = harness!() else { return };
    let a = h.admin.clone();
    let b = exec(
        &h,
        &a,
        "sb_money.bank.save",
        json!({ "name": "Rafidain", "address": "Baghdad", "phone1": "0770" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let banks = exec(&h, &a, "sb_money.bank.list", json!({})).await;
    assert!(
        banks
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["name"] == "Rafidain" && r["phone1"] == "0770")
    );

    let id = exec(
        &h,
        &a,
        "sb_money.account.save",
        json!({ "name": "Rafidain main", "kind": "bank", "account_no": "IQ-9",
                "bank": "Rafidain", "open_date": "2026-01-05", "hide_in_vouchers": true }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let rows = exec(&h, &a, "sb_money.account.list", json!({})).await;
    let row = rows
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == json!(id))
        .unwrap();
    assert_eq!(row["bank"], "Rafidain");
    assert_eq!(row["open_date"], "2026-01-05");
    assert_eq!(row["hide_in_vouchers"], true);

    exec(
        &h,
        &a,
        "sb_money.account.save",
        json!({ "id": id, "name": "Rafidain main", "hide_in_vouchers": false }),
    )
    .await;
    let rows = exec(&h, &a, "sb_money.account.list", json!({})).await;
    let row = rows
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == json!(id))
        .unwrap();
    assert_eq!(row["hide_in_vouchers"], false);
    assert_eq!(row["bank"], "Rafidain");

    // a bank is hidden, not deleted
    exec(
        &h,
        &a,
        "sb_money.bank.save",
        json!({ "id": b, "name": "Rafidain", "active": false }),
    )
    .await;
    let shown = exec(&h, &a, "sb_money.bank.list", json!({})).await;
    assert!(
        !shown
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["id"] == json!(b))
    );
    let all = exec(&h, &a, "sb_money.bank.list", json!({ "all": true })).await;
    assert!(all.as_array().unwrap().iter().any(|r| r["id"] == json!(b)));
}

#[tokio::test]
async fn instalments_down_payment_partial_receipts_and_due_list() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let inv = sale(&h, &s, &cust, 100_001).await;
    let a = h.admin.clone();

    // 20 000 down, the rest in 3 monthly parts; the last one takes the remainder
    exec(
        &h,
        &a,
        "sb_money.instalment.create",
        json!({ "invoice_id": inv, "count": 3, "date": "2026-01-31", "first_due": "2026-01-31",
                "period": "monthly", "down_payment_minor": "20000",
                "cheques": ["", "CH-1", "CH-2", "CH-3"] }),
    )
    .await;
    let plans = exec(
        &h,
        &a,
        "sb_money.instalment.list",
        json!({ "date": "2026-02-01" }),
    )
    .await;
    let lines = plans[0]["lines"].as_array().unwrap().clone();
    assert_eq!(lines.len(), 4);
    assert_eq!(lines[0]["is_down"], true);
    assert_eq!(lines[0]["amount"]["minor"], "20000");
    let parts: Vec<&str> = lines[1..]
        .iter()
        .map(|l| l["amount"]["minor"].as_str().unwrap())
        .collect();
    assert_eq!(parts, ["26667", "26667", "26667"]);
    assert_eq!(lines[1]["due_date"], "2026-01-31");
    assert_eq!(lines[2]["due_date"], "2026-02-28");
    assert_eq!(lines[3]["due_date"], "2026-03-31");
    assert_eq!(lines[2]["cheque_number"], "CH-2");

    // overdue and upcoming views
    let due = exec(
        &h,
        &a,
        "sb_money.instalment.due",
        json!({ "date": "2026-02-01", "days": 30 }),
    )
    .await;
    assert_eq!(due["overdue"].as_array().unwrap().len(), 2);
    assert_eq!(due["upcoming"].as_array().unwrap().len(), 1);

    // partial receipt of the second line, then the rest
    let second = lines[1]["id"].as_str().unwrap().to_string();
    let part = exec(
        &h,
        &a,
        "sb_money.instalment.pay",
        json!({ "id": second, "account_id": s.cash, "date": "2026-02-01",
                "amount_minor": "10000" }),
    )
    .await;
    assert_eq!(paid(&h, &inv).await, 10_000);
    assert_eq!(ledger(&h, &s.books, "cash").await, 10_000);
    let e = err(
        &h,
        "sb_money.instalment.pay",
        json!({ "id": second, "account_id": s.cash, "date": "2026-02-01",
                "amount_minor": "26667" }),
    )
    .await;
    assert_eq!(e.errors[0].code, "money.instalment_amount", "{e}");
    exec(
        &h,
        &a,
        "sb_money.instalment.pay",
        json!({ "id": second, "account_id": s.cash, "date": "2026-02-01" }),
    )
    .await;
    assert_eq!(paid(&h, &inv).await, 26_667);
    assert_eq!(ledger(&h, &s.books, "cash").await, 26_667);

    // a partial receipt cannot be voided under a paid line; the final one first
    let e = err(
        &h,
        "sb_money.payment.void",
        json!({ "reason": "wrong entry", "id": part["id"], "date": "2026-02-02" }),
    )
    .await;
    assert_eq!(e.code.as_str(), "bad_transition", "{e}");

    // a partial receipt of another line can be voided
    let third = lines[2]["id"].as_str().unwrap().to_string();
    let p2 = exec(
        &h,
        &a,
        "sb_money.instalment.pay",
        json!({ "id": third, "account_id": s.cash, "date": "2026-02-02",
                "amount_minor": "5000" }),
    )
    .await;
    assert_eq!(paid(&h, &inv).await, 31_667);
    exec(
        &h,
        &a,
        "sb_money.payment.void",
        json!({ "reason": "wrong entry", "id": p2["id"], "date": "2026-02-03" }),
    )
    .await;
    assert_eq!(paid(&h, &inv).await, 26_667);
    assert_eq!(ledger(&h, &s.books, "cash").await, 26_667);
    assert_eq!(ledger(&h, &s.books, "ar").await, -26_667);
}

#[tokio::test]
async fn instalment_reminders_are_opt_in_once_per_due_date_and_fake_only() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let a = h.admin.clone();
    let with_phone = make(
        &h.ctx(&a),
        "party",
        "party",
        json!({"code": "C-REM1", "name": "Remind Me", "kind": "customer", "phone": "07709990001"}),
    )
    .await;
    let no_phone = party(&h, "C-REM2", "customer").await;
    let inv1 = sale(&h, &s, &with_phone, 90_000).await;
    let inv2 = sale(&h, &s, &no_phone, 60_000).await;
    for (inv, first) in [(&inv1, "2026-06-10"), (&inv2, "2026-06-09")] {
        exec(
            &h,
            &a,
            "sb_money.instalment.create",
            json!({ "invoice_id": inv, "count": 2, "date": "2026-06-01", "first_due": first,
                    "period": "monthly" }),
        )
        .await;
    }
    let texts = || {
        sarbast_party::smsgw::provider()
            .sent()
            .into_iter()
            .filter(|m| m.to == "07709990001")
            .count()
    };
    // off by default: nothing is sent
    let st0 = exec(&h, &a, "sb_money.reminder.settings", json!({})).await;
    assert_eq!(st0["enabled"], false);
    assert_eq!(st0["days"], "3");
    let off = exec(
        &h,
        &a,
        "sb_money.reminder.send",
        json!({ "date": "2026-06-08" }),
    )
    .await;
    assert_eq!(off["enabled"], false);
    assert_eq!(off["sent"], 0);
    assert_eq!(texts(), 0);
    // a bad number of days is refused, a good rule is saved
    let bad = err(
        &h,
        "sb_money.reminder.save",
        json!({ "enabled": true, "days": "0" }),
    )
    .await;
    assert_eq!(bad.code, "validation");
    exec(
        &h,
        &a,
        "sb_money.reminder.save",
        json!({ "enabled": true, "days": "3" }),
    )
    .await;
    let on = exec(&h, &a, "sb_money.reminder.settings", json!({})).await;
    assert_eq!(
        (on["enabled"].clone(), on["days"].clone()),
        (json!(true), json!("3"))
    );
    // 5 days ahead is outside the window; 2 days ahead is inside
    let early = exec(
        &h,
        &a,
        "sb_money.reminder.send",
        json!({ "date": "2026-06-05" }),
    )
    .await;
    assert_eq!(
        (early["sent"].clone(), early["no_phone"].clone()),
        (json!(0), json!(0))
    );
    let run = exec(
        &h,
        &a,
        "sb_money.reminder.send",
        json!({ "date": "2026-06-08" }),
    )
    .await;
    assert_eq!(run["sent"], 1);
    assert_eq!(run["no_phone"], 1);
    assert_eq!(texts(), 1);
    // re-running sends nothing twice, even a day later (same due date)
    let again = exec(
        &h,
        &a,
        "sb_money.reminder.send",
        json!({ "date": "2026-06-09" }),
    )
    .await;
    assert_eq!(again["sent"], 0);
    assert_eq!(again["already"], 1);
    assert_eq!(texts(), 1);
    // the message is in the party log as sent, and a rule change appends rather than edits
    let log = exec(&h, &a, "sb_party.sms.list", json!({})).await;
    let mine: Vec<&Value> = log
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["phone"] == "07709990001")
        .collect();
    assert_eq!(mine.len(), 1);
    assert_eq!(mine[0]["status"], "sent");
    exec(
        &h,
        &a,
        "sb_money.reminder.save",
        json!({ "enabled": false, "days": "5" }),
    )
    .await;
    let off2 = exec(&h, &a, "sb_money.reminder.settings", json!({})).await;
    assert_eq!(
        (off2["enabled"].clone(), off2["days"].clone()),
        (json!(false), json!("5"))
    );
}

/// A cheque pays one line: a partial receipt of that line must not carry its number, the one that
/// settles the line does.
#[tokio::test]
async fn instalment_partial_receipts_do_not_copy_the_cheque_number() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let inv = sale(&h, &s, &cust, 90_000).await;
    let a = h.admin.clone();
    exec(
        &h,
        &a,
        "sb_money.instalment.create",
        json!({ "invoice_id": inv, "count": 2, "date": "2026-01-31", "first_due": "2026-01-31",
                "period": "monthly", "cheques": ["CH-1", "CH-2"] }),
    )
    .await;
    let plans = exec(
        &h,
        &a,
        "sb_money.instalment.list",
        json!({ "date": "2026-02-01" }),
    )
    .await;
    let first = plans[0]["lines"][0]["id"].as_str().unwrap().to_string();
    let part = exec(
        &h,
        &a,
        "sb_money.instalment.pay",
        json!({ "id": first, "account_id": s.cash, "date": "2026-02-01", "amount_minor": "10000", "method": "cheque" }),
    )
    .await;
    let list = exec(&h, &a, "sb_money.cheque.list", json!({})).await;
    let rows = list["rows"]
        .as_array()
        .or_else(|| list.as_array())
        .expect("rows");
    assert!(
        rows.iter().all(|c| c["number"] != "CH-1"),
        "the partial receipt must not register cheque CH-1: {rows:?}"
    );
    assert_eq!(rows.len(), 1, "{rows:?} {part}");
    let last = exec(
        &h,
        &a,
        "sb_money.instalment.pay",
        json!({ "id": first, "account_id": s.cash, "date": "2026-02-02", "method": "cheque" }),
    )
    .await;
    let list = exec(&h, &a, "sb_money.cheque.list", json!({})).await;
    let rows = list["rows"]
        .as_array()
        .or_else(|| list.as_array())
        .expect("rows");
    let hit: Vec<_> = rows
        .iter()
        .filter(|c| c["payment_id"] == last["id"])
        .collect();
    assert_eq!(
        hit.len(),
        1,
        "the settling receipt carries the cheque: {rows:?}"
    );
    assert_eq!(hit[0]["number"], "CH-1");
}

#[tokio::test]
async fn cash_account_accepts_a_currency_code_and_refuses_unknown_ones() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let a = h.admin.clone();
    let id = exec(
        &h,
        &a,
        "sb_money.account.save",
        json!({ "name": "Dollar till", "kind": "cash", "unit_id": "usd" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let row = st::get(&h.ctx(&a), "money", "cash_account", id.parse().unwrap())
        .await
        .expect("row");
    assert_eq!(
        st::uuid_of(&row, "unit"),
        Some(s.books.usd),
        "the box is kept in dollars, not the base unit"
    );

    let e = err(
        &h,
        "sb_money.account.save",
        json!({ "name": "Ghost till", "kind": "cash", "unit_id": "ZZZ" }),
    )
    .await;
    assert_eq!(e.status, 422, "{e}");
}

/// Eqtesad Phase 2: expense, transfer and party-transfer refuse a key the server does not read, with
/// its path, instead of silently dropping it from the posted document.
#[tokio::test]
async fn expense_transfer_and_party_transfer_refuse_unknown_fields() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let cust = party(&h, "C-STRICT", "customer").await;
    let other = party(&h, "C-STRICT2", "customer").await;
    let e = err(
        &h,
        "sb_money.expense.save",
        json!({"kind": "expense", "reason": "rent", "account_id": s.cash,
               "amount_minor": "100", "typo_field": 1}),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation", "{e}");
    assert_eq!(e.errors[0].path, "typo_field");
    let e = err(
        &h,
        "sb_money.transfer.save",
        json!({"from_account_id": s.cash, "to_account_id": s.cash,
               "amount_minor": "100", "typo_field": 1}),
    )
    .await;
    assert_eq!(e.errors[0].path, "typo_field");
    let e = err(
        &h,
        "sb_money.party.transfer",
        json!({"from_party_id": cust, "to_party_id": other,
               "amount_minor": "100", "typo_field": 1}),
    )
    .await;
    assert_eq!(e.errors[0].path, "typo_field");
}

/// FLOW-7.4: with the company switch on, a non-admin's receipt and transfer stay `pending`
/// (their entry is a draft) until bulk approve releases them; an owner's are never held.
#[tokio::test]
async fn approval_required_holds_money_documents_until_approved() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("money-appr").await;
    let ctx = h.ctx(&owner);
    let books = basic_books(&ctx).await;
    let cash = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "C1", "name": "Till", "kind": "cash",
               "unit": books.iqd.to_string(), "account": books.account("cash").to_string()}),
    )
    .await;
    let bank = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "B1", "name": "Bank", "kind": "bank",
               "unit": books.iqd.to_string(), "account": books.account("bank").to_string()}),
    )
    .await;
    let cust = make(
        &ctx,
        "party",
        "party",
        json!({"code": "C-A", "name": "Party A", "kind": "customer"}),
    )
    .await;
    let clerk = h.member(&owner, "mclerk", &["money.manager"]).await;
    exec(
        &h,
        &owner,
        "sb_setup.settings.save",
        json!({"section": "company", "value": {"name": "Gold Ltd", "legal_name": "", "tax_id": "",
               "phone": "", "address": "", "city": "", "approval_required": true}}),
    )
    .await;

    let receipt = json!({"kind": "receipt", "party_id": cust, "account_id": cash,
                         "date": "2026-03-01", "amount_minor": "1000", "method": "cash"});
    let transfer = json!({"from_account_id": cash, "to_account_id": bank,
                          "date": "2026-03-02", "amount_minor": "300", "memo": "dep"});
    let r = exec(&h, &clerk, "sb_money.payment.save", receipt.clone()).await;
    let t = exec(&h, &clerk, "sb_money.transfer.save", transfer.clone()).await;
    let own = exec(&h, &owner, "sb_money.payment.save", receipt.clone()).await;
    let own_t = exec(&h, &owner, "sb_money.transfer.save", transfer.clone()).await;
    let state_of = async |cap: &str, id: &Value| -> Value {
        let list = exec(&h, &owner, cap, json!({})).await;
        list.as_array()
            .expect("list")
            .iter()
            .find(|d| d["id"] == *id)
            .map(|d| d["status"].clone())
            .expect("listed")
    };
    let xfer_state = async |id: &Value| -> Value {
        let all = st::list_all(&ctx, "money", "transfer", None, &[])
            .await
            .expect("transfers");
        all.iter()
            .find(|d| st::id_of(d).is_ok_and(|i| json!(i.to_string()) == *id))
            .map(|d| json!(st::str_of(d, "state").unwrap_or("")))
            .expect("transfer")
    };
    // a member's documents are held; the owner's are posted at once
    assert_eq!(
        state_of("sb_money.payment.list", &r["id"]).await,
        json!("pending")
    );
    assert_eq!(xfer_state(&t["id"]).await, json!("pending"));
    assert_eq!(
        state_of("sb_money.payment.list", &own["id"]).await,
        json!("posted")
    );
    assert_eq!(xfer_state(&own_t["id"]).await, json!("posted"));

    // bulk approve releases both held documents
    let done = exec(
        &h,
        &owner,
        "sb_ledger.journal.approve",
        json!({"all": true}),
    )
    .await;
    assert_eq!(done["approved"], json!(2), "{done}");
    assert_eq!(
        state_of("sb_money.payment.list", &r["id"]).await,
        json!("posted")
    );
    assert_eq!(xfer_state(&t["id"]).await, json!("posted"));

    // voiding a held document refuses it: its entry is rejected and no mirror is posted
    let entries = async || {
        st::list_all(&ctx, "ledger", "journal_entry", None, &[])
            .await
            .expect("entries")
    };
    let r = exec(&h, &clerk, "sb_money.payment.save", receipt).await;
    let t = exec(&h, &clerk, "sb_money.transfer.save", transfer).await;
    let before = entries().await.len();
    let on = |id: &Value| json!({"id": id, "date": "2026-03-03"});
    exec(&h, &owner, "sb_money.payment.void", on(&r["id"])).await;
    exec(&h, &owner, "sb_money.transfer.void", on(&t["id"])).await;
    assert_eq!(
        state_of("sb_money.payment.list", &r["id"]).await,
        json!("void")
    );
    assert_eq!(xfer_state(&t["id"]).await, json!("void"));
    let after = entries().await;
    assert_eq!(after.len(), before);
    let rejected = after
        .iter()
        .filter(|e| st::str_of(e, "state") == Some("rejected"))
        .count();
    assert_eq!(rejected, 2);
}

/// A deposit announced in a foreign currency is worth its rate of the day in the books, and none
/// can be announced without a rate.
#[tokio::test]
async fn transfer_reading_in_a_foreign_currency_posts_its_base_value() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let creditor = party(&h, "S10", "supplier").await;
    let debtor = party(&h, "C10", "customer").await;
    let a = &h.admin;
    let req = exec(
        &h,
        a,
        "sb_money.transfer_read.create",
        json!({"party_id": creditor, "account_ref": "IR13", "amount_minor": "100000",
               "unit": "USD", "date": "2026-03-10"}),
    )
    .await;
    let share = json!({"request_id": req["id"], "party_id": debtor, "amount_minor": "100000",
                       "date": "2026-03-10"});
    exec(&h, a, "sb_money.transfer_read.assign", share.clone()).await;
    let mut said = share;
    said["tracking_code"] = json!("T1");
    let e = err(&h, "sb_money.transfer_read.announce", said.clone()).await;
    assert_eq!(e.code.as_str(), "rate_missing");
    exec(
        &h,
        a,
        "sb_money.rate.set",
        json!({"code": "USD", "rate": "1500", "date": "2026-03-10"}),
    )
    .await;
    exec(&h, a, "sb_money.transfer_read.announce", said).await;
    // 1,000.00 USD at 1500
    let ctx = h.ctx(a);
    for (key, sign) in [("ap", 1), ("ar", -1)] {
        let acc = Uuid::parse_str(&s.books.account(key).to_string()).unwrap();
        let base = sarbast_money::common::ledger_base_balance(&ctx, acc, s.books.usd)
            .await
            .unwrap();
        assert_eq!(base, sign * 1_500_000, "{key}");
    }
}

/// A foreign cheque settles at the value it was written at, so a revaluation leaves it alone and
/// nothing stays on the cheque account after it clears.
#[tokio::test]
async fn revaluation_leaves_cheques_on_hand_alone() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    let dollars = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D2", "name": "Dollar bank", "kind": "bank",
               "unit": s.books.usd.to_string(), "account": s.books.account("bank").to_string()}),
    )
    .await;
    let cust = party(&h, "C011", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": cust, "account_id": dollars, "date": "2026-03-01",
               "amount_minor": "10000", "base_minor": "150000", "method": "cheque",
               "cheque_number": "CH-10", "cheque_due_date": "2026-04-01"}),
    )
    .await;
    let done = exec(
        &h,
        &h.admin,
        "sb_money.fx.revalue",
        json!({"unit": "USD", "rate": "1700", "date": "2026-03-31"}),
    )
    .await;
    // only what the customer is owed moves
    assert_eq!(done["rows"].as_array().unwrap().len(), 1);
    assert_eq!(done["rows"][0]["party_id"], json!(cust));
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    for to in ["deposited", "cleared"] {
        exec(
            &h,
            &h.admin,
            "sb_money.cheque.set_status",
            json!({"id": list[0]["id"], "status": to, "date": "2026-04-01"}),
        )
        .await;
    }
    let acc = sarbast_posting::st::find_one(
        &ctx,
        "ledger",
        "account",
        json!({"system_key": "cheques_on_hand"}),
    )
    .await
    .unwrap()
    .expect("cheque account");
    let acc = sarbast_posting::st::id_of(&acc).unwrap();
    assert_eq!(
        sarbast_money::common::ledger_base_balance(&ctx, acc, s.books.usd)
            .await
            .unwrap(),
        0
    );
}

/// A2-CORE-2: a dollar debt paid in dollars at another rate leaves at the value it was booked at;
/// the difference is the realised exchange gain or loss, and nothing stays behind in base.
#[tokio::test]
async fn a_dollar_debt_paid_in_dollars_at_another_rate_books_the_difference() {
    let Some(h) = harness!() else { return };
    let s = setup(&h).await;
    let ctx = h.ctx(&h.admin);
    let supp = party(&h, "S031", "supplier").await;
    let cust = party(&h, "C031", "customer").await;
    let usd_box = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "U1", "name": "Dollar box", "kind": "cash",
               "unit": s.books.usd.to_string(), "account": s.books.account("cash").to_string()}),
    )
    .await;
    let pay = |kind: &str, party: &str, cents: &str, base: &str| {
        json!({"kind": kind, "party_id": party, "account_id": usd_box, "date": "2026-03-04",
               "amount_minor": cents, "base_minor": base})
    };
    let left = async |key: &str| {
        let acc = s.books.account(key);
        (
            sarbast_money::common::ledger_balance(&ctx, acc, s.books.usd)
                .await
                .expect("usd"),
            sarbast_money::common::ledger_base_balance(&ctx, acc, s.books.usd)
                .await
                .expect("base"),
        )
    };

    // an advance of 100.00 USD taken at 600, given back in two parts at 610: a loss of 1,000
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        pay("receipt", &cust, "10000", "60000"),
    )
    .await;
    assert_eq!(left("ar").await, (-10_000, -60_000));
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        pay("payment", &cust, "4000", "24400"),
    )
    .await;
    assert_eq!(
        left("ar").await,
        (-6_000, -36_000),
        "each part leaves at 600"
    );
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        pay("payment", &cust, "6000", "36600"),
    )
    .await;
    assert_eq!(left("ar").await, (0, 0), "nothing stays in base");
    // the box gave the same dollars back at their cost, so its gain cancels the party's loss
    assert_eq!(ledger(&h, &s.books, "fx_gain_loss").await, 0);
    assert_eq!(left("cash").await, (0, 0));

    // 100.00 USD owed at 600 per dollar, paid at 590 from dollars bought at 590: a gain of 1,000
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        pay("receipt", &cust, "10000", "59000"),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_money.expense.save",
        json!({"kind": "expense", "reason": "rent", "party_id": supp, "unit": "USD",
               "date": "2026-03-03", "amount_minor": "10000", "base_minor": "60000"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_money.payment.save",
        pay("payment", &supp, "10000", "59000"),
    )
    .await;
    assert_eq!(left("ap").await, (0, 0));
    assert_eq!(
        ledger(&h, &s.books, "fx_gain_loss").await,
        -1_000,
        "a gain is a credit"
    );
}

/// A receipt still being saved when its till is deleted: the delete waits for it and refuses.
#[tokio::test]
async fn a_till_cannot_be_deleted_under_a_receipt_being_saved() {
    let Some(h) = harness!() else { return };
    setup(&h).await;
    let cust = party(&h, "C001", "customer").await;
    let spare = exec(
        &h,
        &h.admin,
        "sb_money.account.save",
        json!({"name": "Spare till", "kind": "cash"}),
    )
    .await["id"]
        .clone();
    let ctx = h.ctx(&h.admin);
    let written = tokio::sync::Notify::new();
    let receipt = sotun_engine::unit(&ctx, async {
        exec(
            &h,
            &h.admin,
            "sb_money.payment.save",
            json!({"kind": "receipt", "party_id": cust, "account_id": spare,
                   "amount_minor": "500", "date": "2026-03-01"}),
        )
        .await;
        written.notify_one();
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        Ok(())
    });
    let delete = async {
        written.notified().await;
        let seen = exec(&h, &h.admin, "sb_money.payment.list", json!({})).await;
        assert_eq!(seen, json!([]), "the receipt is not committed yet");
        err(&h, "sb_money.account.delete", json!({ "id": spare })).await
    };
    let (done, refused) = tokio::join!(receipt, delete);
    done.expect("receipt");
    assert_eq!(refused.errors[0].code, "account.used", "{refused}");
}
