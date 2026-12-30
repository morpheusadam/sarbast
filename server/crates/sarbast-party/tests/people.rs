//! Database tests of the people screens of Sales & Inventory: the list page, card, papers, debts
//! report, follow-ups, the next code and the credit limit across currencies.

use sarbast_posting::{AccountRef as A, EntryDraft, LineDraft as L, post, st};
use sarbast_testkit::{fixtures::Books, fixtures::basic_books, harness};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use uuid::Uuid;

async fn sale(ctx: &Ctx, party: Uuid, source: &str, date: &str, amount: i128) {
    entry(
        ctx,
        source,
        date,
        "trade.invoice",
        vec![
            L::dr(A::key("ar"), "IQD", amount).party(party),
            L::cr(A::key("sales"), "IQD", amount),
        ],
    )
    .await;
}

async fn receipt(ctx: &Ctx, party: Uuid, source: &str, date: &str, amount: i128) {
    entry(
        ctx,
        source,
        date,
        "money.payment",
        vec![
            L::dr(A::key("cash"), "IQD", amount),
            L::cr(A::key("ar"), "IQD", amount).party(party),
        ],
    )
    .await;
}

async fn entry(ctx: &Ctx, source: &str, date: &str, kind: &str, lines: Vec<L>) {
    post(
        ctx,
        EntryDraft {
            date: date.into(),
            memo: "test".into(),
            source_kind: kind.into(),
            source_id: source.into(),
            purpose: "main".into(),
            lines,
            ..EntryDraft::default()
        },
    )
    .await
    .expect("post");
}

fn id_of(v: &Value) -> Uuid {
    v["id"].as_str().expect("id").parse().expect("uuid")
}

async fn edition(ctx: &Ctx, profile: &str) {
    let company = st::list(ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(json!({ "edition_profile": profile })),
        &[],
    )
    .await
    .expect("edition");
}

macro_rules! shop {
    ($h:ident, $a:ident, $ctx:ident, $books:ident) => {
        let Some($h) = harness!() else { return };
        let $a = $h.admin.clone();
        let $ctx = $h.ctx(&$a);
        let $books: Books = basic_books(&$ctx).await;
    };
}

macro_rules! call {
    ($h:ident, $a:ident, $cap:expr, $body:tt) => {
        $h.call(&$a, $cap, json!($body)).await.expect($cap)
    };
}

/// A customer who owes dollars only, one who owes dinars, one we owe and one who is square.
macro_rules! four {
    ($h:ident, $a:ident, $ctx:ident) => {{
        let dan = id_of(&call!($h, $a, "sb_party.party.create", {"name": "Dollar Dan"}));
        let dina = id_of(&call!($h, $a, "sb_party.party.create",
            {"name": "Dina", "phone": "09350000001"}));
        let sup = id_of(&call!($h, $a, "sb_party.party.create",
            {"name": "Supply", "kind": "supplier"}));
        let square = id_of(&call!($h, $a, "sb_party.party.create", {"name": "Square"}));
        $h.exec(&$a, "sb_ledger.opening.post", json!({ "date": "2026-03-10", "lines": [
            { "party_id": dan, "side": "owes_us", "amount_minor": "400", "unit": "USD",
              "base_minor": "524000" }] }))
            .await
            .expect("foreign opening");
        sale(&$ctx, dina, "s1", "2026-02-01", 1500).await;
        entry(&$ctx, "p1", "2026-02-01", "trade.invoice", vec![
            L::dr(A::key("inventory"), "IQD", 900),
            L::cr(A::key("ap"), "IQD", 900).party(sup),
        ])
        .await;
        sale(&$ctx, square, "s2", "2026-02-01", 100).await;
        receipt(&$ctx, square, "r2", "2026-02-02", 100).await;
        (dan, dina, sup, square)
    }};
}

#[tokio::test]
async fn the_page_counts_every_currency_and_puts_the_largest_debt_first() {
    shop!(h, a, ctx, _books);
    four!(h, a, ctx);
    let all = call!(h, a, "sb_party.party.page", {});
    assert_eq!(
        all["counts"],
        json!({"all": 4, "owes_us": 2, "we_owe": 1, "settled": 1}),
        "{all}"
    );
    assert_eq!(all["rows"][0]["name"], json!("Dollar Dan"), "{all}");
    assert_eq!(all["rows"][1]["name"], json!("Dina"), "{all}");
    assert_eq!(all["owes_us"].as_array().map(Vec::len), Some(2), "{all}");
    assert_eq!(all["owes_us"][0]["minor"], json!("1500"));
    assert_eq!(all["owes_us"][1], json!({"unit": "USD", "minor": "400"}));
    assert_eq!(all["we_owe"][0]["minor"], json!("900"));

    let owes = call!(h, a, "sb_party.party.page", {"tab": "owes_us", "limit": 1, "offset": 1});
    assert_eq!(owes["total"], json!(2));
    assert_eq!(owes["rows"].as_array().map(Vec::len), Some(1));
    assert_eq!(owes["rows"][0]["name"], json!("Dina"));

    let settled = call!(h, a, "sb_party.party.page", {"tab": "settled"});
    assert_eq!(settled["rows"][0]["name"], json!("Square"), "{settled}");

    let newest = call!(h, a, "sb_party.party.page", {"sort": "newest"});
    assert_eq!(newest["rows"][0]["name"], json!("Square"), "{newest}");
    let newest = call!(h, a, "sb_party.party.list", {"sort": "newest"});
    assert_eq!(newest[0]["name"], json!("Square"), "{newest}");

    let found = call!(h, a, "sb_party.party.page", {"q": "0935000"});
    assert_eq!(found["total"], json!(1), "{found}");
    assert_eq!(found["counts"]["all"], json!(1), "{found}");

    let next = call!(h, a, "sb_party.party.next_code", {"kind": "customer"});
    assert_eq!(next["code"], json!("C-0004"));
    let next = call!(h, a, "sb_party.party.next_code", {"kind": "supplier"});
    assert_eq!(next["code"], json!("S-0002"));
}

#[tokio::test]
async fn a_statement_keeps_a_currency_that_is_zero_now_and_the_report_has_both_sides() {
    shop!(h, a, ctx, _books);
    let (dan, _, _, square) = four!(h, a, ctx);
    let st = call!(h, a, "sb_party.party.statement", {"id": square});
    assert_eq!(st["units"], json!(["IQD"]), "{st}");
    let st = call!(h, a, "sb_party.party.statement", {"id": dan});
    assert_eq!(st["units"], json!(["IQD", "USD"]), "{st}");

    let r = call!(h, a, "sb_party.party.debts", {"as_of": "2026-03-31"});
    assert_eq!(r["units"][0]["unit"], json!("IQD"), "{r}");
    assert_eq!(r["units"][0]["owes_us_total"]["minor"], json!("1500"));
    assert_eq!(r["units"][0]["we_owe_total"]["minor"], json!("900"));
    assert_eq!(r["units"][0]["owes_us"][0]["name"], json!("Dina"));
    assert_eq!(r["units"][1]["owes_us_total"]["minor"], json!("400"), "{r}");
    let before = call!(h, a, "sb_party.party.debts", {"as_of": "2026-03-09"});
    assert_eq!(
        before["units"].as_array().map(Vec::len),
        Some(1),
        "{before}"
    );
}

#[tokio::test]
async fn follow_ups_show_overdue_debts_with_the_persons_habit_and_promises() {
    shop!(h, a, ctx, _books);
    let dina = id_of(&call!(h, a, "sb_party.party.create", {"name": "Dina"}));
    // three debts, each paid after 10 days; the fourth is still open
    for (n, month) in ["01", "02", "03"].iter().enumerate() {
        sale(
            &ctx,
            dina,
            &format!("s{n}"),
            &format!("2026-{month}-01"),
            1000,
        )
        .await;
        receipt(
            &ctx,
            dina,
            &format!("r{n}"),
            &format!("2026-{month}-11"),
            1000,
        )
        .await;
    }
    sale(&ctx, dina, "s9", "2026-04-01", 700).await;
    receipt(&ctx, dina, "r9", "2026-04-02", 200).await;

    let early = call!(h, a, "sb_party.party.followups", {"as_of": "2026-04-20"});
    assert_eq!(
        early["total"],
        json!(0),
        "not overdue before 30 days: {early}"
    );

    let f = call!(h, a, "sb_party.party.followups", {"as_of": "2026-05-11"});
    assert_eq!(f["total"], json!(1), "{f}");
    let row = &f["rows"][0];
    assert_eq!(row["overdue"]["minor"], json!("500"), "{f}");
    assert_eq!(row["balance"]["minor"], json!("500"));
    assert_eq!(row["days_late"], json!(10));
    assert_eq!(row["usual_days"], json!(9), "{f}");
    assert_eq!(row["later_than_usual"], json!(true));
    assert_eq!(f["overdue"][0]["minor"], json!("500"));

    call!(h, a, "sb_party.party.add_call",
        {"id": dina, "date": "2026-05-11", "request": "called", "promised_on": "2026-05-20"});
    let f = call!(h, a, "sb_party.party.followups", {"as_of": "2026-05-12"});
    assert_eq!(f["rows"][0]["promised_on"], json!("2026-05-20"), "{f}");
    assert_eq!(f["promised_due"], json!(0));
    let f = call!(h, a, "sb_party.party.followups", {"as_of": "2026-05-20"});
    assert_eq!(f["promised_due"], json!(1), "{f}");
    let log = call!(h, a, "sb_party.party.calls", {"id": dina});
    assert_eq!(log[0]["promised_on"], json!("2026-05-20"), "{log}");

    // hiding a debtor does not make the debt disappear
    let shown = call!(h, a, "sb_party.party.page", {});
    let row = st::get(&ctx, "party", "party", dina).await.expect("dina");
    st::update(
        &ctx,
        "party",
        "party",
        dina,
        st::version_of(&row),
        &st::rec(json!({ "active": false })),
        &[],
    )
    .await
    .expect("hide");
    let hidden = call!(h, a, "sb_party.party.page", {});
    assert_eq!(hidden["owes_us"], shown["owes_us"], "{hidden}");
    assert_eq!(hidden["counts"], shown["counts"], "{hidden}");
    let due =
        call!(h, a, "sb_party.party.followups", {"as_of": "2026-05-20", "promised_only": true});
    assert_eq!(due["promised_due"], json!(1), "{due}");

    // a new debt, not yet due; paying the old one after the promise closes the promise
    sale(&ctx, dina, "s10", "2026-05-12", 1000).await;
    receipt(&ctx, dina, "r10", "2026-05-15", 500).await;
    let f = call!(h, a, "sb_party.party.followups", {"as_of": "2026-05-20"});
    assert_eq!(f["total"], json!(0), "{f}");
    assert_eq!(f["promised_due"], json!(0), "{f}");
    let due =
        call!(h, a, "sb_party.party.followups", {"as_of": "2026-05-20", "promised_only": true});
    assert_eq!(due["promised_due"], json!(0), "{due}");
}

#[tokio::test]
async fn the_card_counts_invoices_money_and_the_last_visit() {
    shop!(h, a, ctx, books);
    let dina = id_of(&call!(h, a, "sb_party.party.create", {"name": "Dina"}));
    let till = st::create(
        &ctx,
        "money",
        "cash_account",
        &st::rec(json!({"code": "C1", "name": "Till", "kind": "cash",
            "unit": books.iqd.to_string(), "account": books.account("cash").to_string()})),
        &[],
    )
    .await
    .expect("till");
    st::create(
        &ctx,
        "trade",
        "invoice",
        &st::rec(
            json!({"kind": "sale", "party": dina, "date": "2026-02-01", "number": "S-1",
            "state": "posted", "total_minor": "1500"}),
        ),
        &["state", "total_minor"],
    )
    .await
    .expect("invoice");
    sale(&ctx, dina, "s1", "2026-02-01", 1500).await;
    h.exec(
        &a,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": dina,
        "account_id": st::id_of(&till).expect("id"), "amount_minor": "600", "date": "2026-02-05"}),
    )
    .await
    .expect("receipt");

    let c = call!(h, a, "sb_party.party.card", {"id": dina});
    assert_eq!(c["invoices"]["sale"], json!(1), "{c}");
    assert_eq!(
        c["received"],
        json!([{"unit": "IQD", "minor": "600"}]),
        "{c}"
    );
    assert_eq!(c["paid"], json!([]));
    assert_eq!(c["last_visit"], json!("2026-02-05"));
    assert_eq!(c["avg_pay_days"], json!(4), "{c}");

    let d = call!(h, a, "sb_party.party.documents", {"id": dina});
    assert_eq!(d["total"], json!(2), "{d}");
    assert_eq!(d["rows"][0]["type"], json!("receipt"), "{d}");
    let d = call!(h, a, "sb_party.party.documents",
        {"id": dina, "kind": "sale", "status": "posted", "from": "2026-02-01", "to": "2026-02-01"});
    assert_eq!(d["total"], json!(1), "{d}");
    assert_eq!(d["rows"][0]["amount"]["minor"], json!("1500"));
    let d = call!(h, a, "sb_party.party.documents", {"id": dina, "from": "2026-03-01"});
    assert_eq!(d["total"], json!(0), "{d}");

    // by how far an invoice is paid; receipts are never part of it
    let cara = id_of(&call!(h, a, "sb_party.party.create", {"name": "Cara"}));
    for (number, paid, due) in [
        ("P-0", "0", "2999-01-01"),
        ("P-1", "40", "2026-01-02"),
        ("P-2", "100", "2026-01-02"),
    ] {
        st::create(
            &ctx,
            "trade",
            "invoice",
            &st::rec(
                json!({"kind": "sale", "party": cara, "date": "2026-01-01", "number": number,
                "state": "posted", "total_minor": "100", "paid_minor": paid, "due_date": due}),
            ),
            &["state", "total_minor", "paid_minor"],
        )
        .await
        .expect("invoice");
    }
    for (status, number) in [
        ("unpaid", "P-0"),
        ("partial", "P-1"),
        ("paid", "P-2"),
        ("overdue", "P-1"),
    ] {
        let d = call!(h, a, "sb_party.party.documents", {"id": cara, "status": status});
        assert_eq!(d["total"], json!(1), "{status}: {d}");
        assert_eq!(d["rows"][0]["number"], json!(number), "{status}");
    }
}

#[tokio::test]
async fn a_dollar_debt_counts_against_the_limit_in_sales_and_inventory_only() {
    shop!(h, a, ctx, _books);
    let dan = id_of(&call!(h, a, "sb_party.party.create",
        {"name": "Dan", "credit_limit_minor": "600000"}));
    h.exec(
        &a,
        "sb_ledger.opening.post",
        json!({ "date": "2026-03-10", "lines": [
        { "party_id": dan, "side": "owes_us", "amount_minor": "400", "unit": "USD",
          "base_minor": "524000" }] }),
    )
    .await
    .expect("foreign opening");
    use sarbast_party::party::over_credit_limit;
    edition(&ctx, "gold").await;
    assert!(
        !over_credit_limit(&ctx, dan, 100_000)
            .await
            .expect("gold: base cell only")
    );
    edition(&ctx, "inventory").await;
    assert!(
        !over_credit_limit(&ctx, dan, 76_000)
            .await
            .expect("at the limit")
    );
    assert!(over_credit_limit(&ctx, dan, 76_001).await.expect("above"));
}
