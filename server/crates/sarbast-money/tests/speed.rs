//! How long every list and report of the Sales & Inventory edition takes on a large shop.
//!
//! One purchase and one paid sale of five lines are made through the capabilities, then copied
//! with set-based SQL (rows, journal entries and all), so every balance stays right. The normal
//! test run keeps it small and only checks that the seeding and every call still work; the
//! timings come from `SPEED_INVOICES=100000` (workflow "Speed", or by hand with `--nocapture`).

use std::collections::{HashMap, HashSet};
use std::time::Instant;

use sarbast_posting::{sql, st};
use sarbast_testkit::Harness;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sqlx::PgPool;

const PREFIXES: [&str; 5] = ["ledger_", "trade_", "money_", "stock_", "party_"];
const CHUNK: u32 = 5_000;

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
    st::id_of(&r).expect("id").to_string()
}

async fn call(h: &Harness, cap: &str, input: Value) -> Value {
    h.call(&h.admin, cap, input)
        .await
        .unwrap_or_else(|e| panic!("{cap}: {e} {}", e.body))
}

async fn run(ctx: &Ctx, statement: String) {
    let pool = ctx.resource::<PgPool>().expect("pool");
    let mut tx = sotun_db::begin(&pool, &ctx.principal).await.expect("tx");
    sqlx::query(sqlx::AssertSqlSafe(statement.clone()))
        .execute(tx.conn())
        .await
        .unwrap_or_else(|e| panic!("{e}: {statement}"));
    tx.commit().await.expect("commit");
}

async fn texts(ctx: &Ctx, statement: String) -> Vec<String> {
    let mut tx = sql::read_tx(ctx).await.expect("tx");
    let rows: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(statement))
        .fetch_all(tx.conn())
        .await
        .expect("query");
    tx.commit().await.expect("commit");
    rows
}

/// The workspace schema (quoted) and the ids of every row of the shop's own tables.
async fn snapshot(ctx: &Ctx) -> (String, HashMap<String, HashSet<String>>) {
    let quoted = sql::table(ctx, "party", "party").expect("table");
    let schema = quoted.split('"').nth(1).expect("schema").to_string();
    let names = texts(
        ctx,
        format!(
            "select table_name::text from information_schema.columns \
             where table_schema = '{schema}' and column_name = 'id' order by 1"
        ),
    )
    .await;
    let mut out = HashMap::new();
    for name in names {
        if PREFIXES.iter().any(|p| name.starts_with(p)) {
            let ids = texts(ctx, format!("select id::text from \"{schema}\".\"{name}\"")).await;
            out.insert(name, ids.into_iter().collect());
        }
    }
    (schema, out)
}

/// The same tables, each after the ones its foreign keys point at.
async fn parents_first(
    ctx: &Ctx,
    schema: &str,
    mut tables: Vec<(String, Vec<String>)>,
) -> Vec<(String, Vec<String>)> {
    let keys = texts(
        ctx,
        format!(
            "select c.relname || ' ' || p.relname from pg_constraint k \
             join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid \
             where k.contype = 'f' and c.oid <> p.oid \
             and k.connamespace = '\"{schema}\"'::regnamespace"
        ),
    )
    .await;
    let mut out = Vec::new();
    while !tables.is_empty() {
        let next = tables.iter().position(|(table, _)| {
            !keys.iter().any(|key| {
                key.split_once(' ')
                    .is_some_and(|(c, p)| c == table && tables.iter().any(|(t, _)| t == p))
            })
        });
        out.push(tables.remove(next.expect("foreign keys in a circle")));
    }
    out
}

/// The SQL for the id that copy `n` of the row `id` carries.
fn twin(id: &str, n: &str) -> String {
    format!("md5('{id}' || ({n})::text)::uuid::text")
}

/// Copy the rows `ids` of a table for every `g` in `from..=to`, rewriting each id in `swap`
/// wherever it appears (keys, references and source ids alike) and keeping codes unique.
async fn copy(
    ctx: &Ctx,
    schema: &str,
    table: &str,
    ids: &[String],
    swap: &[(String, String)],
    (from, to): (u32, u32),
) {
    let columns = texts(
        ctx,
        format!(
            "select column_name::text from information_schema.columns \
             where table_schema = '{schema}' and table_name = '{table}' \
             and is_generated = 'NEVER' order by ordinal_position"
        ),
    )
    .await;
    let list = columns
        .iter()
        .map(|c| format!("\"{c}\""))
        .collect::<Vec<_>>()
        .join(",");
    let mut row = "to_jsonb(t)::text".to_string();
    for (id, with) in swap {
        row = format!("replace({row}, '{id}', {with})");
    }
    let mut over = Vec::new();
    for c in &columns {
        match c.as_str() {
            "code" | "number" | "barcode" | "sku" => {
                over.push(format!("'{c}', nullif(t.\"{c}\"::text, '') || '-' || g"));
            }
            "name" if table == "party_party" || table == "stock_item" => {
                over.push("'name', t.name || ' ' || g".to_string());
            }
            "name_norm" | "search_norm" if table == "party_party" => {
                over.push(format!("'{c}', lower(t.name) || ' ' || g"));
            }
            // a year of trade, the newest rows last
            "date" => over.push("'date', date '2026-01-01' + (g % 360)".to_string()),
            "created_at" => over.push(
                "'created_at', t.created_at - make_interval(secs => 1000000 - g)".to_string(),
            ),
            _ => {}
        }
    }
    let ids = ids
        .iter()
        .map(|i| format!("'{i}'"))
        .collect::<Vec<_>>()
        .join(",");
    let full = format!("\"{schema}\".\"{table}\"");
    let mut start = from;
    while start <= to {
        let end = to.min(start + CHUNK - 1);
        run(
            ctx,
            format!(
                "insert into {full} ({list}) select {list} from (select \
                 ({row})::jsonb || jsonb_build_object({over}) as j \
                 from {full} t, generate_series({start}, {end}) g where t.id::text in ({ids})) s, \
                 lateral jsonb_populate_record(null::{full}, s.j) r",
                over = over.join(", ")
            ),
        )
        .await;
        start = end + 1;
    }
}

#[tokio::test]
async fn every_screen_of_a_large_shop_answers() {
    let Some(h) = harness!() else {
        return;
    };
    let invoices: u32 = std::env::var("SPEED_INVOICES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(40);
    let parties = (invoices / 5).max(1);
    let item_copies = (invoices * 3 / 50).max(1);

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
    let till = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "Till", "name": "Till", "kind": "cash", "unit": books.iqd.to_string(),
               "account": books.account("cash").to_string(), "active": true}),
    )
    .await;

    let (_, seeded) = snapshot(&ctx).await;
    let supplier = make(
        &ctx,
        "party",
        "party",
        json!({"code": "S", "name": "Supplier", "kind": "supplier", "active": true}),
    )
    .await;
    let customer = make(
        &ctx,
        "party",
        "party",
        json!({"code": "C", "name": "Customer", "kind": "customer", "active": true}),
    )
    .await;
    let mut items = Vec::new();
    for n in 1..=5 {
        items.push(
            make(
                &ctx,
                "stock",
                "item",
                json!({"code": format!("I{n}"), "name": format!("Item {n}"), "kind": "goods",
                       "uom": "pcs", "sale_price_minor": "1000", "track_stock": true}),
            )
            .await,
        );
    }
    let lines = |qty: &str, price: &str| -> Vec<Value> {
        items
            .iter()
            .map(|i| json!({"item_id": i, "qty": qty, "unit_price_minor": price}))
            .collect()
    };
    call(
        &h,
        "sb_trade.invoice.save",
        json!({"kind": "purchase", "party_id": supplier, "date": "2026-01-01", "post": true,
               "lines": lines("1000", "400")}),
    )
    .await;
    // the masters and the opening stock stay single; the sale below is what gets copied
    let (schema, stocked) = snapshot(&ctx).await;
    // two sales to copy: most are paid in full, one in twenty still owes 2000
    let sell = |paid: &str| {
        json!({"kind": "sale", "party_id": customer, "date": "2026-01-02", "post": true,
               "lines": lines("1", "1000"),
               "payments": [{"account_id": till, "amount_minor": paid, "method": "cash"}]})
    };
    call(&h, "sb_trade.invoice.save", sell("5000")).await;
    let (_, settled) = snapshot(&ctx).await;
    call(&h, "sb_trade.invoice.save", sell("3000")).await;
    let (_, sold) = snapshot(&ctx).await;
    let open = (invoices / 20).max(1);

    let started = Instant::now();
    let fresh = |now: &HashMap<String, HashSet<String>>,
                 then: &HashMap<String, HashSet<String>>| {
        let mut out: Vec<(String, Vec<String>)> = now
            .iter()
            .map(|(t, ids)| {
                let new = ids
                    .iter()
                    .filter(|i| !then.get(t).is_some_and(|old| old.contains(*i)))
                    .cloned()
                    .collect::<Vec<_>>();
                (t.clone(), new)
            })
            .filter(|(_, new)| !new.is_empty())
            .collect();
        out.sort();
        out
    };
    // masters: copy k of the five items and of the customer
    for (table, ids) in fresh(&stocked, &seeded) {
        let n = match table.as_str() {
            "stock_item" => item_copies,
            "party_party" => parties,
            _ => continue,
        };
        let swap: Vec<_> = ids.iter().map(|i| (i.clone(), twin(i, "g"))).collect();
        copy(&ctx, &schema, &table, &ids, &swap, (1, n)).await;
    }
    // documents: copy g of the sale belongs to one of those customers and items
    let templates = [
        (fresh(&settled, &stocked), invoices - open),
        (fresh(&sold, &settled), open),
    ];
    for (mut sale, copies) in templates {
        // "last used" is one row per party, not one per document
        sale.retain(|(table, _)| !table.ends_with("_use"));
        let mut swap: Vec<(String, String)> = sale
            .iter()
            .flat_map(|(_, ids)| ids.iter().map(|i| (i.clone(), twin(i, "g"))))
            .collect();
        swap.push((
            customer.clone(),
            twin(&customer, &format!("g % {parties} + 1")),
        ));
        for i in &items {
            swap.push((i.clone(), twin(i, &format!("g % {item_copies} + 1"))));
        }
        for (table, ids) in &parents_first(&ctx, &schema, sale).await {
            copy(&ctx, &schema, table, ids, &swap, (1, copies)).await;
        }
    }
    if let Ok(url) = std::env::var("SARBAST_TEST_OWNER_DATABASE_URL") {
        let owner = PgPool::connect(&url).await.expect("owner");
        for table in sold.keys() {
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "analyze \"{schema}\".\"{table}\""
            )))
            .execute(&owner)
            .await
            .expect("analyze");
        }
    }
    println!(
        "seeded {invoices} invoices, {parties} parties, {} items in {:?}",
        item_copies * 5,
        started.elapsed()
    );

    let year = json!({"from": "2026-01-01", "to": "2026-12-31"});
    let mut calls: Vec<(&str, Value)> = vec![
        ("sb_setup.dashboard.shop", json!({})),
        ("sb_setup.home.desk", json!({})),
        (
            "sb_trade.invoice.page",
            json!({"kind": "sale", "limit": 50}),
        ),
        (
            "sb_trade.invoice.page",
            json!({"kind": "sale", "pay": "open", "limit": 200}),
        ),
        (
            "sb_trade.invoice.page",
            json!({"kind": "sale", "search": "cust", "limit": 50}),
        ),
        ("sb_money.payment.page", json!({"limit": 50})),
        ("sb_money.expense.page", json!({"limit": 50})),
        ("sb_money.cheque.list", json!({})),
        ("sb_money.instalment.list", json!({})),
        ("sb_ledger.document.list", json!({})),
        ("sb_party.party.list", json!({"kind": "all"})),
        (
            "sb_party.party.search",
            json!({"q": "Customer 1", "limit": 20}),
        ),
        ("sb_stock.item.list", json!({})),
        (
            "sb_stock.item.query",
            json!({"search": "Item 1", "page_size": 20}),
        ),
        ("sb_stock.stock.levels", json!({})),
        ("sb_stock.warehouse.list", json!({})),
    ];
    for report in [
        "sb_trade.report.sales_daily",
        "sb_trade.report.sales_by_item",
        "sb_trade.report.sales_by_customer",
        "sb_trade.report.aged_receivables",
        "sb_trade.report.unpaid_invoices",
        "sb_trade.report.cheque_status",
        "sb_ledger.report.trial_balance",
        "sb_ledger.report.balance_sheet",
        "sb_ledger.report.profit_loss",
        "sb_stock.report.stock_valuation",
    ] {
        calls.push((report, year.clone()));
    }
    let mut failed = Vec::new();
    for (cap, input) in calls {
        let started = Instant::now();
        let answer = h.call(&h.admin, cap, input.clone()).await;
        let took = started.elapsed().as_millis();
        println!("{took:>7} ms  {cap} {input}");
        if let Err(e) = answer {
            failed.push(format!("{cap}: {e} {}", e.body));
        }
    }
    assert!(failed.is_empty(), "{}", failed.join("\n"));

    // the copies are real books: what is owed is 2000 for every open sale
    let sales = call(
        &h,
        "sb_trade.invoice.page",
        json!({"kind": "sale", "limit": 1}),
    )
    .await;
    assert_eq!(sales["count"], json!(invoices + 2), "{sales}");
    let lopsided = texts(
        &ctx,
        format!(
            "select entry::text from \"{schema}\".\"ledger_journal_line\" group by entry \
             having sum(base_debit_minor) <> sum(base_credit_minor)"
        ),
    )
    .await;
    assert!(lopsided.is_empty(), "{lopsided:?}");
    let owed = texts(
        &ctx,
        format!(
            "select coalesce(sum(l.base_debit_minor - l.base_credit_minor), 0)::bigint::text \
             from \"{schema}\".\"ledger_journal_line\" l \
             join \"{schema}\".\"ledger_account\" a on a.id = l.account \
             where a.system_key = 'ar'"
        ),
    )
    .await;
    assert_eq!(owed, vec![(2000 * u64::from(open + 1)).to_string()]);
}
