//! The shop's books and reports over real invoices: profit and loss with subtotals, a second
//! currency and the unknown-cost warning, the day book, the account ledger by page, foreign
//! journal lines, saved drafts and the shop reports.

use sarbast_posting::st;
use sarbast_testkit::fixtures::{Books, basic_books};
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};

async fn make(h: &Harness, app: &str, model: &str, v: Value) -> String {
    let r = st::create(&h.ctx(&h.admin), app, model, &st::rec(v), &[])
        .await
        .expect("create");
    st::id_of(&r).expect("id").to_string()
}

struct Shop {
    h: Harness,
    books: Books,
    customer: String,
}

impl Shop {
    /// 10 cups bought at 400, 4 sold at 1000 with 500 off, 1 returned, and a lamp sold that was
    /// never bought (no known cost).
    async fn open(h: Harness) -> Shop {
        let ctx = h.ctx(&h.admin);
        let books = basic_books(&ctx).await;
        let company = st::find_one(&ctx, "setup", "company", json!({}))
            .await
            .expect("read")
            .expect("company");
        st::update(
            &ctx,
            "setup",
            "company",
            st::id_of(&company).expect("id"),
            st::version_of(&company),
            &st::rec(
                json!({ "edition_profile": "inventory", "country_profile": "krg",
                             "currency_rates": [{ "code": "USD", "rate": "1500" }] }),
            ),
            &[],
        )
        .await
        .expect("edition");
        make(
            &h,
            "setup",
            "country_profile",
            json!({ "code": "krg", "name": "Kurdistan Region",
                    "data": { "currency": "IQD", "second_currency": "USD", "time_zone": "Asia/Baghdad" } }),
        )
        .await;
        let party = |code: &str, name: &str, kind: &str| json!({ "code": code, "name": name, "kind": kind, "active": true });
        let supplier = make(&h, "party", "party", party("S-1", "Supplier", "supplier")).await;
        let customer = make(&h, "party", "party", party("C-1", "Customer", "customer")).await;
        let item = |code: &str, name: &str, cat: &str| {
            json!({ "code": code, "name": name, "kind": "goods", "uom": "pcs", "category": cat,
                    "sale_price_minor": "1000", "track_stock": true })
        };
        let cup = make(&h, "stock", "item", item("CUP", "Cup", "Kitchen")).await;
        let lamp = make(&h, "stock", "item", item("LAMP", "Lamp", "Light")).await;
        let shop = Shop { h, books, customer };
        shop.save(
            json!({ "kind": "purchase", "party_id": supplier, "date": "2026-03-01",
            "lines": [{ "item_id": cup, "qty": "10", "unit_price_minor": "400" }] }),
        )
        .await;
        let sale = shop
            .save(
                json!({ "kind": "sale", "party_id": shop.customer, "date": "2026-03-02",
                "discount_minor": "500",
                "lines": [{ "item_id": cup, "qty": "4", "unit_price_minor": "1000" }] }),
            )
            .await;
        shop.save(
            json!({ "kind": "sale_return", "party_id": shop.customer, "date": "2026-03-03",
            "return_of": sale["id"],
            "lines": [{ "item_id": cup, "qty": "1", "unit_price_minor": "1000" }] }),
        )
        .await;
        // the lamp never had a cost and goes out below zero stock
        let ctx = shop.h.ctx(&shop.h.admin);
        let company = st::find_one(&ctx, "setup", "company", json!({}))
            .await
            .expect("read")
            .expect("company");
        st::update(
            &ctx,
            "setup",
            "company",
            st::id_of(&company).expect("id"),
            st::version_of(&company),
            &st::rec(json!({ "allow_negative_stock": true })),
            &[],
        )
        .await
        .expect("negative stock");
        shop.save(
            json!({ "kind": "sale", "party_id": shop.customer, "date": "2026-03-04",
            "lines": [{ "item_id": lamp, "qty": "1", "unit_price_minor": "2000" }] }),
        )
        .await;
        shop
    }

    fn admin(&self) -> &Actor {
        &self.h.admin
    }

    async fn call(&self, id: &str, v: Value) -> Value {
        self.h
            .call(self.admin(), id, v)
            .await
            .unwrap_or_else(|e| panic!("{id}: {e} {}", e.body))
    }

    async fn save(&self, mut v: Value) -> Value {
        v["post"] = json!(true);
        self.call("sb_trade.invoice.save", v).await
    }

    async fn report(&self, id: &str) -> Value {
        self.call(id, json!({ "from": "2026-03-01", "to": "2026-03-31" }))
            .await
    }
}

fn row<'a>(r: &'a Value, name: &str) -> &'a Value {
    r["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .find(|x| x["name"] == name)
        .unwrap_or_else(|| panic!("no row {name} in {r}"))
}

#[tokio::test]
async fn profit_day_book_and_shop_reports() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;

    // sales 3500 + 2000, one cup back at 1000, cost of 3 cups
    let p = s.report("sb_ledger.report.profit_loss").await;
    assert_eq!(row(&p, "Net sales")["amount"]["minor"], "4500", "{p}");
    assert_eq!(row(&p, "Gross profit")["amount"]["minor"], "3300", "{p}");
    assert_eq!(row(&p, "Net profit")["amount"]["minor"], "3300");
    assert_eq!(
        row(&p, "Goods bought in this period")["amount"]["minor"],
        "4000"
    );
    assert_eq!(p["cost_missing"], 1);
    // 4500 dinars at 1500 per dollar, in cents
    assert_eq!(row(&p, "Net sales")["second"]["unit"], "USD");
    assert_eq!(p["rate_missing"], false);

    let missing = s.report("sb_trade.report.sold_without_cost").await;
    assert_eq!(missing["rows"].as_array().map(Vec::len), Some(1));
    assert_eq!(missing["rows"][0]["name"], "Lamp");

    let book = s.report("sb_ledger.report.daybook").await;
    let kinds: Vec<&str> = book["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .filter_map(|r| r["kind"].as_str())
        .collect();
    assert_eq!(kinds, ["purchase", "sale", "sale", "sale"], "{book}");
    assert_eq!(book["rows"][1]["party"], "Customer");
    assert!(book["rows"][1]["doc_id"].is_string());

    let by = s.report("sb_trade.report.purchases_by_supplier").await;
    assert_eq!(row(&by, "Supplier")["amount"]["minor"], "4000");
    let by = s.report("sb_trade.report.purchases_by_item").await;
    assert_eq!(row(&by, "Cup")["avg"]["minor"], "400");
    let by = s.report("sb_trade.report.sales_by_category").await;
    assert_eq!(row(&by, "Light")["amount"]["minor"], "2000");
    let by = s.report("sb_trade.report.sales_by_seller").await;
    assert_eq!(by["totals"]["amount"]["minor"], "4500", "{by}");
    let by = s.report("sb_trade.report.sales_by_hour").await;
    assert_eq!(by["totals"]["count"], "2");
    let by = s.report("sb_trade.report.sales_by_weekday").await;
    // 2 March 2026 is a Monday, two days after Saturday
    assert_eq!(by["rows"][0]["name"], "weekday_2", "{by}");
    let due = s.report("sb_trade.report.unpaid_invoices").await;
    // the return not paid back comes off what its invoice still owes
    assert_eq!(due["totals"]["left"]["minor"], "4500", "{due}");
    let off = s.report("sb_trade.report.discounts_given").await;
    assert_eq!(off["totals"]["discount"]["minor"], "500");
    let back = s.report("sb_trade.report.returns").await;
    assert_eq!(back["rows"][0]["kind"], "sale_return");

    let spent = s.report("sb_ledger.report.expenses_by_category").await;
    assert_eq!(spent["totals"]["amount"]["minor"], "0", "{spent}");
    let balances = s.report("sb_ledger.report.account_balances").await;
    assert!(
        balances["rows"].as_array().is_some_and(|r| !r.is_empty()),
        "{balances}"
    );
}

#[tokio::test]
async fn foreign_lines_drafts_and_the_account_ledger() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let cash = s.books.account("cash").to_string();
    let capital = make(
        &s.h,
        "ledger",
        "account",
        json!({ "code": "3900", "name": "Owner", "type": "equity", "unit": s.books.iqd.to_string() }),
    )
    .await;
    let till = make(
        &s.h,
        "ledger",
        "account",
        json!({ "code": "1190", "name": "Dollar box", "type": "asset", "unit": s.books.usd.to_string() }),
    )
    .await;

    // 10 dollars at 1500 put in by the owner
    let lines = json!([
        { "account_id": till, "debit_minor": "1000", "credit_minor": "0", "unit": "USD", "rate": "1500" },
        { "account_id": capital, "debit_minor": "0", "credit_minor": "15000" },
    ]);
    let draft = s
        .call(
            "sb_ledger.journal.draft_save",
            json!({ "date": "2026-03-05", "memo": "owner", "lines": lines }),
        )
        .await;
    let before = s
        .call("sb_ledger.ledger.page", json!({ "account_id": till }))
        .await;
    assert_eq!(before["total"], 0, "a draft never touches the ledger");
    let listed = s.call("sb_ledger.journal.draft_list", json!({})).await;
    assert_eq!(listed[0]["lines"][0]["rate"], "1500", "{listed}");
    s.call("sb_ledger.journal.draft_post", json!({ "id": draft["id"] }))
        .await;
    let listed = s.call("sb_ledger.journal.draft_list", json!({})).await;
    assert_eq!(listed.as_array().map(Vec::len), Some(0));

    let page = s
        .call("sb_ledger.ledger.page", json!({ "account_id": till }))
        .await;
    assert_eq!(page["closing"]["minor"], "15000", "{page}");
    assert_eq!(
        page["rows"][0]["own"],
        json!({ "unit": "USD", "minor": "1000" })
    );
    assert_eq!(
        page["holdings"][0],
        json!({ "unit": "USD", "minor": "1000" })
    );

    // an unbalanced draft is refused at posting and stays
    let bad = s
        .call(
            "sb_ledger.journal.draft_save",
            json!({ "date": "2026-03-05", "lines": [{ "account_id": cash, "debit_minor": "5" }] }),
        )
        .await;
    s.h.call(
        s.admin(),
        "sb_ledger.journal.draft_post",
        json!({ "id": bad["id"] }),
    )
    .await
    .expect_err("one line");
    let listed = s.call("sb_ledger.journal.draft_list", json!({})).await;
    assert_eq!(listed.as_array().map(Vec::len), Some(1));
    s.call("sb_ledger.journal.draft_delete", json!({ "id": bad["id"] }))
        .await;

    // opening balance, running balance and paging
    for (day, amount) in [
        ("2026-03-06", "100"),
        ("2026-03-07", "200"),
        ("2026-03-08", "300"),
    ] {
        s.call(
            "sb_ledger.journal.post",
            json!({ "date": day, "memo": format!("m{amount}"), "lines": [
            { "account_id": cash, "debit_minor": amount },
            { "account_id": capital, "credit_minor": amount },
        ] }),
        )
        .await;
    }
    let page = s
        .call(
            "sb_ledger.ledger.page",
            json!({ "account_id": cash, "from": "2026-03-07", "offset": 1, "limit": 1 }),
        )
        .await;
    assert_eq!(page["opening"]["minor"], "100", "{page}");
    assert_eq!(page["closing"]["minor"], "600");
    assert_eq!(page["total"], 2);
    assert_eq!(page["rows"][0]["balance"]["minor"], "600");
    let found = s
        .call(
            "sb_ledger.ledger.page",
            json!({ "account_id": cash, "search": "m200" }),
        )
        .await;
    assert_eq!(found["total"], 1);
    assert_eq!(found["rows"][0]["balance"]["minor"], "300");
    // counted back from today: the newest page first, its rows still oldest first
    let last = s
        .call(
            "sb_ledger.ledger.page",
            json!({ "account_id": cash, "latest": true, "limit": 2 }),
        )
        .await;
    assert_eq!(last["rows"][0]["balance"]["minor"], "300", "{last}");
    assert_eq!(last["rows"][1]["balance"]["minor"], "600");
    let earlier = s
        .call(
            "sb_ledger.ledger.page",
            json!({ "account_id": cash, "latest": true, "offset": 2, "limit": 2 }),
        )
        .await;
    assert_eq!(earlier["rows"][0]["balance"]["minor"], "100", "{earlier}");

    // the clearing lines of the dollars do not double the entry in the day book
    let book = s.report("sb_ledger.report.daybook").await;
    let owner = book["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .find(|r| r["memo"] == "owner")
        .unwrap_or_else(|| panic!("{book}"));
    assert_eq!(owner["amount"]["minor"], "15000", "{book}");
}

#[tokio::test]
async fn costs_read_positive_and_debts_follow_returns_and_age() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let cash = s.books.account("cash").to_string();
    let rent = make(
        &s.h,
        "ledger",
        "account",
        json!({ "code": "5900", "name": "Rent", "type": "expense", "unit": s.books.iqd.to_string() }),
    )
    .await;
    s.call(
        "sb_ledger.journal.post",
        json!({ "date": "2026-03-05", "memo": "rent", "lines": [
        { "account_id": rent, "debit_minor": "300" },
        { "account_id": cash, "credit_minor": "300" },
    ] }),
    )
    .await;
    let p = s.report("sb_ledger.report.profit_loss").await;
    let rows = p["rows"].as_array().expect("rows");
    let gross = rows
        .iter()
        .position(|r| r["name"] == "Gross profit")
        .expect("gross");
    assert_eq!(
        rows[gross - 1]["amount"]["minor"],
        "1200",
        "cost of goods: {p}"
    );
    assert_eq!(row(&p, "Rent")["amount"]["minor"], "300", "{p}");
    assert_eq!(row(&p, "Total expenses")["amount"]["minor"], "300");
    assert_eq!(row(&p, "Net profit")["amount"]["minor"], "3000");

    // bought on credit and all sent back: nothing more is owed for it
    let supplier = st::find_one(
        &s.h.ctx(&s.h.admin),
        "party",
        "party",
        json!({ "code": "S-1" }),
    )
    .await
    .expect("read")
    .expect("supplier");
    let supplier = st::id_of(&supplier).expect("id").to_string();
    let cup = st::find_one(
        &s.h.ctx(&s.h.admin),
        "stock",
        "item",
        json!({ "code": "CUP" }),
    )
    .await
    .expect("read")
    .expect("cup");
    let lines = json!([{ "item_id": st::id_of(&cup).expect("id").to_string(), "qty": "1", "unit_price_minor": "100" }]);
    let bought = s
        .save(json!({ "kind": "purchase", "party_id": supplier, "date": "2026-03-06", "lines": lines }))
        .await;
    s.save(
        json!({ "kind": "purchase_return", "party_id": supplier, "date": "2026-03-07",
        "return_of": bought["id"], "lines": lines }),
    )
    .await;
    let by = s.report("sb_trade.report.purchases_by_supplier").await;
    assert_eq!(row(&by, "Supplier")["amount"]["minor"], "4000", "{by}");
    assert_eq!(row(&by, "Supplier")["open"]["minor"], "4000", "{by}");

    // an old debt stays on the list, beside what the customer owes on the whole account
    let due = s
        .call(
            "sb_trade.report.unpaid_invoices",
            json!({ "from": "2026-03-20", "to": "2026-03-31" }),
        )
        .await;
    assert_eq!(due["as_of"], true);
    assert_eq!(due["totals"]["left"]["minor"], "4500", "{due}");
    assert_eq!(due["rows"][0]["owes"]["minor"], "4500", "{due}");
}
