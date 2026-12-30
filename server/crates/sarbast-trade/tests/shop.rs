//! What a shop asks of an invoice: words-only lines, packs, a warehouse and a tax per line, a
//! discount on the whole, unnamed customers, payment while saving, changing a saved invoice, debts
//! owed in dollars, and the searchable list.

use rust_decimal::Decimal;
use sarbast_posting::st;
use sarbast_testkit::fixtures::{Books, basic_books};
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use uuid::Uuid;

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .expect("create");
    st::id_of(&r).expect("id").to_string()
}

async fn balance(ctx: &Ctx, account: Uuid) -> i128 {
    let of = json!({"account": account.to_string()});
    st::list_all(ctx, "ledger", "journal_line", Some(of), &[])
        .await
        .expect("lines")
        .iter()
        .map(|l| st::minor_of(l, "debit_minor") - st::minor_of(l, "credit_minor"))
        .sum()
}

/// The books of a small shop: two warehouses, a till in dinars and one in dollars.
struct Shop {
    h: Harness,
    books: Books,
    supplier: String,
    customer: String,
    cup: String,
    till: String,
    till_usd: String,
    back: String,
}

impl Shop {
    async fn open(h: Harness) -> Shop {
        let ctx = h.ctx(&h.admin);
        let books = basic_books(&ctx).await;
        let who = |code: &str, name: &str, kind: &str| json!({"code": code, "name": name, "kind": kind, "active": true});
        let supplier = make(&ctx, "party", "party", who("S-1", "Supplier", "supplier")).await;
        let customer = make(&ctx, "party", "party", who("C-1", "علی کریمی", "customer")).await;
        let cup = make(
            &ctx,
            "stock",
            "item",
            json!({"code": "CUP", "name": "Cup", "kind": "goods", "uom": "pcs",
                   "sale_price_minor": "1000", "track_stock": true,
                   "pack_label": "box", "pack_size": "12"}),
        )
        .await;
        let mut tills = Vec::new();
        for (name, unit, key) in [("Till", books.iqd, "cash"), ("Dollars", books.usd, "")] {
            let account = if key.is_empty() {
                make(
                    &ctx,
                    "ledger",
                    "account",
                    json!({"code": "1190", "name": name, "type": "asset", "unit": unit.to_string()}),
                )
                .await
            } else {
                books.account(key).to_string()
            };
            tills.push(
                make(
                    &ctx,
                    "money",
                    "cash_account",
                    json!({"code": name, "name": name, "kind": "cash", "unit": unit.to_string(),
                           "account": account, "active": true}),
                )
                .await,
            );
        }
        let back = h
            .call(
                &h.admin,
                "sb_stock.warehouse.save",
                json!({"name": "Back room"}),
            )
            .await
            .expect("warehouse");
        let till_usd = tills.pop().expect("dollars");
        let shop = Shop {
            books,
            supplier,
            customer,
            cup,
            till: tills.pop().expect("till"),
            till_usd,
            back: back["id"].as_str().expect("id").to_string(),
            h,
        };
        // 100 cups at 400 in the main warehouse
        shop.save(
            json!({"kind": "purchase", "party_id": shop.supplier, "post": true,
                         "lines": [shop.cups("100", "400")]}),
        )
        .await;
        shop
    }

    fn admin(&self) -> &Actor {
        &self.h.admin
    }

    fn cups(&self, qty: &str, price: &str) -> Value {
        json!({"item_id": self.cup, "qty": qty, "unit_price_minor": price})
    }

    async fn try_save(&self, mut v: Value) -> Result<Value, sarbast_testkit::ApiError> {
        if v.get("date").is_none() {
            v["date"] = json!("2026-03-01");
        }
        self.h.call(self.admin(), "sb_trade.invoice.save", v).await
    }

    async fn save(&self, v: Value) -> Value {
        let saved = self
            .try_save(v)
            .await
            .unwrap_or_else(|e| panic!("save: {e} {}", e.body));
        self.get(&saved["id"]).await
    }

    /// The path and the code of the first problem of a save that must fail.
    async fn refused(&self, v: Value) -> (String, String) {
        let e = self.try_save(v).await.expect_err("must be refused");
        let f = &e.body["errors"][0];
        let text = |k: &str| {
            f[k].as_str()
                .unwrap_or_else(|| panic!("no field: {e}"))
                .to_string()
        };
        (text("path"), text("code"))
    }

    async fn get(&self, id: &Value) -> Value {
        self.h
            .call(self.admin(), "sb_trade.invoice.get", json!({"id": id}))
            .await
            .expect("get")
    }

    async fn page(&self, v: Value) -> Value {
        self.h
            .call(self.admin(), "sb_trade.invoice.page", v)
            .await
            .expect("page")
    }

    async fn stock(&self) -> i64 {
        let ctx = self.h.ctx(self.admin());
        let n: Decimal = sarbast_stock::item::on_hand(&ctx, self.cup.parse().expect("id"))
            .await
            .expect("stock");
        n.to_string().parse::<f64>().expect("number") as i64
    }

    async fn bal(&self, key: &str) -> i128 {
        balance(&self.h.ctx(self.admin()), self.books.account(key)).await
    }

    async fn void_payment(&self, id: &Value) {
        self.h
            .call(
                self.admin(),
                "sb_money.payment.void",
                json!({"id": id, "reason": "wrong"}),
            )
            .await
            .expect("void payment");
    }

    /// Every entry of the books balances in base money.
    async fn books_balance(&self) {
        let ctx = self.h.ctx(self.admin());
        let sum: i128 = st::list_all(&ctx, "ledger", "journal_line", None, &[])
            .await
            .expect("lines")
            .iter()
            .map(|l| st::minor_of(l, "base_debit_minor") - st::minor_of(l, "base_credit_minor"))
            .sum();
        assert_eq!(sum, 0);
    }
}

#[tokio::test]
async fn lines_in_words_by_the_pack_with_their_own_tax_and_warehouse() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    // lines in words are a Sales & Inventory feature
    s.as_shop_edition().await;
    let inv = s
        .save(json!({"kind": "sale", "party_id": s.customer, "post": true,
        "discount_minor": "1000",
        "lines": [
            {"item_id": s.cup, "qty": "2", "pack": true, "unit_price_minor": "12000"},
            {"description": "Delivery", "qty": "1", "unit_price_minor": "6000", "tax_rate": "10"},
        ]}))
        .await;
    // two boxes of twelve, 24000, and 6000 of delivery; 1000 off cut 800 / 200; tax on 5800
    assert_eq!(s.stock().await, 76);
    assert_eq!(inv["lines"][0]["qty"], "24");
    assert_eq!(inv["lines"][0]["input"]["qty"], "2");
    assert_eq!(inv["lines"][0]["input"]["unit_price_minor"], "12000");
    assert_eq!(inv["lines"][1]["description"], "Delivery");
    assert_eq!(inv["lines"][1]["tax"]["minor"], "580");
    assert_eq!(inv["total"]["minor"], "29580");
    assert_eq!(s.bal("ar").await, 29_580);

    // the back room is empty, so nothing can be sold from it
    let mut from_back = s.cups("1", "1000");
    from_back["warehouse_id"] = json!(s.back);
    let sale =
        |l: Value| json!({"kind": "sale", "party_id": s.customer, "post": true, "lines": [l]});
    let (path, code) = s.refused(sale(from_back.clone())).await;
    assert_eq!(path, "lines.0.qty", "{code}");
    s.save(
        json!({"kind": "purchase", "party_id": s.supplier, "post": true,
                  "warehouse_id": s.back, "lines": [s.cups("5", "400")]}),
    )
    .await;
    let sold = s.save(sale(from_back)).await;
    assert_eq!(sold["lines"][0]["warehouse_id"], json!(s.back));
    let (path, _) = s
        .refused(json!({"kind": "sale", "party_id": s.customer, "post": true,
                        "discount_minor": "5000", "lines": [s.cups("1", "1000")]}))
        .await;
    assert_eq!(path, "discount_minor");
    s.books_balance().await;
}

#[tokio::test]
async fn an_invoice_is_settled_while_it_is_saved() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    // nobody named: only when everything is paid
    let mut quick = json!({"kind": "sale", "walk_in": true, "post": true,
                           "lines": [s.cups("3", "1000")],
                           "payments": [{"account_id": s.till, "amount_minor": "2000", "method": "cash"}]});
    assert_eq!(s.refused(quick.clone()).await.1, "invoice.walk_in_debt");
    assert_eq!(s.stock().await, 100, "a refused save leaves nothing behind");
    quick["payments"]
        .as_array_mut()
        .expect("payments")
        .push(json!({"account_id": s.till, "amount_minor": "1000", "method": "card"}));
    let paid = s.save(quick).await;
    assert_eq!(paid["pay_status"], "paid");
    assert_eq!(paid["payments"].as_array().map(Vec::len), Some(2));
    assert_eq!(s.bal("cash").await, 3000);
    assert_eq!(s.bal("ar").await, 0);

    // part in cash, part by cheque, the rest on account
    let part = s
        .save(json!({"kind": "sale", "party_id": s.customer, "post": true,
        "due_date": "2026-04-01", "lines": [s.cups("10", "1000")],
        "payments": [
            {"account_id": s.till, "amount_minor": "2000", "method": "cash"},
            {"account_id": s.till, "amount_minor": "3000", "method": "cheque",
             "cheque_no": "777", "cheque_due": "2026-05-01"},
        ]}))
        .await;
    assert_eq!(part["pay_status"], "partial");
    assert_eq!(s.bal("ar").await, 5000);
    // the cheque waits in its own account until the bank collects it
    assert_eq!(s.bal("cash").await, 5000);

    // too much is refused on the field of that payment, and nothing is kept
    let (path, _) = s
        .refused(json!({"kind": "sale", "party_id": s.customer, "post": true,
            "lines": [s.cups("1", "1000")],
            "payments": [{"account_id": s.till, "amount_minor": "9000", "method": "cash"}]}))
        .await;
    assert!(path.starts_with("payments.0"), "{path}");
    let (path, _) = s
        .refused(
            json!({"kind": "sale", "party_id": s.customer, "post": false,
            "lines": [s.cups("1", "1000")],
            "payments": [{"account_id": s.till, "amount_minor": "1000", "method": "cash"}]}),
        )
        .await;
    assert_eq!(path, "payments");
    assert_eq!(s.stock().await, 87);
    // a purchase pays out
    let bought = s
        .save(
            json!({"kind": "purchase", "party_id": s.supplier, "post": true,
            "lines": [s.cups("1", "400")],
            "payments": [{"account_id": s.till, "amount_minor": "400", "method": "cash"}]}),
        )
        .await;
    assert_eq!(bought["pay_status"], "paid");
    assert_eq!(s.bal("cash").await, 4600);
    s.books_balance().await;
}

#[tokio::test]
async fn a_saved_invoice_is_changed_by_a_new_version() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let sale = |qty: &str| json!({"kind": "sale", "party_id": s.customer, "post": true, "lines": [s.cups(qty, "1000")]});
    // all the stock: the edit must see the goods the old version gives back
    let mut first = sale("100");
    first["payments"] = json!([{"account_id": s.till, "amount_minor": "30000", "method": "cash"}]);
    let old = s.save(first).await;
    let mut change = sale("90");
    change["replaces"] = old["id"].clone();
    let new = s.save(change.clone()).await;
    assert_ne!(new["id"], old["id"]);
    assert_eq!(new["number"], old["number"]);
    assert_eq!(new["edits"], 1);
    assert_eq!(new["total"]["minor"], "90000");
    assert_eq!(new["paid"]["minor"], "30000");
    assert_eq!(new["payments"].as_array().map(Vec::len), Some(1));
    assert_eq!(s.stock().await, 10);
    assert_eq!(s.bal("ar").await, 60_000);
    assert_eq!(s.bal("sales").await, -90_000);
    let was = s.get(&old["id"]).await;
    assert_eq!(was["status"], "void");
    assert_eq!(was["replaced_by"], new["id"]);
    // the list shows the last version only, and the old one cannot be changed again
    assert_eq!(s.page(json!({"kind": "sale"})).await["count"], 1);
    assert_eq!(s.refused(change.clone()).await.1, "invoice.edit.state");
    // never below what is paid, never to another contact once paid
    change["replaces"] = new["id"].clone();
    change["lines"] = json!([s.cups("20", "1000")]);
    assert_eq!(s.refused(change.clone()).await.1, "invoice.edit.below_paid");
    let mut other = sale("50");
    other["replaces"] = new["id"].clone();
    other["walk_in"] = json!(true);
    other.as_object_mut().expect("object").remove("party_id");
    assert_eq!(s.refused(other).await.1, "invoice.edit.party_paid");
    assert_eq!(s.stock().await, 10);
    // voiding the moved payment opens the new version again
    s.void_payment(&new["payments"][0]["id"]).await;
    assert_eq!(s.get(&new["id"]).await["pay_status"], "unpaid");
    assert_eq!(s.bal("ar").await, 90_000);

    // a purchase whose goods are partly sold can still be corrected
    let page = s.page(json!({"kind": "purchase"})).await;
    let bought = page["rows"][0].clone();
    let fixed = s
        .save(
            json!({"kind": "purchase", "party_id": s.supplier, "post": true,
                     "replaces": bought["id"], "lines": [s.cups("95", "400")]}),
        )
        .await;
    assert_eq!(fixed["number"], bought["number"]);
    assert_eq!(s.stock().await, 5);
    assert_eq!(s.bal("ap").await, -38_000);

    // a draft is changed and then posted under its own number
    let mut d = sale("1");
    d["post"] = json!(false);
    let draft = s.save(d).await;
    let mut post = sale("2");
    post["replaces"] = draft["id"].clone();
    let posted = s.save(post).await;
    assert_eq!(posted["number"], draft["number"]);
    assert_eq!(posted["status"], "posted");
    assert_eq!(s.stock().await, 3);

    // cancelled together with its payments
    let mut paid = sale("1");
    paid["payments"] = json!([{"account_id": s.till, "amount_minor": "1000", "method": "cash"}]);
    let paid = s.save(paid).await;
    let cash = s.bal("cash").await;
    s.h.call(
        s.admin(),
        "sb_trade.invoice.void",
        json!({"id": paid["id"], "reason": "wrong", "with_payments": true}),
    )
    .await
    .expect("void with payments");
    assert_eq!(s.bal("cash").await, cash - 1000);
    assert_eq!(s.stock().await, 3);
    s.books_balance().await;
}

#[tokio::test]
async fn a_reprinted_invoice_keeps_the_balance_of_its_own_day() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let sale = |qty: &str| {
        json!({"kind": "sale", "party_id": s.customer, "post": true,
            "lines": [s.cups(qty, "100")]})
    };
    let mut paid = sale("3");
    paid["payments"] = json!([{"account_id": s.till, "amount_minor": "100", "method": "cash"}]);
    let first = s.save(sale("2")).await;
    let second = s.save(paid).await;
    s.save(sale("5")).await;
    let previous = |v: Value| v["buyer"]["previous"]["minor"].clone();
    assert_eq!(previous(s.get(&first["id"]).await), "0");
    // its own payment and the later sale are not "before" it
    assert_eq!(previous(s.get(&second["id"]).await), "200");
}

#[tokio::test]
async fn a_debt_owed_in_dollars_is_paid_in_either_money() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    // 10 cups at $5.00 at 1300: $50.00 owed, 65,000 in the books
    let inv = s
        .save(json!({"kind": "sale", "party_id": s.customer, "post": true,
            "doc_unit": "USD", "rate": "1300", "owed_in_doc": true,
            "lines": [s.cups("10", "500")],
            "payments": [{"account_id": s.till_usd, "amount_minor": "2000", "method": "cash",
                          "rate": "1300"}]}))
        .await;
    assert_eq!(inv["total"]["minor"], "65000");
    assert_eq!(inv["doc_total"]["minor"], "5000");
    assert_eq!(inv["paid_doc"]["minor"], "2000");
    assert_eq!(inv["paid"]["minor"], "26000");
    assert_eq!(inv["lines"][0]["input"]["unit_price_minor"], "500");
    // the paper speaks dollars, and nothing was owed before this invoice
    let told = s.get(&inv["id"]).await["buyer"]["previous"].clone();
    assert_eq!(told, json!({"unit": "USD", "minor": "0"}), "{told}");
    // the rest in dinars at another rate: 42,000 at 1400 is $30.00
    let pay = json!({"kind": "receipt", "party_id": s.customer, "invoice_id": inv["id"],
        "date": "2026-03-10", "account_id": s.till, "amount_minor": "42000", "method": "cash"});
    s.h.call(s.admin(), "sb_money.payment.save", pay.clone())
        .await
        .expect_err("dinars without saying which debt");
    let mut told = pay;
    told["settle_unit"] = json!("USD");
    told["settle_rate"] = json!("1400");
    let p =
        s.h.call(s.admin(), "sb_money.payment.save", told)
            .await
            .unwrap_or_else(|e| panic!("cross: {e} {}", e.body));
    let done = s.get(&inv["id"]).await;
    assert_eq!(done["pay_status"], "paid", "{done}");
    assert_eq!(done["paid_doc"]["minor"], "5000");
    s.books_balance().await;
    s.void_payment(&p["id"]).await;
    let open = s.get(&inv["id"]).await;
    assert_eq!(open["paid_doc"]["minor"], "2000");
    assert_eq!(open["paid"]["minor"], "26000");
    // edited: still dollars, the first payment follows
    let new = s
        .save(json!({"kind": "sale", "party_id": s.customer, "post": true,
            "doc_unit": "USD", "rate": "1300", "owed_in_doc": true, "replaces": inv["id"],
            "lines": [s.cups("4", "500")]}))
        .await;
    assert_eq!(new["pay_status"], "paid");
    assert_eq!(new["paid"]["minor"], "26000");
    s.books_balance().await;
}

#[tokio::test]
async fn the_list_is_searched_and_filtered_by_the_database() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    for (due, pay) in [
        ("2026-03-05", "0"),
        ("2099-01-01", "500"),
        ("2099-01-01", "1000"),
    ] {
        let mut v = json!({"kind": "sale", "party_id": s.customer, "post": true,
                           "due_date": due, "lines": [s.cups("1", "1000")]});
        if pay != "0" {
            v["payments"] = json!([{"account_id": s.till, "amount_minor": pay, "method": "cash"}]);
        }
        s.save(v).await;
    }
    let count = async |v: Value| s.page(v).await["count"].as_i64();
    // Arabic letters find the Persian name
    assert_eq!(count(json!({"search": "علي كريمي"})).await, Some(3));
    assert_eq!(count(json!({"search": "100%"})).await, Some(0));
    assert_eq!(
        count(json!({"kind": "sale", "pay": "unpaid"})).await,
        Some(1)
    );
    assert_eq!(
        count(json!({"kind": "sale", "pay": "partial"})).await,
        Some(1)
    );
    assert_eq!(count(json!({"kind": "sale", "pay": "paid"})).await, Some(1));
    assert_eq!(count(json!({"pay": "overdue"})).await, Some(1));
    assert_eq!(count(json!({"from": "2026-03-02"})).await, Some(0));
    assert_eq!(count(json!({"party_id": s.supplier})).await, Some(1));
    let page = s
        .page(json!({"kind": "sale", "limit": 2, "offset": 2}))
        .await;
    assert_eq!(page["rows"].as_array().map(Vec::len), Some(1));
    assert_eq!(page["totals"]["total"]["minor"], "3000");
    assert_eq!(page["totals"]["open"]["minor"], "1500");
}

impl Shop {
    async fn as_shop_edition(&self) {
        let ctx = self.h.ctx(self.admin());
        let co = st::list(&ctx, "setup", "company", None, &[], 1)
            .await
            .expect("company")
            .remove(0);
        let patch = st::rec(json!({ "edition_profile": "inventory" }));
        st::update(
            &ctx,
            "setup",
            "company",
            st::id_of(&co).expect("id"),
            st::version_of(&co),
            &patch,
            &[],
        )
        .await
        .expect("edition");
        self.h
            .call(
                self.admin(),
                "sb_money.rate.set",
                json!({"code": "USD", "rate": "1300", "date": "2026-03-01"}),
            )
            .await
            .expect("rate");
    }

    async fn pay(&self, v: Value) {
        self.h
            .call(self.admin(), "sb_money.payment.save", v)
            .await
            .unwrap_or_else(|e| panic!("pay: {e} {}", e.body));
    }
}

#[tokio::test]
async fn a_shop_pays_a_dinar_invoice_with_dollars_and_back_without_naming_the_debt() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.as_shop_edition().await;
    let sale = s
        .save(json!({"kind": "sale", "party_id": s.customer, "post": true,
                     "lines": [s.cups("10", "1000")]}))
        .await;
    // $7.70 at 1300 is 10,010 dinars: less than one cent over, so the invoice is paid off
    s.pay(
        json!({"kind": "receipt", "party_id": s.customer, "invoice_id": sale["id"],
                 "date": "2026-03-02", "account_id": s.till_usd, "amount_minor": "770",
                 "rate": "1300", "method": "cash"}),
    )
    .await;
    assert_eq!(s.get(&sale["id"]).await["paid"]["minor"], "10000");
    s.books_balance().await;
    // and on the invoice screen, with the rate of the day
    let paid = s
        .save(json!({"kind": "sale", "party_id": s.customer, "post": true,
            "lines": [s.cups("1", "1300")],
            "payments": [{"account_id": s.till_usd, "amount_minor": "100", "method": "cash"}]}))
        .await;
    assert_eq!(paid["paid"]["minor"], "1300");
    // a dollar invoice paid later with dinars
    let usd = s
        .save(json!({"kind": "sale", "party_id": s.customer, "post": true,
            "doc_unit": "USD", "rate": "1300", "owed_in_doc": true,
            "lines": [s.cups("2", "500")]}))
        .await;
    s.pay(
        json!({"kind": "receipt", "party_id": s.customer, "invoice_id": usd["id"],
                 "date": "2026-03-02", "account_id": s.till, "amount_minor": "14000",
                 "settle_rate": "1400", "method": "cash"}),
    )
    .await;
    assert_eq!(s.get(&usd["id"]).await["paid_doc"]["minor"], "1000");
    s.books_balance().await;
}

#[tokio::test]
async fn a_buy_price_in_dollars_is_kept_in_the_books_currency() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.as_shop_edition().await;
    let before = s.bal("inventory").await;
    let item =
        s.h.call(
            s.admin(),
            "sb_stock.item.create",
            json!({"name": "Lamp", "code": "LAMP", "unit": "piece", "price_minor": "9000",
                   "cost_minor": "500", "cost_unit": "USD", "cost_rate": "1400",
                   "opening_qty": "10"}),
        )
        .await
        .expect("item");
    assert_eq!(item["cost"], json!({"unit": "IQD", "minor": "7000"}));
    assert_eq!(item["buy"]["price"], json!({"unit": "USD", "minor": "500"}));
    assert_eq!(item["buy"]["rate"], "1400");
    assert_eq!(s.bal("inventory").await, before + 70000);
    // without a rate of its own, the company's rate of the day
    let other =
        s.h.call(
            s.admin(),
            "sb_stock.item.create",
            json!({"name": "Fan", "code": "FAN", "unit": "piece", "price_minor": "9000",
                   "cost_minor": "200", "cost_unit": "USD"}),
        )
        .await
        .expect("item");
    assert_eq!(other["cost"]["minor"], "2600");
    s.books_balance().await;
}

#[tokio::test]
async fn freight_and_duty_go_into_the_cost_of_the_goods() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let (stock, cash) = (s.bal("inventory").await, s.bal("cash").await);
    // 100 cups at 400 stand at 400; 100 more at 400 with 2,000 freight cost 420 each
    let inv = s
        .save(
            json!({"kind": "purchase", "party_id": s.supplier, "post": true,
            "extra_minor": "2000", "lines": [s.cups("100", "400")]}),
        )
        .await;
    assert_eq!(inv["total"]["minor"], "42000");
    assert_eq!(inv["extra"]["base_minor"], "2000");
    assert_eq!(s.bal("inventory").await, stock + 42000);
    // the same paid to a carrier from the till: the supplier is owed the goods only
    let other = s
        .save(
            json!({"kind": "purchase", "party_id": s.supplier, "post": true,
            "extra_minor": "1000", "extra_account_id": s.till,
            "lines": [s.cups("100", "400")]}),
        )
        .await;
    assert_eq!(other["total"]["minor"], "40000");
    assert_eq!(s.bal("cash").await, cash - 1000);
    assert_eq!(s.bal("inventory").await, stock + 83000);
    s.books_balance().await;
    s.h.call(
        s.admin(),
        "sb_trade.invoice.void",
        json!({"id": other["id"], "reason": "wrong"}),
    )
    .await
    .expect("void");
    assert_eq!(s.bal("cash").await, cash);
    assert_eq!(s.bal("inventory").await, stock + 42000);
    // a draft keeps it, and a sale cannot carry it
    let draft = s
        .save(json!({"kind": "purchase", "party_id": s.supplier,
            "extra_minor": "500", "extra_account_id": s.till, "lines": [s.cups("10", "400")]}))
        .await;
    s.h.call(
        s.admin(),
        "sb_trade.invoice.convert",
        json!({"id": draft["id"]}),
    )
    .await
    .expect("convert");
    assert_eq!(s.bal("cash").await, cash - 500);
    let (path, _) = s
        .refused(json!({"kind": "sale", "party_id": s.customer, "post": true,
            "extra_minor": "500", "lines": [s.cups("1", "900")]}))
        .await;
    assert_eq!(path, "extra_minor");
}

#[tokio::test]
async fn a_quotation_without_a_name_becomes_a_sale_of_that_day() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let quote = s
        .save(json!({"kind": "sale", "walk_in": true, "lines": [s.cups("2", "900")]}))
        .await;
    assert_eq!(s.stock().await, 100, "a quotation touches nothing");
    let e =
        s.h.call(
            s.admin(),
            "sb_trade.invoice.convert",
            json!({"id": quote["id"]}),
        )
        .await
        .expect_err("unpaid and unnamed");
    assert_eq!(e.body["errors"][0]["code"], "invoice.walk_in_debt");
    s.h.call(
        s.admin(),
        "sb_trade.invoice.convert",
        json!({"id": quote["id"], "party_id": s.customer, "date": "2026-03-09"}),
    )
    .await
    .expect("named");
    let sale = s.get(&quote["id"]).await;
    assert_eq!(sale["party_id"], json!(s.customer));
    assert_eq!(sale["date"], "2026-03-09");
    assert_eq!(s.stock().await, 98);
    s.books_balance().await;
}

#[tokio::test]
async fn a_dollar_quotation_is_sold_at_the_rate_of_the_sale_day() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.as_shop_edition().await;
    s.h.call(
        s.admin(),
        "sb_money.rate.set",
        json!({"code": "USD", "rate": "1450", "date": "2026-04-01"}),
    )
    .await
    .expect("rate");
    let quote = s
        .save(json!({"kind": "sale", "party_id": s.customer,
            "doc_unit": "USD", "rate": "1300", "owed_in_doc": true,
            "lines": [s.cups("2", "500")]}))
        .await;
    assert_eq!(quote["total"]["minor"], "13000");
    let early =
        s.h.call(
            s.admin(),
            "sb_trade.invoice.convert",
            json!({"id": quote["id"], "date": "2026-04-01", "due_date": "2026-03-31"}),
        )
        .await
        .expect_err("due before the sale");
    assert_eq!(early.body["errors"][0]["path"], "due_date");
    s.h.call(
        s.admin(),
        "sb_trade.invoice.convert",
        json!({"id": quote["id"], "date": "2026-04-01", "due_date": "2026-05-01",
               "payments": [{"account_id": s.till_usd, "amount_minor": "400", "method": "cash"}]}),
    )
    .await
    .expect("sold");
    let sale = s.get(&quote["id"]).await;
    assert_eq!(sale["due_date"], "2026-05-01");
    assert_eq!(sale["rate"], "1450");
    assert_eq!(sale["total"]["minor"], "14500");
    assert_eq!(sale["doc_total"]["minor"], "1000");
    assert_eq!(sale["lines"][0]["total"]["minor"], "14500");
    assert_eq!(sale["lines"][0]["doc_total"]["minor"], "1000");
    assert_eq!(sale["paid_doc"]["minor"], "400");
    s.books_balance().await;
    // a kept purchase with freight owed to the seller moves to the day's rate as a whole
    let kept = s
        .save(json!({"kind": "purchase", "party_id": s.supplier,
            "doc_unit": "USD", "rate": "1300", "owed_in_doc": true, "extra_minor": "100",
            "lines": [s.cups("2", "500")]}))
        .await;
    let stock = s.bal("inventory").await;
    s.h.call(
        s.admin(),
        "sb_trade.invoice.convert",
        json!({"id": kept["id"], "date": "2026-04-01"}),
    )
    .await
    .expect("bought");
    let bought = s.get(&kept["id"]).await;
    assert_eq!(bought["total"]["minor"], "15950");
    assert_eq!(bought["extra"]["base_minor"], "1450");
    // the average in whole money rounds up here: the shelf is worth 50 more than was paid, and
    // the account follows the shelf
    assert_eq!(s.bal("inventory").await, stock + 15950 + 50);
    s.books_balance().await;
}

/// What a passer-by brings back: paid out of the money the sale took, never more than each account
/// and way received, and out of the account the user picks when that money does not cover it.
#[tokio::test]
async fn a_passers_by_return_is_paid_back_from_the_money_the_sale_took() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    s.as_shop_edition().await;
    let pay = |account: &str, minor: &str, method: &str| json!({"account_id": account, "amount_minor": minor, "method": method});
    let sell = |payments: Value| json!({"kind": "sale", "walk_in": true, "post": true, "lines": [s.cups("10", "1000")], "payments": payments});
    let back = |sale: &Value, qty: &str| {
        json!({"kind": "sale_return", "post": true, "return_of": sale["id"], "party_id": sale["party_id"],
               "lines": [{"item_id": s.cup, "qty": qty}]})
    };
    let paid_back = |r: &Value| {
        let mut rows: Vec<(String, String)> = r["payments"]
            .as_array()
            .expect("payments")
            .iter()
            .map(|p| {
                let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
                (text(&p["method"]), text(&p["amount"]["minor"]))
            })
            .collect();
        rows.sort();
        rows
    };
    let row = |method: &str, minor: &str| (method.to_string(), minor.to_string());

    // split: 3,000 cash and 7,000 card; the second return gets only what is left of each
    let sale = s
        .save(sell(json!([
            pay(&s.till, "3000", "cash"),
            pay(&s.till, "7000", "card")
        ])))
        .await;
    let first = s.save(back(&sale, "4")).await;
    assert_eq!(
        paid_back(&first),
        [row("card", "1000"), row("cash", "3000")]
    );
    let rest = s.save(back(&sale, "6")).await;
    assert_eq!(paid_back(&rest), [row("card", "6000")]);
    assert_eq!(s.bal("cash").await, 0);

    // a cheque is not money yet
    let sale = s
        .save(sell(json!([
            pay(&s.till, "1000", "cash"),
            {"account_id": s.till, "amount_minor": "9000", "method": "cheque",
             "cheque_no": "778", "cheque_due": "2026-05-01"},
        ])))
        .await;
    let (path, code) = s.refused(back(&sale, "10")).await;
    assert_eq!(
        (path.as_str(), code.as_str()),
        ("refund_account_id", "invoice.walk_in_refund")
    );
    assert_eq!(
        paid_back(&s.save(back(&sale, "1")).await),
        [row("cash", "1000")]
    );
    assert_eq!(
        s.refused(back(&sale, "9")).await.1,
        "invoice.walk_in_refund"
    );
    // another sale puts money in the till, and the user says to pay from it
    s.save(sell(json!([pay(&s.till, "10000", "cash")]))).await;
    let mut chosen = back(&sale, "9");
    chosen["refund_account_id"] = json!(s.till_usd);
    assert_eq!(s.refused(chosen.clone()).await.1, "invoice.walk_in_refund");
    chosen["refund_account_id"] = json!(s.till);
    assert_eq!(paid_back(&s.save(chosen).await), [row("cash", "9000")]);
    assert_eq!(s.bal("cash").await, 1000);

    // dollars taken on a dinar sale do not go back out of the dinar till on their own
    let sale = s
        .save(sell(
            json!([{"account_id": s.till_usd, "amount_minor": "1000", "method": "cash",
                           "rate": "1000"}]),
        ))
        .await;
    assert_eq!(sale["pay_status"], "paid");
    assert_eq!(
        s.refused(back(&sale, "1")).await.1,
        "invoice.walk_in_refund"
    );
    assert_eq!(s.bal("cash").await, 1000);
    s.books_balance().await;
}

impl Shop {
    /// The code of the first problem of a void that must fail; "" when no field is named.
    async fn void_refused(&self, v: Value) -> String {
        let e = self
            .h
            .call(self.admin(), "sb_trade.invoice.void", v)
            .await
            .expect_err("must be refused");
        e.body["errors"][0]["code"]
            .as_str()
            .unwrap_or("")
            .to_string()
    }

    async fn void(&self, v: Value) {
        self.h
            .call(self.admin(), "sb_trade.invoice.void", v)
            .await
            .unwrap_or_else(|e| panic!("void: {e} {}", e.body));
    }
}

#[tokio::test]
async fn a_paid_invoice_is_deleted_and_its_money_stays_as_credit() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let sale = s
        .save(json!({"kind": "sale", "party_id": s.customer, "post": true,
            "lines": [s.cups("10", "1000")],
            "payments": [{"account_id": s.till, "amount_minor": "4000", "method": "cash"}]}))
        .await;
    let keep = json!({"id": sale["id"], "keep_payments": true, "reason": "a mistake"});
    // the other editions keep refusing
    s.void_refused(keep.clone()).await;
    s.as_shop_edition().await;
    s.void_refused(json!({"id": sale["id"], "reason": "a mistake"}))
        .await;
    assert_eq!(s.get(&sale["id"]).await["paid"]["minor"], "4000");

    s.void(keep).await;
    let was = s.get(&sale["id"]).await;
    assert_eq!(was["status"], "void");
    assert_eq!(was["paid"]["minor"], "0");
    assert_eq!(was["payments"].as_array().map(Vec::len), Some(0));
    assert_eq!(s.stock().await, 100);
    assert_eq!(s.bal("sales").await, 0);
    assert_eq!(s.bal("cash").await, 4000);
    assert_eq!(s.bal("ar").await, -4000);
    s.books_balance().await;
    // the receipt lives on and can still be taken back by itself
    s.void_payment(&sale["payments"][0]["id"]).await;
    assert_eq!(s.bal("cash").await, 0);
    assert_eq!(s.bal("ar").await, 0);
    s.books_balance().await;

    // nobody to owe it to: the money of a passer-by goes back with the invoice
    let passer = s
        .save(json!({"kind": "sale", "walk_in": true, "post": true,
            "lines": [s.cups("1", "1000")],
            "payments": [{"account_id": s.till, "amount_minor": "1000", "method": "cash"}]}))
        .await;
    let code = s
        .void_refused(json!({"id": passer["id"], "keep_payments": true, "reason": "a mistake"}))
        .await;
    assert_eq!(code, "invoice.void.walk_in");
    assert_eq!(s.get(&passer["id"]).await["paid"]["minor"], "1000");
    s.void(json!({"id": passer["id"], "with_payments": true, "reason": "a mistake"}))
        .await;
    assert_eq!(s.bal("cash").await, 0);
    assert_eq!(s.stock().await, 100);
    s.books_balance().await;
}

#[tokio::test]
async fn an_unpaid_sale_is_turned_into_a_purchase_and_back() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let bill = |kind: &str, old: Option<&Value>| {
        let mut v = json!({"kind": kind, "party_id": s.customer, "post": true,
                           "lines": [s.cups("10", "400")]});
        if let Some(id) = old {
            v["replaces"] = id.clone();
        }
        v
    };
    let sale = s.save(bill("sale", None)).await;
    let turned = bill("purchase", Some(&sale["id"]));
    assert_eq!(s.refused(turned.clone()).await.1, "invoice.edit.kind");
    s.as_shop_edition().await;
    let bought = s.save(turned).await;
    assert_eq!(bought["kind"], "purchase");
    assert_eq!(bought["replaces"], sale["id"]);
    // a number of the purchases, not the one of the sale
    let last = s
        .page(json!({"kind": "purchase", "party_id": s.supplier}))
        .await;
    assert_ne!(bought["number"], last["rows"][0]["number"]);
    assert_eq!(s.stock().await, 110);
    assert_eq!(s.bal("ar").await, 0);
    assert_eq!(s.bal("sales").await, 0);
    assert_eq!(s.bal("ap").await, -44_000);
    let again = s.save(bill("sale", Some(&bought["id"]))).await;
    assert_eq!(s.stock().await, 90);
    assert_eq!(s.bal("ar").await, 4000);
    assert_eq!(s.bal("ap").await, -40_000);
    s.books_balance().await;
    // money taken for a sale cannot pay a purchase
    s.pay(
        json!({"kind": "receipt", "party_id": s.customer, "invoice_id": again["id"],
                 "date": "2026-03-02", "account_id": s.till, "amount_minor": "500",
                 "method": "cash"}),
    )
    .await;
    assert_eq!(
        s.refused(bill("purchase", Some(&again["id"]))).await,
        ("kind".to_string(), "invoice.edit.kind_paid".to_string())
    );
}

#[tokio::test]
async fn an_item_line_keeps_what_was_typed_and_the_invoice_names_its_moves_and_boxes() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h).await;
    let mut line = s.cups("2", "1000");
    line["description"] = json!("Cup, blue");
    let sale = |line: &Value| {
        json!({"kind": "sale", "party_id": s.customer, "post": true, "lines": [line],
            "payments": [{"account_id": s.till, "amount_minor": "500", "method": "cash"}]})
    };
    // elsewhere an item is always told by its own name
    let plain = s.save(sale(&line)).await;
    assert_eq!(plain["lines"][0]["description"], "Cup");
    s.as_shop_edition().await;
    let inv = s.save(sale(&line)).await;
    assert_eq!(inv["lines"][0]["description"], "Cup, blue");
    assert_eq!(inv["lines"][0]["item_name"], "Cup");
    assert_eq!(inv["payments"][0]["account_name"], "Till");
    assert_eq!(inv["moves"][0]["number"], inv["number"]);
    assert!(inv["moves"][0]["id"].is_string(), "{}", inv["moves"]);
    // the edit form sends back what it was given
    let new = s
        .save(
            json!({"kind": "sale", "party_id": s.customer, "post": true, "replaces": inv["id"],
                     "lines": [inv["lines"][0]["input"]]}),
        )
        .await;
    assert_eq!(new["lines"][0]["description"], "Cup, blue");
    let untold = s.save(sale(&s.cups("1", "1000"))).await;
    assert_eq!(untold["lines"][0]["description"], "Cup");

    // the list without what came back
    let all = s.page(json!({})).await["count"].as_i64();
    s.save(
        json!({"kind": "sale_return", "party_id": s.customer, "post": true,
                 "return_of": untold["id"], "lines": [s.cups("1", "1000")]}),
    )
    .await;
    assert_eq!(
        s.page(json!({})).await["count"].as_i64(),
        all.map(|n| n + 1)
    );
    let own = s.page(json!({"no_returns": true})).await;
    assert_eq!(own["count"].as_i64(), all);
}
