//! One-off measurement of a large made-up shop; removed again once read.

use std::io::Write;
use std::time::{Duration, Instant};

use base64::Engine as _;
use sarbast_testkit::harness;
use serde_json::{Value, json};

const INVOICES: usize = 20_000;
const PRODUCTS: usize = 8_000;
const CUSTOMERS: usize = 800;
/// The run is given up here; how far it got is the answer then.
const DEADLINE: Duration = Duration::from_secs(30 * 60);

fn shop() -> Vec<u8> {
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    let mut counts = serde_json::Map::new();
    let header = json!({ "t": "header", "format": "zhmeryar-export", "version": 1,
                         "money_label": "toman" });
    writeln!(gz, "{header}").expect("write");
    let mut row = |t: &str, r: Value| {
        let n = counts.get(t).and_then(Value::as_u64).unwrap_or(0);
        counts.insert(t.into(), json!(n + 1));
        writeln!(gz, "{}", json!({ "t": t, "r": r })).expect("write");
    };
    row(
        "companies",
        json!({ "id": 7, "user_id": 1, "name": "Large shop", "currency": "IRR",
                "usd_to_irr": "0", "created_at": "2026-05-01T10:00:00+03:30" }),
    );
    row(
        "warehouses",
        json!({ "id": 1, "company_id": 7, "code": "W1", "name": "Main", "is_default": true,
                "is_active": true }),
    );
    row(
        "accounts",
        json!({ "id": 1, "company_id": 7, "code": "1", "name": "Cash", "type": "asset",
                "balance": (INVOICES / 2 * 1000).to_string(), "is_active": true }),
    );
    for c in 1..=CUSTOMERS {
        row(
            "customers",
            json!({ "id": c, "company_id": 7, "name": format!("Buyer {c}"),
                    "credit_limit": "0", "is_active": true }),
        );
    }
    for p in 1..=PRODUCTS {
        row(
            "products",
            json!({ "id": p, "company_id": 7, "sku": format!("A{p}"), "name": format!("Item {p}"),
                    "unit": "pcs", "cost_price": "600", "sale_price": "1000", "tax_rate": "0",
                    "track_stock": true, "reorder_level": "0", "is_active": true }),
        );
        row(
            "stock_levels",
            json!({ "company_id": 7, "product_id": p, "warehouse_id": 1, "quantity": "100" }),
        );
    }
    for i in 1..=INVOICES {
        let day = format!("2026-{:02}-{:02}", 5 + i % 6, 1 + i % 28);
        let product = 1 + i % PRODUCTS;
        row(
            "invoices",
            json!({ "id": i, "company_id": 7, "customer_id": 1 + i % CUSTOMERS,
                    "invoice_number": format!("S-{i}"), "issue_date": day, "type": "sales",
                    "status": "sent", "discount": "0", "tax": "0", "total": "1000" }),
        );
        row(
            "invoice_items",
            json!({ "id": i, "invoice_id": i, "description": "Item", "quantity": "1",
                    "unit_price": "1000", "tax_rate": "0", "tax_amount": "0", "total": "1000",
                    "order": 0, "product_id": product, "warehouse_id": 1 }),
        );
        row(
            "stock_movements",
            json!({ "id": i, "company_id": 7, "movement_number": format!("M-{i}"),
                    "movement_date": day, "type": "out", "product_id": product,
                    "warehouse_id": 1, "quantity": "1", "invoice_id": i, "invoice_item_id": i }),
        );
        if i % 2 == 0 {
            row(
                "payments",
                json!({ "id": i, "company_id": 7, "invoice_id": i, "account_id": 1,
                        "payment_number": format!("R-{i}"), "payment_date": day,
                        "type": "receipt", "method": "cash", "amount": "1000" }),
            );
        }
    }
    let footer = json!({ "t": "footer", "counts": counts, "totals": {} });
    writeln!(gz, "{footer}").expect("write");
    gz.finish().expect("finish")
}

fn memory(key: &str) -> String {
    let all = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    let line = all.lines().find(|l| l.starts_with(key));
    line.map(|l| l[key.len() + 1..].trim().to_string())
        .unwrap_or_default()
}

#[tokio::test]
async fn how_long_a_large_shop_takes() {
    let Some(h) = harness!() else { return };
    let a = h.actor("zh-scale").await;
    let v = json!({
        "company": { "name": "Shop" },
        "profile": { "preset": "iran", "currency": "IRT", "second_currency": "USD",
                     "rounding_minor": "0" },
        "edition_profile": "inventory",
    });
    h.call(&a, "sb_setup.setup.complete", v)
        .await
        .expect("setup");
    let file = shop();
    let data = base64::engine::general_purpose::STANDARD.encode(&file);
    let t = Instant::now();
    let seen = h
        .call(&a, "sb_import.file.read", json!({ "data": data }))
        .await
        .expect("read");
    let mut log = format!(
        "SCALE file={}B read={:?} rss={}",
        file.len(),
        t.elapsed(),
        memory("VmRSS")
    );
    let v = json!({ "token": seen["token"], "shop_id": "7", "accept": true });
    let t = Instant::now();
    h.call(&a, "sb_import.file.commit", v)
        .await
        .expect("commit");
    let mut next = Duration::ZERO;
    let url = std::env::var("SARBAST_TEST_DATABASE_URL").expect("url");
    let pool = sqlx::PgPool::connect(&url).await.expect("pool");
    let mut seen_queries: std::collections::HashMap<String, u32> = Default::default();
    loop {
        let s = h
            .call(
                &a,
                "sb_import.file.status",
                json!({ "token": seen["token"] }),
            )
            .await
            .expect("status");
        let now = t.elapsed();
        if now >= next || s["state"] != "running" {
            let at = format!(
                " | {}s {}/{} rss={}",
                now.as_secs(),
                s["done"],
                s["total"],
                memory("VmRSS")
            );
            writeln!(std::io::stderr(), "SCALE{at}").ok();
            log += &at;
            next += Duration::from_secs(120);
        }
        if s["state"] != "running" || now > DEADLINE {
            log += &format!(
                " | state={} error={} differences={} peak={}",
                s["state"],
                s["error"],
                s["report"]["differences"],
                memory("VmHWM")
            );
            break;
        }
        let late = s["done"].as_u64() > Some(s["total"].as_u64().unwrap_or(0) * 7 / 10);
        for _ in 0..20 {
            let q: Vec<(String, String)> = sqlx::query_as(
                "select coalesce(state, ''), coalesce(query, '') from pg_stat_activity \
                 where datname = current_database() and pid <> pg_backend_pid() \
                 and state <> 'idle'",
            )
            .fetch_all(&pool)
            .await
            .expect("activity");
            if late {
                for (state, q) in q {
                    let q = q.split_whitespace().collect::<Vec<_>>().join(" ");
                    let q: String = q.chars().take(600).collect();
                    *seen_queries.entry(format!("{state}: {q}")).or_default() += 1;
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
    let mut top: Vec<_> = seen_queries.into_iter().collect();
    top.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
    let all: u32 = top.iter().map(|(_, n)| n).sum();
    for (q, n) in top.iter().take(14) {
        writeln!(std::io::stderr(), "PROFILE {n}/{all} {q}").ok();
    }
    panic!("{log}");
}
