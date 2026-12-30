//! A large made-up shop, brought in through the real import, then every screen a
//! shop opens in a day is timed. Small by default; `SARBAST_LARGE=1` is the full size.

use std::collections::BTreeMap;
use std::io::Write;
use std::time::{Duration, Instant};

use base64::Engine as _;
use sarbast_testkit::{Actor, Harness, harness};
use serde_json::{Value, json};

struct Size {
    goods: usize,
    customers: usize,
    suppliers: usize,
    invoices: usize,
    receipts: usize,
    expenses: usize,
}

fn size() -> Size {
    if std::env::var("SARBAST_LARGE").is_ok_and(|v| v == "1") {
        Size {
            goods: 20_000,
            customers: 4_500,
            suppliers: 500,
            invoices: 40_000,
            receipts: 20_000,
            expenses: 2_000,
        }
    } else {
        Size {
            goods: 2_000,
            customers: 450,
            suppliers: 50,
            invoices: 600,
            receipts: 300,
            expenses: 50,
        }
    }
}

const WAREHOUSES: usize = 3;
const DAYS: usize = 24 * 28;

/// Day `n` of the two years the shop has traded, 2024 and 2025.
fn day(n: usize) -> String {
    let n = n % DAYS;
    format!(
        "{}-{:02}-{:02}",
        2024 + n / (12 * 28),
        1 + n / 28 % 12,
        1 + n % 28
    )
}

struct File {
    gz: flate2::write::GzEncoder<Vec<u8>>,
    counts: BTreeMap<&'static str, u64>,
}

impl File {
    fn row(&mut self, t: &'static str, r: Value) {
        *self.counts.entry(t).or_default() += 1;
        writeln!(self.gz, "{}", json!({ "t": t, "r": r })).expect("write");
    }
}

/// The shop as the file another program would hand over. Every 7th invoice is a
/// purchase; sales are paid (by cash, or some by cheque) until the receipts run out.
/// Also answers the pieces each store should end up holding.
fn shop(s: &Size) -> (Vec<u8>, [i64; WAREHOUSES]) {
    let mut f = File {
        gz: flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast()),
        counts: BTreeMap::new(),
    };
    let header = json!({ "t": "header", "format": "zhmeryar-export", "version": 1,
                         "money_label": "toman" });
    writeln!(f.gz, "{header}").expect("write");
    f.row(
        "companies",
        json!({ "id": 1, "user_id": 1, "name": "Large shop", "currency": "IRR",
                "usd_to_irr": "0", "created_at": "2024-01-01T10:00:00+03:30" }),
    );
    for w in 1..=WAREHOUSES {
        f.row(
            "warehouses",
            json!({ "id": w, "company_id": 1, "code": format!("W{w}"),
                    "name": format!("Store {w}"), "is_default": w == 1, "is_active": true }),
        );
    }
    f.row(
        "categories",
        json!({ "id": 1, "company_id": 1, "name": "Rent" }),
    );
    for c in 1..=s.customers + s.suppliers {
        f.row(
            "customers",
            json!({ "id": c, "company_id": 1, "name": format!("Person {c:05}"),
                    "phone": format!("0935{c:07}"), "credit_limit": "0", "is_active": true }),
        );
    }
    let mut stock = vec![[100_i64; WAREHOUSES]; s.goods];
    for p in 1..=s.goods {
        f.row(
            "products",
            json!({ "id": p, "company_id": 1, "sku": format!("A{p:05}"),
                    "name": format!("Item {p:05}"), "unit": "pcs", "cost_price": "600",
                    "sale_price": "1000", "tax_rate": "0", "track_stock": true,
                    "reorder_level": if p % 50 == 0 { "1000" } else { "0" }, "is_active": true }),
        );
    }
    let (mut cash, mut receipts, mut line) = (0_i64, 0_usize, 0_usize);
    for i in 1..=s.invoices {
        let date = day(i * DAYS / (s.invoices + 1));
        let buy = i % 7 == 0;
        let person = if buy {
            s.customers + 1 + i % s.suppliers
        } else {
            1 + i % s.customers
        };
        let price: i64 = if buy { 600 } else { 1000 };
        let qty: i64 = if buy { 10 } else { 1 };
        let total = 3 * qty * price;
        f.row(
            "invoices",
            json!({ "id": i, "company_id": 1, "customer_id": person,
                    "invoice_number": format!("{}-{i}", if buy { "P" } else { "S" }),
                    "issue_date": date, "type": if buy { "purchase" } else { "sales" },
                    "status": "sent", "discount": "0", "tax": "0",
                    "total": total.to_string() }),
        );
        for n in 0..3 {
            line += 1;
            let p = (i * 3 + n) * 7 % s.goods;
            let w = (i + n) % WAREHOUSES;
            stock[p][w] += if buy { qty } else { -qty };
            f.row(
                "invoice_items",
                json!({ "id": line, "invoice_id": i, "description": "Item",
                        "quantity": qty.to_string(), "unit_price": price.to_string(),
                        "tax_rate": "0", "tax_amount": "0",
                        "total": (qty * price).to_string(), "order": n,
                        "product_id": p + 1, "warehouse_id": w + 1 }),
            );
            f.row(
                "stock_movements",
                json!({ "id": line, "company_id": 1, "movement_number": format!("M-{line}"),
                        "movement_date": date, "type": if buy { "in" } else { "out" },
                        "product_id": p + 1, "warehouse_id": w + 1,
                        "quantity": qty.to_string(), "invoice_id": i, "invoice_item_id": line }),
            );
        }
        if !buy && receipts < s.receipts {
            receipts += 1;
            let mut r = json!({ "id": receipts, "company_id": 1, "invoice_id": i,
                                "account_id": 1, "payment_number": format!("R-{receipts}"),
                                "payment_date": date, "type": "receipt", "method": "cash",
                                "amount": total.to_string() });
            if receipts % 40 == 0 {
                r["method"] = json!("check");
                r["check_status"] = json!("pending");
                r["check_due_date"] = json!("2026-03-01");
                r["reference"] = json!(format!("{}", 100_000 + receipts));
            } else {
                cash += total;
            }
            f.row("payments", r);
        }
    }
    for e in 1..=s.expenses {
        cash -= 500;
        f.row(
            "expenses",
            json!({ "id": e, "company_id": 1, "category_id": 1, "account_id": 1,
                    "expense_number": format!("E-{e}"), "description": "Rent",
                    "expense_date": day(e * DAYS / (s.expenses + 1)), "amount": "500" }),
        );
    }
    f.row(
        "accounts",
        json!({ "id": 1, "company_id": 1, "code": "1", "name": "Cash", "type": "asset",
                "balance": cash.to_string(), "is_active": true }),
    );
    for (p, levels) in stock.iter().enumerate() {
        for (w, quantity) in levels.iter().enumerate() {
            f.row(
                "stock_levels",
                json!({ "company_id": 1, "product_id": p + 1, "warehouse_id": w + 1,
                        "quantity": quantity.to_string() }),
            );
        }
    }
    let footer = json!({ "t": "footer", "counts": f.counts, "totals": {} });
    writeln!(f.gz, "{footer}").expect("write");
    let held = std::array::from_fn(|w| stock.iter().map(|levels| levels[w]).sum());
    (f.gz.finish().expect("finish"), held)
}

async fn open(h: &Harness, s: &Size) -> (Actor, [i64; WAREHOUSES]) {
    let a = h.actor("large-shop").await;
    let v = json!({
        "company": { "name": "Shop" },
        "profile": { "preset": "iran", "currency": "IRT", "second_currency": "USD",
                     "rounding_minor": "0" },
        "edition_profile": "inventory",
    });
    h.call(&a, "sb_setup.setup.complete", v)
        .await
        .expect("setup");
    let (file, held) = shop(s);
    let data = base64::engine::general_purpose::STANDARD.encode(file);
    let t = Instant::now();
    let seen = h
        .call(&a, "sb_import.file.read", json!({ "data": data }))
        .await
        .expect("read");
    let v = json!({ "token": seen["token"], "shop_id": "1", "accept": true });
    h.call(&a, "sb_import.file.commit", v)
        .await
        .expect("commit");
    let mut said = Instant::now();
    loop {
        let st = h
            .call(
                &a,
                "sb_import.file.status",
                json!({ "token": seen["token"] }),
            )
            .await
            .expect("status");
        if st["state"] != "running" {
            eprintln!(
                "LARGE| import {:?} state={} error={} differences={}",
                t.elapsed(),
                st["state"],
                st["error"],
                st["report"]["differences"]
            );
            assert_eq!(st["state"], "done", "{st}");
            return (a, held);
        }
        if said.elapsed() > Duration::from_secs(60) {
            eprintln!("LARGE| import {}/{}", st["done"], st["total"]);
            said = Instant::now();
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

/// How many rows an answer holds: its longest list.
fn rows(v: &Value) -> usize {
    match v {
        Value::Array(a) => a.len(),
        Value::Object(o) => o.values().map(rows).max().unwrap_or(0),
        _ => 0,
    }
}

#[tokio::test]
async fn a_large_shop_stays_quick() {
    let Some(h) = harness!() else { return };
    let s = size();
    let (a, held) = open(&h, &s).await;
    // the database does this by itself within a minute of the import
    sqlx::query("analyze")
        .execute(&h.owner)
        .await
        .expect("analyze");
    // the stock the books hold is the stock the file says
    let call = |capability: &'static str| h.call(&a, capability, json!({}));
    let stores = call("sb_stock.warehouse.list").await.expect("stores");
    let levels = call("sb_stock.stock.levels").await.expect("levels");
    let mut found: Vec<i64> = stores
        .as_array()
        .expect("stores")
        .iter()
        .map(|w| {
            let of_store = levels.as_array().expect("levels").iter();
            of_store
                .filter(|l| l["warehouse_id"] == w["id"])
                .map(|l| {
                    let n = l["on_hand"].as_str().expect("on hand");
                    n.parse::<i64>().expect("whole pieces")
                })
                .sum()
        })
        .collect();
    let mut expected = held.to_vec();
    found.sort_unstable();
    expected.sort_unstable();
    assert_eq!(found, expected, "stock after the import");
    // one entry corrects the stock the file cannot explain, and the books then hold what the
    // shelves are worth
    let ctx = h.ctx(&a);
    let table = |app, model| sarbast_posting::sql::table(&ctx, app, model).expect("table");
    let q = format!(
        "select sum(l.debit_minor - l.credit_minor)::text, \
         count(distinct e.id) filter (where e.memo = 'ZH-STOCK') \
         from {} l join {} e on e.id = l.entry join {} a on a.id = l.account \
         where a.system_key = 'inventory' and e.state = 'posted'",
        table("ledger", "journal_line"),
        table("ledger", "journal_entry"),
        table("ledger", "account"),
    );
    let mut tx = sarbast_posting::sql::read_tx(&ctx).await.expect("tx");
    let (booked, corrections): (String, i64) = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .fetch_one(tx.conn())
        .await
        .expect("inventory in the books");
    tx.commit().await.expect("commit");
    let until = json!({ "from": "2024-01-01", "to": "2026-12-31" });
    let shelves = h
        .call(&a, "sb_stock.report.stock_valuation", until)
        .await
        .expect("value");
    assert_eq!(corrections, 1);
    assert_eq!(shelves["totals"]["value"]["minor"], json!(booked));

    let found = h
        .call(
            &a,
            "sb_party.party.search",
            json!({ "q": "Person 00007", "limit": 10 }),
        )
        .await
        .expect("find a person");
    let person = found["items"][0]["id"].clone();
    let goods = h
        .call(&a, "sb_stock.item.query", json!({ "search": "A00007" }))
        .await
        .expect("find goods");
    let item = goods["rows"][0]["id"].clone();
    assert!(person.is_string() && item.is_string(), "{found} {goods}");

    let list = 300;
    let year = 1500;
    let cases: Vec<(&str, &str, Value, u128)> = vec![
        ("home", "sb_setup.dashboard.shop", json!({}), list),
        ("home desk", "sb_setup.home.desk", json!({}), list),
        (
            "invoices, first page",
            "sb_trade.invoice.page",
            json!({ "kind": "sale", "limit": 50 }),
            list,
        ),
        (
            "invoices, search",
            "sb_trade.invoice.page",
            json!({ "search": "Person 00007", "limit": 50 }),
            list,
        ),
        ("goods, first page", "sb_stock.item.query", json!({}), list),
        (
            "goods, search",
            "sb_stock.item.query",
            json!({ "search": "Item 0001" }),
            list,
        ),
        (
            "goods, by code",
            "sb_stock.item.query",
            json!({ "search": "A01500" }),
            list,
        ),
        (
            "people with balances",
            "sb_party.party.page",
            json!({ "limit": 50 }),
            list,
        ),
        (
            "people, by debt",
            "sb_party.party.page",
            json!({ "sort": "debt", "tab": "owes_us", "limit": 50 }),
            list,
        ),
        (
            "people search",
            "sb_party.party.search",
            json!({ "q": "Person 004", "limit": 10 }),
            list,
        ),
        (
            "statement",
            "sb_party.party.statement",
            json!({ "id": person }),
            list,
        ),
        // what the sale screen asks for when it opens
        ("new sale: goods", "sb_stock.item.list", json!({}), list),
        (
            "new sale: people",
            "sb_party.party.list",
            json!({ "kind": "all" }),
            list,
        ),
        (
            "new sale (save)",
            "sb_trade.invoice.save",
            json!({
            "kind": "sale", "party_id": person, "date": "2026-01-05", "post": true,
            "lines": [{ "item_id": item, "qty": "1", "unit_price_minor": "1000" }] }),
            list,
        ),
        (
            "stock per warehouse",
            "sb_stock.stock.levels",
            json!({}),
            list,
        ),
        ("what to order", "sb_stock.reorder.suggest", json!({}), list),
        (
            "profit, a month",
            "sb_ledger.report.profit_loss",
            json!({ "from": "2025-03-01", "to": "2025-03-28" }),
            list,
        ),
        (
            "profit, a year",
            "sb_ledger.report.profit_loss",
            json!({ "from": "2025-01-01", "to": "2025-12-28" }),
            year,
        ),
        (
            "sales by day",
            "sb_trade.report.sales_daily",
            json!({ "from": "2025-03-01", "to": "2025-03-28" }),
            year,
        ),
        (
            "sales by day, a year",
            "sb_trade.report.sales_daily",
            json!({ "from": "2025-01-01", "to": "2025-12-28" }),
            year,
        ),
        (
            "trial balance",
            "sb_ledger.report.trial_balance",
            json!({ "from": "2024-01-01", "to": "2026-12-31" }),
            year,
        ),
    ];

    eprintln!("LARGE| screen | ms | rows | KB | target ms");
    let mut slow = Vec::new();
    for (name, capability, input, target) in cases {
        let t = Instant::now();
        let answer = h.call(&a, capability, input).await;
        let ms = t.elapsed().as_millis();
        let v = match answer {
            Ok(v) => v,
            Err(e) => {
                slow.push(format!("{name}: {e} {}", e.body));
                continue;
            }
        };
        let bytes = v.to_string().len();
        eprintln!(
            "LARGE| {name} | {ms} | {} | {} | {target}",
            rows(&v),
            bytes / 1024
        );
        if ms > 3 * target {
            slow.push(format!("{name}: {ms} ms"));
        }
        // the sale screen and the stock page still take the whole list: not paged yet, so what
        // counts is how much each row weighs
        let whole = [
            "sb_stock.item.list",
            "sb_stock.stock.levels",
            "sb_party.party.list",
        ]
        .contains(&capability);
        let most = if whole { 500 * rows(&v) } else { 0 };
        if bytes > most.max(400 * 1024) {
            slow.push(format!("{name}: {} KB", bytes / 1024));
        }
        if capability.ends_with("trial_balance") {
            assert_eq!(
                v["totals"]["debit"], v["totals"]["credit"],
                "the books must balance"
            );
        }
    }
    assert!(slow.is_empty(), "{slow:#?}");
}
