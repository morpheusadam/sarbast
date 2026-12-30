//! The books stay true when a shop changes its mind: purchases edited or voided after goods were
//! sold, returns of dollar invoices, edits of sales, rates, locks, club points, warehouses,
//! cheques, and a long seeded run of mixed work checked after every step.
//! The base unit of the fixture is IQD (no decimals); dollars have cents.

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_posting::{keys, st};
use sarbast_testkit::fixtures::{Books, basic_books};
use sarbast_testkit::harness;
use sarbast_testkit::{ApiError, Harness};
use serde_json::{Value, json};
use sotun_store::Record;
use std::collections::HashMap;
use uuid::Uuid;

struct Shop {
    h: Harness,
    books: Books,
    supplier: String,
    customer: String,
    items: Vec<String>,
    till: String,
    till_usd: String,
    main: String,
    back: String,
}

fn id(v: &Value) -> String {
    v["id"].as_str().expect("id").to_string()
}

fn minor(v: &Value) -> i128 {
    v["minor"].as_str().expect("money").parse().expect("number")
}

impl Shop {
    async fn open(h: Harness) -> Shop {
        let ctx = h.ctx(&h.admin);
        let books = basic_books(&ctx).await;
        let make = async |app: &str, model: &str, v: Value| {
            let r = st::create(&ctx, app, model, &st::rec(v), &[])
                .await
                .expect("create");
            st::id_of(&r).expect("id").to_string()
        };
        let who = |code: &str, kind: &str| json!({"code": code, "name": code, "kind": kind, "active": true});
        let supplier = make("party", "party", who("S-1", "supplier")).await;
        let customer = make("party", "party", who("C-1", "customer")).await;
        let mut items = Vec::new();
        for code in ["CUP", "PLATE"] {
            let v = json!({"code": code, "name": code, "kind": "goods", "uom": "pcs",
                           "sale_price_minor": "1000", "track_stock": true});
            items.push(make("stock", "item", v).await);
        }
        let dollars = make(
            "ledger",
            "account",
            json!({"code": "1190", "name": "Dollars", "type": "asset", "unit": books.usd.to_string()}),
        )
        .await;
        let mut tills = Vec::new();
        for (name, unit, account) in [
            ("Till", books.iqd, books.account(keys::CASH).to_string()),
            ("Dollars", books.usd, dollars),
        ] {
            let v = json!({"code": name, "name": name, "kind": "cash", "unit": unit.to_string(),
                           "account": account, "active": true});
            tills.push(make("money", "cash_account", v).await);
        }
        let back = h
            .call(&h.admin, "sb_stock.warehouse.save", json!({"name": "Back"}))
            .await
            .expect("warehouse");
        let back = id(&back);
        let main = st::list_all(&ctx, "stock", "warehouse", None, &[])
            .await
            .expect("warehouses")
            .iter()
            .map(|w| st::id_of(w).expect("id").to_string())
            .find(|w| *w != back);
        let till_usd = tills.pop().expect("dollars");
        let mut shop = Shop {
            books,
            supplier,
            customer,
            items,
            till: tills.pop().expect("till"),
            till_usd,
            main: main.unwrap_or_default(),
            back,
            h,
        };
        if shop.main.is_empty() {
            // the main warehouse is made by the first movement
            let inv = shop.buy("1", "1").await;
            shop.call(
                "sb_trade.invoice.void",
                json!({"id": inv["id"], "reason": "wrong"}),
            )
            .await
            .expect("void");
            let back = shop.back.clone();
            shop.main = st::list_all(&ctx, "stock", "warehouse", None, &[])
                .await
                .expect("warehouses")
                .iter()
                .map(|w| st::id_of(w).expect("id").to_string())
                .find(|w| *w != back)
                .unwrap_or_default();
        }
        shop.edition("inventory").await;
        shop
    }

    async fn edition(&self, profile: &str) {
        let ctx = self.h.ctx(&self.h.admin);
        let co = st::list(&ctx, "setup", "company", None, &[], 1)
            .await
            .expect("company")
            .remove(0);
        st::update(
            &ctx,
            "setup",
            "company",
            st::id_of(&co).expect("id"),
            st::version_of(&co),
            &st::rec(json!({ "edition_profile": profile })),
            &[],
        )
        .await
        .expect("edition");
    }

    async fn call(&self, cap: &str, v: Value) -> Result<Value, ApiError> {
        self.h.call(&self.h.admin, cap, v).await
    }

    async fn must(&self, cap: &str, v: Value) -> Value {
        self.call(cap, v.clone())
            .await
            .unwrap_or_else(|e| panic!("{cap} {v}: {e} {}", e.body))
    }

    async fn get(&self, id: &Value) -> Value {
        self.must("sb_trade.invoice.get", json!({"id": id})).await
    }

    async fn save(&self, mut v: Value) -> Value {
        v["date"] = json!("2026-03-01");
        v["post"] = json!(true);
        let saved = self.must("sb_trade.invoice.save", v).await;
        self.get(&saved["id"]).await
    }

    async fn refused(&self, mut v: Value) -> String {
        v["date"] = json!("2026-03-01");
        v["post"] = json!(true);
        let e = self
            .call("sb_trade.invoice.save", v)
            .await
            .expect_err("must be refused");
        e.body["errors"][0]["code"]
            .as_str()
            .unwrap_or("")
            .to_string()
    }

    fn line(&self, qty: &str, price: &str) -> Value {
        json!({"item_id": self.items[0], "qty": qty, "unit_price_minor": price})
    }

    async fn buy(&self, qty: &str, price: &str) -> Value {
        self.save(json!({"kind": "purchase", "party_id": self.supplier,
                         "lines": [self.line(qty, price)]}))
            .await
    }

    async fn sell(&self, qty: &str, price: &str) -> Value {
        self.save(json!({"kind": "sale", "party_id": self.customer,
                         "lines": [self.line(qty, price)]}))
            .await
    }

    async fn sell_usd(&self, qty: &str, cents: &str) -> Value {
        self.save(json!({"kind": "sale", "party_id": self.customer,
                         "doc_unit": "USD", "rate": "1300", "owed_in_doc": true,
                         "lines": [self.line(qty, cents)]}))
            .await
    }

    async fn lines_of(&self, filter: Option<Value>) -> Vec<Record> {
        let ctx = self.h.ctx(&self.h.admin);
        st::list_all(&ctx, "ledger", "journal_line", filter, &[])
            .await
            .expect("lines")
    }

    /// How many cost true-up entries the books hold.
    async fn cost_entries(&self) -> usize {
        let ctx = self.h.ctx(&self.h.admin);
        let filter = Some(json!({ "source_kind": "stock.cost" }));
        st::list_all(&ctx, "ledger", "journal_entry", filter, &[])
            .await
            .expect("entries")
            .len()
    }

    /// Balance of an account in base money.
    async fn base(&self, key: &str) -> i128 {
        let ctx = self.h.ctx(&self.h.admin);
        let found = st::find_one(&ctx, "ledger", "account", json!({"system_key": key}))
            .await
            .expect("account");
        // accounts that are only made when first needed have nothing on them until then
        let Some(account) = found else { return 0 };
        let filter = json!({"account": st::id_of(&account).expect("id").to_string()});
        self.lines_of(Some(filter))
            .await
            .iter()
            .map(|l| st::minor_of(l, "base_debit_minor") - st::minor_of(l, "base_credit_minor"))
            .sum()
    }

    /// What one party owes on AR and AP together, in `unit` (and in base money).
    async fn owes(&self, party: &str, unit: Uuid) -> (i128, i128) {
        let mut out = (0, 0);
        for key in [keys::AR, keys::AP] {
            let filter = json!({"account": self.books.account(key).to_string(),
                                "party": party, "unit": unit.to_string()});
            for l in self.lines_of(Some(filter)).await {
                out.0 += st::minor_of(&l, "debit_minor") - st::minor_of(&l, "credit_minor");
                out.1 +=
                    st::minor_of(&l, "base_debit_minor") - st::minor_of(&l, "base_credit_minor");
            }
        }
        out
    }

    async fn cost(&self, item: &str) -> i128 {
        let ctx = self.h.ctx(&self.h.admin);
        let r = st::get(&ctx, "stock", "item", item.parse().expect("id"))
            .await
            .expect("item");
        st::minor_of(&r, "cost_minor")
    }

    async fn on_hand(&self, item: &str) -> Decimal {
        let ctx = self.h.ctx(&self.h.admin);
        sarbast_stock::item::on_hand(&ctx, item.parse().expect("id"))
            .await
            .expect("stock")
    }

    async fn on_hand_in(&self, item: &str, warehouse: &str) -> Decimal {
        let ctx = self.h.ctx(&self.h.admin);
        sarbast_stock::item::on_hand_in(
            &ctx,
            item.parse().expect("id"),
            warehouse.parse().expect("id"),
        )
        .await
        .expect("stock")
    }

    /// What the goods on the shelves are worth at their average cost.
    async fn stock_value(&self) -> i128 {
        let mut sum = 0;
        for i in &self.items {
            sum += sarbast_stock::moves::value_of(self.on_hand(i).await, self.cost(i).await);
        }
        sum
    }

    async fn inventory_matches_the_shelves(&self) {
        // what a whole-number average cannot carry is booked at once, so nothing is left over
        let gap = self.base(keys::INVENTORY).await - self.stock_value().await;
        assert_eq!(gap, 0, "inventory is {gap} away from the shelves");
    }
}

#[tokio::test]
async fn a_purchase_corrected_after_goods_were_sold_keeps_the_average_and_the_books() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let bought = s.buy("10", "100").await;
    s.sell("8", "300").await;
    s.save(
        json!({"kind": "purchase", "party_id": s.supplier, "replaces": bought["id"],
                  "lines": [s.line("10", "200")]}),
    )
    .await;
    assert_eq!(s.cost(&s.items[0]).await, 200);
    s.inventory_matches_the_shelves().await;
    assert_eq!(s.base(keys::COGS).await, 1600);

    // a price typed ten times too high, sold from, then voided
    let typo = s.buy("10", "2000").await;
    s.sell("5", "3000").await;
    // seven are left of the ten it brought: taking them back waits for more on the shelf
    let void = json!({"id": typo["id"], "reason": "wrong price"});
    let short = s.call("sb_trade.invoice.void", void.clone()).await;
    assert_eq!(short.expect_err("gone out").code, "insufficient_stock");
    s.buy("5", "200").await;
    s.must("sb_trade.invoice.void", void).await;
    s.inventory_matches_the_shelves().await;
    assert!(s.cost(&s.items[0]).await >= 0);
}

#[tokio::test]
async fn a_return_of_a_dollar_sale_is_booked_in_dollars_at_the_sales_rate() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "400").await;
    let sold = s.sell_usd("4", "500").await;
    // what an old screen sends: a price and no currency
    let back = s
        .save(
            json!({"kind": "sale_return", "party_id": s.customer, "return_of": sold["id"],
                     "lines": [s.line("4", "500")]}),
        )
        .await;
    assert_eq!(back["doc_unit"], "USD", "{back}");
    assert_eq!(s.owes(&s.customer, s.books.usd).await, (0, 0));
    assert_eq!(s.owes(&s.customer, s.books.iqd).await, (0, 0));
    s.inventory_matches_the_shelves().await;
}

#[tokio::test]
async fn returning_everything_in_parts_refunds_exactly_what_was_charged() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "400").await;
    let mut line = s.line("3", "1000");
    line["discount_minor"] = json!("1");
    line["tax_rate"] = json!("7");
    let sold = s
        .save(
            json!({"kind": "sale", "party_id": s.customer, "discount_minor": "10",
                     "lines": [line]}),
        )
        .await;
    for _ in 0..3 {
        s.save(
            json!({"kind": "sale_return", "party_id": s.customer, "return_of": sold["id"],
                      "lines": [{"item_id": s.items[0], "qty": "1"}]}),
        )
        .await;
    }
    assert_eq!(s.owes(&s.customer, s.books.iqd).await, (0, 0));
    s.inventory_matches_the_shelves().await;
}

#[tokio::test]
async fn a_corrected_sale_keeps_the_cost_it_was_sold_at() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "100").await;
    let sold = s.sell("5", "1000").await;
    // ten units worth 2000 afterwards: an average in whole money, so the shelf can match
    s.buy("5", "400").await;
    s.save(
        json!({"kind": "sale", "party_id": s.customer, "replaces": sold["id"],
                  "lines": [s.line("5", "900")]}),
    )
    .await;
    assert_eq!(s.base(keys::COGS).await, 500);
    s.inventory_matches_the_shelves().await;
}

#[tokio::test]
async fn a_paid_dollar_invoice_keeps_its_rate_and_leaves_nothing_behind() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "400").await;
    let sold = s.sell_usd("4", "500").await;
    s.must(
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till_usd,
               "amount_minor": "2000", "rate": "1400", "invoice_id": sold["id"],
               "date": "2026-03-02"}),
    )
    .await;
    let code = s
        .refused(
            json!({"kind": "sale", "party_id": s.customer, "replaces": sold["id"],
                        "doc_unit": "USD", "rate": "1500", "owed_in_doc": true,
                        "lines": [s.line("4", "500")]}),
        )
        .await;
    assert_eq!(code, "invoice.edit.rate_paid");
    s.must(
        "sb_trade.invoice.void",
        json!({"id": sold["id"], "with_payments": true, "reason": "wrong"}),
    )
    .await;
    assert_eq!(s.owes(&s.customer, s.books.usd).await, (0, 0));
}

#[tokio::test]
async fn two_people_at_once_cannot_change_pay_or_sell_the_same_thing_twice() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("5", "100").await;
    let sold = s.sell("2", "1000").await;
    let edit = |price: &str| {
        json!({"kind": "sale", "party_id": s.customer, "replaces": sold["id"], "post": true,
               "date": "2026-03-01", "lines": [s.line("2", price)]})
    };
    let (a, b) = tokio::join!(
        s.call("sb_trade.invoice.save", edit("900")),
        s.call("sb_trade.invoice.save", edit("800"))
    );
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    let new = a.or(b).expect("one edit");

    let pay = json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
                     "amount_minor": s.get(&new["id"]).await["total"]["minor"],
                     "invoice_id": new["id"], "date": "2026-03-02"});
    let (a, b) = tokio::join!(
        s.call("sb_money.payment.save", pay.clone()),
        s.call("sb_money.payment.save", pay.clone())
    );
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);

    let last = json!({"kind": "sale", "party_id": s.customer, "post": true,
                      "date": "2026-03-02", "lines": [s.line("3", "1000")]});
    let (a, b) = tokio::join!(
        s.call("sb_trade.invoice.save", last.clone()),
        s.call("sb_trade.invoice.save", last.clone())
    );
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    assert_eq!(s.on_hand(&s.items[0]).await, Decimal::ZERO);
    s.inventory_matches_the_shelves().await;
}

#[tokio::test]
async fn a_corrected_sale_keeps_the_club_discount() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "100").await;
    s.must(
        "sb_party.club.rules_save",
        json!({"enabled": true, "earn_per": "1000000", "redeem_per": "100", "levels": []}),
    )
    .await;
    s.must(
        "sb_party.club.add_points",
        json!({"id": s.customer, "points": "3", "date": "2026-03-01"}),
    )
    .await;
    let sold = s
        .save(
            json!({"kind": "sale", "party_id": s.customer, "club_redeem_points": "3",
                     "lines": [s.line("2", "1000")]}),
        )
        .await;
    assert_eq!(minor(&sold["total"]), 1700);
    let new = s
        .save(
            json!({"kind": "sale", "party_id": s.customer, "replaces": sold["id"],
                     "lines": [s.line("2", "1000")]}),
        )
        .await;
    assert_eq!(minor(&new["total"]), 1700, "{new}");
    assert_eq!(minor(&new["club_discount"]), 300);
}

#[tokio::test]
async fn returned_goods_go_back_to_the_warehouse_of_the_invoice() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let item = s.items[0].clone();
    s.save(
        json!({"kind": "purchase", "party_id": s.supplier, "warehouse_id": s.back,
                  "lines": [s.line("5", "100")]}),
    )
    .await;
    let sold = s
        .save(
            json!({"kind": "sale", "party_id": s.customer, "warehouse_id": s.back,
                     "lines": [s.line("2", "1000")]}),
        )
        .await;
    s.save(
        json!({"kind": "sale_return", "party_id": s.customer, "return_of": sold["id"],
                  "lines": [{"item_id": item, "qty": "2"}]}),
    )
    .await;
    assert_eq!(s.on_hand_in(&item, &s.back).await, Decimal::from(5));
}

#[tokio::test]
async fn a_dollar_cheque_passed_to_the_supplier_leaves_nothing_in_cheques_on_hand() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    pass_a_dollar_cheque_on(&s).await;
    assert_eq!(s.base(keys::CHEQUES_ON_HAND).await, 0);
}

/// Outside Sales & Inventory the cheque leaves at the rate of the day it is passed on.
#[tokio::test]
async fn in_the_gold_edition_a_passed_cheque_is_valued_on_the_day_it_leaves() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.edition("gold").await;
    pass_a_dollar_cheque_on(&s).await;
    // the account is made by the first cheque, so the fixture's list does not hold it
    let ctx = s.h.ctx(&s.h.admin);
    let filter = json!({ "system_key": keys::CHEQUES_ON_HAND });
    let account = st::find_one(&ctx, "ledger", "account", filter)
        .await
        .expect("find")
        .expect("cheques on hand");
    let filter = json!({"account": st::id_of(&account).expect("id").to_string()});
    let left: i128 = s
        .lines_of(Some(filter))
        .await
        .iter()
        .map(|l| st::minor_of(l, "base_debit_minor") - st::minor_of(l, "base_credit_minor"))
        .sum();
    assert_ne!(left, 0);
}

/// A dollar cheque comes in at 1400 and goes to the supplier when the day's rate is 1500.
async fn pass_a_dollar_cheque_on(s: &Shop) {
    s.buy("10", "400").await;
    let sold = s.sell_usd("4", "500").await;
    s.must(
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till_usd,
               "amount_minor": "2000", "rate": "1400", "invoice_id": sold["id"],
               "date": "2026-03-02", "method": "cheque", "cheque_number": "77"}),
    )
    .await;
    let ctx = s.h.ctx(&s.h.admin);
    let cheques = st::list_all(&ctx, "money", "cheque", None, &[])
        .await
        .expect("cheques");
    let cheque = st::id_of(&cheques[0]).expect("id").to_string();
    s.must(
        "sb_money.rate.set",
        json!({"code": "USD", "rate": "1500", "date": "2026-03-03"}),
    )
    .await;
    s.must(
        "sb_money.cheque.endorse",
        json!({"id": cheque, "party_id": s.supplier, "date": "2026-03-03"}),
    )
    .await;
}

#[tokio::test]
async fn goods_sold_before_they_were_bought_are_costed_when_they_arrive() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let ctx = s.h.ctx(&s.h.admin);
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
        &st::rec(json!({ "allow_negative_stock": true })),
        &[],
    )
    .await
    .expect("allow_negative_stock");
    s.sell("5", "1000").await;
    s.buy("10", "100").await;
    assert_eq!(s.base(keys::COGS).await, 500);
    s.inventory_matches_the_shelves().await;
}

#[tokio::test]
async fn one_invoice_is_returned_once_even_when_two_people_try_together() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("20", "100").await;
    let back = |sold: &Value| {
        json!({"kind": "sale_return", "party_id": s.customer, "return_of": sold["id"],
               "post": true, "date": "2026-03-02",
               "lines": [{"item_id": s.items[0], "qty": "2"}]})
    };
    for _ in 0..3 {
        let sold = s.sell("2", "1000").await;
        let (a, b) = tokio::join!(
            s.call("sb_trade.invoice.save", back(&sold)),
            s.call("sb_trade.invoice.save", back(&sold))
        );
        assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);

        let sold = s.sell("2", "1000").await;
        let (a, b) = tokio::join!(
            s.call("sb_trade.invoice.save", back(&sold)),
            s.call(
                "sb_trade.invoice.void",
                json!({"id": sold["id"], "reason": "wrong"})
            )
        );
        assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    }
    s.inventory_matches_the_shelves().await;
}

#[tokio::test]
async fn a_return_gives_back_the_line_it_names() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let item = s.items[0].clone();
    for place in [None, Some(&s.back)] {
        let mut v = json!({"kind": "purchase", "party_id": s.supplier,
                           "lines": [s.line("5", "100")]});
        if let Some(w) = place {
            v["warehouse_id"] = json!(w);
        }
        s.save(v).await;
    }
    let mut cheap = s.line("1", "100");
    cheap["warehouse_id"] = json!(s.back);
    let sold = s
        .save(json!({"kind": "sale", "party_id": s.customer,
                     "lines": [s.line("1", "1000"), cheap]}))
        .await;
    let back = |seq: u32| {
        json!({"kind": "sale_return", "party_id": s.customer, "return_of": sold["id"],
               "lines": [{"item_id": item, "qty": "1", "return_seq": seq}]})
    };
    let second = s.save(back(2)).await;
    assert_eq!(second["total"]["minor"], "100", "{second}");
    assert_eq!(s.on_hand_in(&item, &s.back).await, Decimal::from(5));
    let now = s.get(&sold["id"]).await;
    assert_eq!(now["lines"][0]["returnable_qty"], "1", "{now}");
    assert_eq!(now["lines"][1]["returnable_qty"], "0", "{now}");
    assert_eq!(s.refused(back(2)).await, "invoice.return.qty");
    let first = s.save(back(1)).await;
    assert_eq!(first["total"]["minor"], "1000", "{first}");
    assert_eq!(s.owes(&s.customer, s.books.iqd).await, (0, 0));
    s.inventory_matches_the_shelves().await;
}

#[tokio::test]
async fn a_dollar_debt_paid_off_by_a_return_keeps_no_dinars() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "400").await;
    let first = s.sell_usd("4", "500").await;
    let second = s
        .save(
            json!({"kind": "sale", "party_id": s.customer, "doc_unit": "USD",
                     "rate": "1500", "owed_in_doc": true, "lines": [s.line("4", "500")]}),
        )
        .await;
    s.must(
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till_usd,
               "amount_minor": "2000", "rate": "1400", "invoice_id": first["id"],
               "date": "2026-03-02"}),
    )
    .await;
    s.save(
        json!({"kind": "sale_return", "party_id": s.customer, "return_of": second["id"],
               "lines": [{"item_id": s.items[0], "qty": "4"}]}),
    )
    .await;
    assert_eq!(s.owes(&s.customer, s.books.usd).await, (0, 0));
}

#[tokio::test]
async fn a_payment_voided_while_its_invoice_is_edited_stays_voided() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("20", "100").await;
    for _ in 0..4 {
        let sold = s.sell("1", "1000").await;
        let paid = s
            .must(
                "sb_money.payment.save",
                json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till,
                       "amount_minor": "400", "invoice_id": sold["id"], "date": "2026-03-02"}),
            )
            .await;
        let edit = json!({"kind": "sale", "party_id": s.customer, "replaces": sold["id"],
                          "post": true, "date": "2026-03-01", "lines": [s.line("1", "900")]});
        let (new, voided) = tokio::join!(
            s.call("sb_trade.invoice.save", edit),
            s.call(
                "sb_money.payment.void",
                json!({"id": paid["id"], "reason": "wrong", "date": "2026-03-02"})
            )
        );
        let new = new.expect("edit");
        voided.expect("void");
        assert_eq!(s.get(&new["id"]).await["paid"]["minor"], "0");
    }
}

#[tokio::test]
async fn work_on_thousands_of_items_takes_one_hold_not_thousands() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let ctx = s.h.ctx(&s.h.admin);
    let many: Vec<Uuid> = (0..2000).map(|_| Uuid::now_v7()).collect();
    let held: i64 = sotun_engine::unit(&ctx, async {
        sarbast_stock::moves::lock(&ctx, &many).await?;
        // what comes after, one row at a time, takes nothing more
        sarbast_stock::moves::lock(&ctx, &[Uuid::now_v7()]).await?;
        let pool = ctx.resource::<sqlx::PgPool>()?;
        let mut tx = sotun_db::begin(&pool, &ctx.principal).await?;
        let held = sqlx::query_scalar(
            "select count(*) from pg_locks \
             where locktype = 'advisory' and pid = pg_backend_pid()",
        )
        .fetch_one(tx.conn())
        .await?;
        tx.commit().await?;
        Ok(held)
    })
    .await
    .expect("unit");
    assert_eq!(held, 1);
}

/// A tiny repeatable random source: the same seed plays the same shop day.
struct Dice(u64);

impl Dice {
    fn below(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((self.0 >> 33) % n as u64) as usize
    }
}

/// Everything the books must say after any step.
async fn check(s: &Shop, step: &str, last: &mut (i128, i128)) {
    let ctx = s.h.ctx(&s.h.admin);
    // 1. every unit of every entry balances, and so does its base money
    let mut entries: HashMap<(String, String), (i128, i128)> = HashMap::new();
    for l in s.lines_of(None).await {
        let text = |k: &str| {
            st::uuid_of(&l, k)
                .map(|u| u.to_string())
                .unwrap_or_default()
        };
        let e = entries.entry((text("entry"), text("unit"))).or_default();
        e.0 += st::minor_of(&l, "debit_minor") - st::minor_of(&l, "credit_minor");
        let e = entries.entry((text("entry"), "base".into())).or_default();
        e.1 += st::minor_of(&l, "base_debit_minor") - st::minor_of(&l, "base_credit_minor");
    }
    for (key, (unit, base)) in entries {
        assert_eq!((unit, base), (0, 0), "{step}: entry {key:?}");
    }
    // 2. no stock below zero, in any warehouse
    let mut units_held = 0;
    for item in &s.items {
        for w in [&s.main, &s.back] {
            let n = s.on_hand_in(item, w).await;
            assert!(n >= Decimal::ZERO, "{step}: stock {n}");
        }
        units_held += s.on_hand(item).await.to_i128().expect("whole");
    }
    // 3. the inventory account moves exactly with the value on the shelves; the whole-number
    //    average may be off by half a minor unit for each unit held, before and after
    let gap = s.base(keys::INVENTORY).await - s.stock_value().await;
    let slack = units_held + last.1 + 4;
    assert!(
        (gap - last.0).abs() <= slack,
        "{step}: inventory and shelves drifted from {} to {gap}",
        last.0
    );
    *last = (gap, units_held);
    // 4. each party's sub-ledger is its live invoices less the money received and paid
    let mut expected: HashMap<(Uuid, Uuid), i128> = HashMap::new();
    let invoices = st::list_all(
        &ctx,
        "trade",
        "invoice",
        Some(json!({"state": "posted"})),
        &[],
    )
    .await
    .expect("invoices");
    let mut owed_units = HashMap::new();
    for r in &invoices {
        let foreign = st::uuid_of(r, "owed_unit");
        let unit = foreign
            .or_else(|| st::uuid_of(r, "unit"))
            .unwrap_or(s.books.iqd);
        let (total, paid) = match foreign {
            Some(_) => ("doc_total_minor", "paid_doc_minor"),
            None => ("total_minor", "paid_minor"),
        };
        let (total, paid) = (st::minor_of(r, total), st::minor_of(r, paid));
        // 5. never over-paid
        assert!(
            (0..=total).contains(&paid),
            "{step}: paid {paid} of {total}"
        );
        owed_units.insert(st::id_of(r).expect("id"), unit);
        let sign = match st::str_of(r, "kind") {
            Some("sale" | "purchase_return") => 1,
            _ => -1,
        };
        if let Some(p) = st::uuid_of(r, "party") {
            *expected.entry((p, unit)).or_default() += sign * total;
        }
    }
    let payments = st::list_all(
        &ctx,
        "money",
        "payment",
        Some(json!({"state": "posted"})),
        &[],
    )
    .await
    .expect("payments");
    for p in &payments {
        let Some(party) = st::uuid_of(p, "party") else {
            continue;
        };
        let settled = st::minor_of(p, "settled_minor");
        let (unit, amount) = match st::uuid_of(p, "invoice").and_then(|i| owed_units.get(&i)) {
            Some(u) if settled > 0 => (*u, settled),
            _ => (
                st::uuid_of(p, "unit").expect("unit"),
                st::minor_of(p, "amount_minor"),
            ),
        };
        let sign = if st::str_of(p, "kind") == Some("receipt") {
            -1
        } else {
            1
        };
        *expected.entry((party, unit)).or_default() += sign * amount;
    }
    for party in [&s.customer, &s.supplier] {
        for unit in [s.books.iqd, s.books.usd] {
            let (in_unit, base) = s.owes(party, unit).await;
            let want = expected
                .get(&(party.parse().expect("id"), unit))
                .copied()
                .unwrap_or(0);
            assert_eq!(in_unit, want, "{step}: sub-ledger in {unit}");
            if in_unit == 0 {
                assert_eq!(base, 0, "{step}: base money left behind on a settled debt");
            }
            if unit == s.books.iqd {
                assert_eq!(in_unit, base, "{step}: base money of a base debt");
            }
        }
    }
}

#[tokio::test]
async fn a_long_day_of_mixed_work_never_breaks_the_books() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let mut dice = Dice(20_261_229);
    // live invoices as (id, kind, dollars) and posted payments
    let mut invoices: Vec<(String, &str, bool)> = Vec::new();
    let mut payments: Vec<String> = Vec::new();
    let mut last = (0, 0);
    let mut done = [0usize; 10];
    for step in 0..300 {
        let what = dice.below(10);
        let item = s.items[dice.below(2)].clone();
        let qty = (dice.below(6) + 1).to_string();
        let usd = dice.below(3) == 0;
        let price = if usd {
            (dice.below(60) + 20).to_string()
        } else {
            (dice.below(300) + 200).to_string()
        };
        let pick = dice.below(invoices.len().max(1));
        let chosen = invoices.get(pick).cloned();
        let draft = |kind: &str, usd: bool| {
            let party = if kind.starts_with("sale") {
                &s.customer
            } else {
                &s.supplier
            };
            let warehouse = if qty == "1" { &s.back } else { &s.main };
            let mut v = json!({"kind": kind, "party_id": party, "post": true,
                               "date": "2026-03-01", "warehouse_id": warehouse,
                               "lines": [{"item_id": item, "qty": qty, "unit_price_minor": price}]});
            if usd {
                v["doc_unit"] = json!("USD");
                v["rate"] = json!("1300");
                v["owed_in_doc"] = json!(true);
            }
            v
        };
        let name = format!("step {step} op {what}");
        let result: Option<Result<Value, ApiError>> = match what {
            0 | 1 => {
                let kind = if what == 0 { "purchase" } else { "sale" };
                let r = s.call("sb_trade.invoice.save", draft(kind, usd)).await;
                if let Ok(v) = &r {
                    invoices.push((id(v), kind, usd));
                }
                Some(r)
            }
            2 => match chosen {
                Some((old, kind, was_usd)) if !kind.ends_with("return") => {
                    let mut v = draft(kind, was_usd);
                    v["replaces"] = json!(old);
                    let r = s.call("sb_trade.invoice.save", v).await;
                    if let Ok(v) = &r {
                        invoices[pick].0 = id(v);
                    }
                    Some(r)
                }
                _ => None,
            },
            3 => match chosen {
                Some((old, ..)) => {
                    let with = dice.below(2) == 0;
                    let r = s
                        .call(
                            "sb_trade.invoice.void",
                            json!({"id": old, "with_payments": with, "reason": "wrong"}),
                        )
                        .await;
                    if r.is_ok() {
                        invoices.remove(pick);
                    }
                    Some(r)
                }
                None => None,
            },
            4 => match chosen {
                Some((old, kind, _)) if !kind.ends_with("return") => {
                    let back = if kind == "sale" {
                        "sale_return"
                    } else {
                        "purchase_return"
                    };
                    let of = s.get(&json!(old)).await;
                    let first = &of["lines"][0];
                    let mut v = draft(back, false);
                    v["return_of"] = json!(old);
                    v["warehouse_id"] = Value::Null;
                    v["lines"] = json!([{"item_id": first["item_id"], "qty": "1"}]);
                    let r = s.call("sb_trade.invoice.save", v).await;
                    if let Ok(v) = &r {
                        invoices.push((id(v), back, false));
                    }
                    Some(r)
                }
                _ => None,
            },
            5 | 9 => match chosen {
                Some((inv, kind, usd)) => {
                    let of = s.get(&json!(inv)).await;
                    let total = if usd {
                        minor(&of["doc_total"]) - minor(&of["paid_doc"])
                    } else {
                        minor(&of["total"]) - minor(&of["paid"])
                    };
                    let (party, way) = match kind {
                        "sale" => (&s.customer, "receipt"),
                        "purchase" => (&s.supplier, "payment"),
                        "sale_return" => (&s.customer, "payment"),
                        _ => (&s.supplier, "receipt"),
                    };
                    let amount = (total / (dice.below(2) as i128 + 1)).max(1);
                    let cheque = what == 9 && way == "receipt";
                    let mut v = json!({"kind": way, "party_id": party, "invoice_id": inv,
                                       "account_id": if usd { &s.till_usd } else { &s.till },
                                       "amount_minor": amount.to_string(), "date": "2026-03-02"});
                    if usd {
                        v["rate"] = json!(if dice.below(2) == 0 { "1300" } else { "1450" });
                    }
                    if cheque {
                        v["method"] = json!("cheque");
                        v["cheque_number"] = json!(step.to_string());
                    }
                    let r = s.call("sb_money.payment.save", v).await;
                    if let Ok(v) = &r {
                        payments.push(id(v));
                    }
                    if cheque && r.is_ok() && dice.below(2) == 0 {
                        let ctx = s.h.ctx(&s.h.admin);
                        let held = st::list_all(
                            &ctx,
                            "money",
                            "cheque",
                            Some(json!({"status": "on_hand"})),
                            &[],
                        )
                        .await
                        .expect("cheques");
                        if let Some(c) = held.first() {
                            let c = st::id_of(c).expect("id").to_string();
                            let _ = s
                                .call(
                                    "sb_money.cheque.endorse",
                                    json!({"id": c, "party_id": s.supplier, "date": "2026-03-02"}),
                                )
                                .await;
                        }
                    }
                    Some(r)
                }
                None => None,
            },
            6 => {
                if payments.is_empty() {
                    None
                } else {
                    let p = payments.remove(dice.below(payments.len()));
                    Some(
                        s.call("sb_money.payment.void", json!({"id": p, "reason": "wrong"}))
                            .await,
                    )
                }
            }
            7 => {
                let (from, to) = if dice.below(2) == 0 {
                    (&s.main, &s.back)
                } else {
                    (&s.back, &s.main)
                };
                let v = json!({"from_id": from, "to_id": to, "date": "2026-03-02",
                               "lines": [{"item_id": item, "qty": qty}]});
                Some(s.call("sb_stock.transfer.save", v).await)
            }
            _ => {
                let change = if dice.below(2) == 0 {
                    qty.clone()
                } else {
                    format!("-{qty}")
                };
                let v = json!({"item_id": item, "change": change, "date": "2026-03-02"});
                Some(s.call("sb_stock.count.quick", v).await)
            }
        };
        match result {
            Some(Ok(_)) => done[what] += 1,
            // a refusal must be a rule of the shop, never a crash
            Some(Err(e)) => assert!(e.code != "internal", "{name}: {e} {}", e.body),
            None => {}
        }
        check(&s, &name, &mut last).await;
    }
    assert!(
        done.iter().all(|n| *n > 0),
        "every kind of work happened at least once: {done:?}"
    );
}

#[tokio::test]
async fn only_the_shop_prices_a_return_from_its_invoice_and_takes_lines_in_words() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("20", "100").await;
    // sold below the list price of 1000, then given back without a price
    let back = |sold: &Value| {
        json!({"kind": "sale_return", "party_id": s.customer, "return_of": sold["id"],
               "lines": [{"item_id": s.items[0], "qty": "4"}]})
    };
    let words = json!({"kind": "sale", "party_id": s.customer,
                       "lines": [{"description": "Delivery", "qty": "1", "unit_price_minor": "50"}]});

    let sold = s.sell("4", "900").await;
    assert_eq!(minor(&s.save(back(&sold)).await["total"]), 3600);
    s.save(words.clone()).await;

    s.edition("gold").await;
    let sold = s.sell("4", "900").await;
    assert_eq!(minor(&s.save(back(&sold)).await["total"]), 4000);
    assert_eq!(s.refused(words).await, "invoice.line.item_required");
}

#[tokio::test]
async fn only_the_shop_books_what_a_voided_purchase_leaves_on_the_cost_account() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    for (profile, item, booked) in [("inventory", 0, true), ("gold", 1, false)] {
        s.edition(profile).await;
        let line = |qty: &str, price: &str| json!({"item_id": s.items[item], "qty": qty, "unit_price_minor": price});
        let buy = |price: &str| json!({"kind": "purchase", "party_id": s.supplier, "lines": [line("10", price)]});
        s.save(buy("100")).await;
        let typo = s.save(buy("2000")).await;
        s.save(json!({"kind": "sale", "party_id": s.customer, "lines": [line("10", "3000")]}))
            .await;
        let before = s.cost_entries().await;
        s.must(
            "sb_trade.invoice.void",
            json!({"id": typo["id"], "reason": "typo"}),
        )
        .await;
        assert_eq!(s.cost_entries().await > before, booked, "{profile}");
    }
}

#[tokio::test]
async fn an_average_that_does_not_divide_leaves_nothing_behind_on_an_empty_shelf() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    for _ in 0..3 {
        s.buy("2", "100").await;
        s.buy("1", "101").await;
        s.inventory_matches_the_shelves().await;
        s.sell("3", "300").await;
        s.inventory_matches_the_shelves().await;
    }
    assert_eq!(s.base(keys::INVENTORY).await, 0);
    assert_eq!(s.base(keys::COGS).await, 903, "all that was paid is cost");

    // weighed goods: each sale rounds its own value
    s.buy("1", "101").await;
    s.sell("0.5", "300").await;
    s.inventory_matches_the_shelves().await;
    s.sell("0.5", "300").await;
    s.inventory_matches_the_shelves().await;
    assert_eq!(s.base(keys::INVENTORY).await, 0);

    // taking a receipt back averages again, which rounds too
    s.buy("2", "100").await;
    let dear = s.buy("1", "200").await;
    s.buy("4", "101").await;
    s.must(
        "sb_trade.invoice.void",
        json!({"id": dear["id"], "reason": "test"}),
    )
    .await;
    s.inventory_matches_the_shelves().await;
}

impl Shop {
    /// A sale of three units at 300, to be paid in `count` monthly parts.
    async fn on_instalments(&self, count: u32) -> (Value, Vec<Value>) {
        let sold = self.sell("3", "300").await;
        self.must(
            "sb_money.instalment.create",
            json!({"invoice_id": sold["id"], "count": count, "date": "2026-03-01"}),
        )
        .await;
        let plans = self.must("sb_money.instalment.list", json!({})).await;
        let lines = plans[0]["lines"].as_array().expect("lines");
        (sold, lines.iter().map(|l| l["id"].clone()).collect())
    }

    async fn pay(&self, line: &Value, amount: Option<&str>) -> Value {
        let mut v = json!({"id": line, "account_id": self.till, "date": "2026-03-02"});
        if let Some(a) = amount {
            v["amount_minor"] = json!(a);
        }
        self.must("sb_money.instalment.pay", v).await["id"].clone()
    }

    /// Every instalment that would be chased, long after all of them fell due.
    async fn chased(&self) -> Vec<Value> {
        let due = self
            .must("sb_money.instalment.due", json!({"date": "2027-06-01"}))
            .await;
        due["overdue"].as_array().expect("overdue").clone()
    }

    async fn states(&self, model: &str) -> Vec<String> {
        let ctx = self.h.ctx(&self.h.admin);
        st::list_all(&ctx, "money", model, None, &[])
            .await
            .expect("rows")
            .iter()
            .map(|r| st::str_of(r, "state").unwrap_or("").to_string())
            .collect()
    }
}

#[tokio::test]
async fn voiding_a_partly_paid_instalment_sale_ends_its_plan() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "100").await;
    let (sold, lines) = s.on_instalments(3).await;
    // one line received in two receipts, another only in part
    s.pay(&lines[0], Some("100")).await;
    s.pay(&lines[0], None).await;
    s.pay(&lines[1], Some("50")).await;
    assert_eq!(s.chased().await.len(), 2);

    s.must(
        "sb_trade.invoice.void",
        json!({"id": sold["id"], "with_payments": true, "reason": "test"}),
    )
    .await;
    assert_eq!(s.get(&sold["id"]).await["status"], "void");
    assert_eq!(s.owes(&s.customer, s.books.iqd).await, (0, 0));
    assert!(s.chased().await.is_empty());
    let plans = s.must("sb_money.instalment.list", json!({})).await;
    assert_eq!(plans, json!([]));
    // the history stays
    assert_eq!(s.states("instalment_plan").await, ["void"]);
    assert_eq!(s.states("instalment").await, ["void", "void", "void"]);
}

#[tokio::test]
async fn voiding_an_unpaid_instalment_sale_leaves_nothing_to_chase() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "100").await;
    let (sold, _) = s.on_instalments(3).await;
    assert_eq!(s.chased().await.len(), 3);
    s.must(
        "sb_trade.invoice.void",
        json!({"id": sold["id"], "reason": "test"}),
    )
    .await;
    assert!(s.chased().await.is_empty());
    assert_eq!(s.states("instalment_plan").await, ["void"]);
}

#[tokio::test]
async fn a_paid_off_plan_follows_the_corrected_invoice() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "100").await;
    let (sold, lines) = s.on_instalments(1).await;
    let receipt = s.pay(&lines[0], None).await;
    let new = s
        .save(
            json!({"kind": "sale", "party_id": s.customer, "replaces": sold["id"],
                   "number": "S-CORRECTED", "lines": [s.line("4", "300")]}),
        )
        .await;
    s.must(
        "sb_money.payment.void",
        json!({"id": receipt, "reason": "test"}),
    )
    .await;
    let chased = s.chased().await;
    assert_eq!(chased.len(), 1);
    assert_eq!(chased[0]["invoice_number"], new["number"]);
    // and voiding the new version ends the plan too
    s.must(
        "sb_trade.invoice.void",
        json!({"id": new["id"], "reason": "test"}),
    )
    .await;
    assert!(s.chased().await.is_empty());
}

impl Shop {
    /// Take `qty` units of a sale back at its price of 300.
    async fn take_back(&self, sold: &Value, qty: &str) -> Value {
        self.save(json!({"kind": "sale_return", "party_id": self.customer,
                         "return_of": sold["id"], "lines": [self.line(qty, "300")]}))
            .await
    }

    async fn void_document(&self, cap: &str, id: &Value) {
        self.must(cap, json!({"id": id, "reason": "test"})).await;
    }

    /// Each line of the only plan as `(status, payable)`, and the plan's status.
    async fn schedule(&self) -> (String, Vec<(String, String)>) {
        let plans = self
            .must("sb_money.instalment.list", json!({"date": "2026-03-02"}))
            .await;
        let text = |v: &Value| v.as_str().expect("text").to_string();
        let lines = plans[0]["lines"].as_array().expect("lines");
        let lines = lines
            .iter()
            .map(|l| (text(&l["status"]), text(&l["payable"]["minor"])))
            .collect();
        (text(&plans[0]["status"]), lines)
    }
}

fn rows(of: &[(&str, &str)]) -> Vec<(String, String)> {
    of.iter()
        .map(|(a, b)| (a.to_string(), b.to_string()))
        .collect()
}

#[tokio::test]
async fn a_return_comes_off_the_latest_instalments_and_voiding_it_puts_them_back() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "100").await;
    let (sold, _) = s.on_instalments(3).await;
    let whole = rows(&[("open", "300"), ("open", "300"), ("open", "300")]);

    let one = s.take_back(&sold, "1").await;
    let less = rows(&[("open", "300"), ("open", "300"), ("void", "0")]);
    assert_eq!(s.schedule().await, ("active".into(), less));
    assert_eq!(s.chased().await.len(), 2);

    let rest = s.take_back(&sold, "2").await;
    let none = rows(&[("void", "0"), ("void", "0"), ("void", "0")]);
    assert_eq!(s.schedule().await, ("closed".into(), none));
    assert!(s.chased().await.is_empty());

    s.void_document("sb_trade.invoice.void", &rest["id"]).await;
    s.void_document("sb_trade.invoice.void", &one["id"]).await;
    assert_eq!(s.schedule().await, ("active".into(), whole));
    assert_eq!(s.chased().await.len(), 3);
}

#[tokio::test]
async fn a_return_leaves_received_instalments_alone() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "100").await;
    let (sold, lines) = s.on_instalments(3).await;
    s.pay(&lines[0], None).await;
    let part = s.pay(&lines[1], Some("100")).await;

    // 450 back: all of the third line, and 150 of the 200 left on the second
    let back = s
        .save(json!({"kind": "sale_return", "party_id": s.customer,
                     "return_of": sold["id"], "lines": [s.line("1.5", "300")]}))
        .await;
    let now = rows(&[("paid", "0"), ("open", "50"), ("void", "0")]);
    assert_eq!(s.schedule().await.1[1..], now[1..]);
    assert_eq!(s.chased().await[0]["payable"]["minor"], "50");

    // a voided receipt gives its principal back to the line, the return still counted
    s.void_document("sb_money.payment.void", &part).await;
    assert_eq!(
        s.schedule().await.1[1..],
        rows(&[("open", "150"), ("void", "0")])
    );
    s.pay(&lines[1], None).await;
    assert_eq!(s.schedule().await.0, "closed");
    assert!(s.chased().await.is_empty());

    // voided after that: the third line comes back, the second stays received
    s.void_document("sb_trade.invoice.void", &back["id"]).await;
    let (status, lines) = s.schedule().await;
    assert_eq!(status, "active");
    assert_eq!(lines[2], ("open".to_string(), "300".to_string()));
    assert_eq!(s.chased().await.len(), 1);
}

#[tokio::test]
async fn money_paid_back_for_a_return_stays_on_the_plan() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.buy("10", "100").await;
    let (sold, _) = s.on_instalments(3).await;
    let back = s
        .save(json!({"kind": "sale_return", "party_id": s.customer,
                     "return_of": sold["id"], "lines": [s.line("2", "300")],
                     "payments": [{"account_id": s.till, "amount_minor": "200"}]}))
        .await;
    // 600 came back, 200 of it in cash: 400 less to receive
    let less = rows(&[("open", "300"), ("open", "200"), ("void", "0")]);
    assert_eq!(s.schedule().await.1, less);
    s.must(
        "sb_trade.invoice.void",
        json!({"id": back["id"], "reason": "test", "with_payments": true}),
    )
    .await;
    let whole = rows(&[("open", "300"), ("open", "300"), ("open", "300")]);
    assert_eq!(s.schedule().await.1, whole);
}
