//! `sb_setup.dashboard.shop`: the figures of the shop's home, who gets which of them, and its speed
//! on a big shop (needs the test database).

use std::time::Instant;

use sarbast_posting::{sql, st};
use sarbast_testkit::fixtures::{Books, basic_books};
use sarbast_testkit::{Harness, harness};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use time::Duration;
use uuid::Uuid;

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> Uuid {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .expect("create");
    st::id_of(&r).expect("id")
}

async fn today(h: &Harness) -> time::Date {
    sarbast_ledger::close::business_date(&h.ctx(&h.admin))
        .await
        .expect("date")
}

fn day(d: time::Date) -> String {
    sarbast_ledger::util::fmt_date(d)
}

fn minor(v: &Value) -> i128 {
    v["minor"].as_str().expect("minor").parse().expect("number")
}

struct Shop {
    books: Books,
    customer: Uuid,
    supplier: Uuid,
    cup: Uuid,
}

/// A customer, a supplier and a cup: 100 bought at 400, 10 sold at 1000 yesterday and unpaid, a
/// month ago 4 sold.
async fn open(h: &Harness) -> Shop {
    let ctx = h.ctx(&h.admin);
    let books = basic_books(&ctx).await;
    let who = |code: &str, name: &str, kind: &str| json!({"code": code, "name": name, "kind": kind, "active": true});
    let shop = Shop {
        books,
        supplier: make(&ctx, "party", "party", who("S-1", "Supplier", "supplier")).await,
        customer: make(&ctx, "party", "party", who("C-1", "علی", "customer")).await,
        cup: make(
            &ctx,
            "stock",
            "item",
            json!({"code": "CUP", "name": "Cup", "kind": "goods", "uom": "pcs",
                   "sale_price_minor": "1000", "track_stock": true, "reorder_level": "90"}),
        )
        .await,
    };
    let now = today(h).await;
    for (kind, party, ago, qty, price) in [
        ("purchase", shop.supplier, 40, "100", "400"),
        ("sale", shop.customer, 35, "4", "1000"),
        ("sale", shop.customer, 1, "10", "1000"),
    ] {
        let d = now - Duration::days(ago);
        h.call(
            &h.admin,
            "sb_trade.invoice.save",
            json!({"kind": kind, "party_id": party, "post": true, "date": day(d), "due_date": day(d),
                   "lines": [{"item_id": shop.cup, "qty": qty, "unit_price_minor": price}]}),
        )
        .await
        .unwrap_or_else(|e| panic!("{kind}: {e} {}", e.body));
    }
    shop
}

async fn dash(h: &Harness, who: &sarbast_testkit::Actor, input: Value) -> Value {
    h.call(who, "sb_setup.dashboard.shop", input)
        .await
        .unwrap_or_else(|e| panic!("dashboard: {e} {}", e.body))
}

#[tokio::test]
async fn figures_compare_like_with_like() {
    let Some(h) = harness!() else { return };
    let shop = open(&h).await;
    let now = today(&h).await;
    let out = dash(
        &h,
        &h.admin,
        json!({"from": day(now - Duration::days(6)), "to": day(now),
               "prev_from": day(now - Duration::days(36)), "prev_to": day(now - Duration::days(30))}),
    )
    .await;
    assert_eq!(minor(&out["sales"]["amount"]), 10_000);
    assert_eq!(minor(&out["sales"]["prev"]), 4_000);
    assert_eq!(out["sales"]["count"], 1);
    assert_eq!(out["sales"]["spark"].as_array().unwrap().len(), 14);
    assert_eq!(minor(&out["profit"]["amount"]), 6_000);
    assert_eq!(out["profit"]["missing_cost"], false);
    assert_eq!(minor(&out["received"]["amount"]), 0);
    assert_eq!(out["debts"]["count"], 2);
    assert_eq!(minor(&out["debts"]["amount"]), 14_000);
    assert_eq!(out["debts"]["rows"][0]["name"], "علی");
    assert_eq!(out["debts"]["rows"][0]["days"], 35);
    assert_eq!(out["bills"]["count"], 1);
    assert_eq!(minor(&out["bills"]["amount"]), 40_000);
    assert_eq!(out["low_stock"]["count"], 1);
    assert_eq!(out["low_stock"]["rows"][0]["item_id"], shop.cup.to_string());
    assert_eq!(out["low_stock"]["rows"][0]["on_hand"], "86");
    assert_eq!(minor(&out["stock"]["total"]), 86 * 400);
    assert_eq!(out["best"][0]["qty"], "10");
    assert_eq!(out["statuses"]["unpaid"], 1);
    assert_eq!(out["counts"]["items"], 1);
    assert_eq!(out["counts"]["customers"], 1);
    assert_eq!(out["series"]["by"], "day");
    assert_eq!(out["series"]["rows"].as_array().unwrap().len(), 30);
    assert_eq!(out["months"].as_array().unwrap().len(), 6);
    assert_eq!(out["outlook"]["days"].as_array().unwrap().len(), 14);
    // the late bill is expected out today
    assert_eq!(minor(&out["outlook"]["days"][0]["out"]), 40_000);
    assert_eq!(minor(&out["receivable"]["amount"]), 14_000);
    assert_eq!(minor(&out["payable"]["amount"]), 40_000);
    assert_eq!(out["flow"].as_array().unwrap().len(), 6);
    assert_eq!(minor(&out["flow"][5]["in"]), 0);

    let books = &shop.books;
    let till = make(
        &h.ctx(&h.admin),
        "money",
        "cash_account",
        json!({"code": "T", "name": "Till", "kind": "cash", "unit": books.iqd.to_string(),
               "account": books.account("cash").to_string(), "active": true}),
    )
    .await;
    for (kind, party, amount) in [
        ("receipt", shop.customer, "3000"),
        ("payment", shop.supplier, "1000"),
    ] {
        h.call(
            &h.admin,
            "sb_money.payment.save",
            json!({"kind": kind, "party_id": party, "account_id": till,
                   "date": day(now), "amount_minor": amount}),
        )
        .await
        .unwrap_or_else(|e| panic!("{kind}: {e} {}", e.body));
    }
    let out = dash(&h, &h.admin, json!({})).await;
    assert_eq!(minor(&out["flow"][5]["in"]), 3_000);
    assert_eq!(minor(&out["flow"][5]["out"]), 1_000);
    assert_eq!(minor(&out["receivable"]["amount"]), 11_000);
    assert_eq!(minor(&out["payable"]["amount"]), 39_000);

    // money in another currency counts at the value frozen on it
    let till = h
        .call(
            &h.admin,
            "sb_money.account.save",
            json!({"name": "Dollars", "kind": "cash", "unit_id": shop.books.usd}),
        )
        .await
        .expect("dollar till");
    h.call(
        &h.admin,
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": shop.customer, "account_id": till["id"],
               "date": day(now), "amount_minor": "200", "rate": "1300"}),
    )
    .await
    .unwrap_or_else(|e| panic!("dollar receipt: {e} {}", e.body));
    // buying dollars with dinars moves nothing in or out
    h.call(
        &h.admin,
        "sb_money.transfer.save",
        json!({"from_account_id": cashbox["id"], "to_account_id": till["id"], "date": day(now),
               "amount_minor": "1300", "to_amount_minor": "100", "rate": "1300"}),
    )
    .await
    .unwrap_or_else(|e| panic!("exchange: {e} {}", e.body));
    // nor does valuing the dollars again
    h.call(
        &h.admin,
        "sb_money.fx.revalue",
        json!({"unit": "USD", "date": day(now), "rate": "1500"}),
    )
    .await
    .unwrap_or_else(|e| panic!("revalue: {e} {}", e.body));
    let out = dash(&h, &h.admin, json!({})).await;
    assert_eq!(minor(&out["flow"][5]["in"]), 3_000 + 2_600);
    assert_eq!(minor(&out["flow"][5]["out"]), 1_000);
}

/// The one invoice of `kind` posted `ago` days ago.
async fn posted(ctx: &Ctx, ago: i64, now: time::Date) -> Uuid {
    let inv = sql::table(ctx, "trade", "invoice").expect("table");
    let d = day(now - Duration::days(ago));
    one(ctx, format!("select id from {inv} where \"date\" = '{d}'")).await
}

#[tokio::test]
async fn returns_and_money_on_account_come_off_the_debts() {
    let Some(h) = harness!() else { return };
    let shop = open(&h).await;
    let ctx = h.ctx(&h.admin);
    let now = today(&h).await;
    let sale = posted(&ctx, 1, now).await;
    h.call(
        &h.admin,
        "sb_trade.invoice.save",
        json!({"kind": "sale_return", "party_id": shop.customer, "post": true, "date": day(now),
               "return_of": sale,
               "lines": [{"item_id": shop.cup, "qty": "10", "unit_price_minor": "1000"}]}),
    )
    .await
    .unwrap_or_else(|e| panic!("return: {e} {}", e.body));
    let out = dash(&h, &h.admin, json!({"from": day(now - Duration::days(60))})).await;
    // only the month-old sale of 4000 is still owed
    assert_eq!(out["debts"]["count"], 1, "{out}");
    assert_eq!(minor(&out["debts"]["amount"]), 4_000);
    assert_eq!(out["debts"]["rows"][0]["days"], 35);
    assert_eq!(out["statuses"]["overdue"], 1);

    let till = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "C1", "name": "Till", "kind": "cash", "unit": shop.books.iqd.to_string(),
               "account": shop.books.account("cash").to_string()}),
    )
    .await;
    for (kind, party, amount) in [
        ("receipt", shop.customer, "4000"),
        ("payment", shop.supplier, "40000"),
    ] {
        h.exec(
            &h.admin,
            "sb_money.payment.save",
            json!({"kind": kind, "party_id": party, "account_id": till, "amount_minor": amount,
                   "method": "cash", "date": day(now)}),
        )
        .await
        .unwrap_or_else(|e| panic!("{kind}: {e} {:?}", e.errors));
    }
    let out = dash(&h, &h.admin, json!({"from": day(now - Duration::days(60))})).await;
    assert_eq!(out["debts"]["count"], 0, "{out}");
    assert_eq!(minor(&out["debts"]["amount"]), 0);
    assert_eq!(out["statuses"]["overdue"], 0);
    assert_eq!(out["bills"]["count"], 0);
    assert_eq!(minor(&out["outlook"]["days"][0]["out"]), 0);
}

#[tokio::test]
async fn an_opening_balance_is_a_debt_too() {
    let Some(h) = harness!() else { return };
    let shop = open(&h).await;
    let now = today(&h).await;
    h.call(
        &h.admin,
        "sb_ledger.opening.post",
        json!({"date": day(now - Duration::days(10)),
               "lines": [{"party_id": shop.customer, "side": "owes_us", "amount_minor": "700"}]}),
    )
    .await
    .unwrap_or_else(|e| panic!("opening: {e} {}", e.body));
    let out = dash(&h, &h.admin, json!({})).await;
    assert_eq!(out["debts"]["count"], 3, "{out}");
    assert_eq!(minor(&out["debts"]["amount"]), 14_700);
}

#[tokio::test]
async fn persian_months_start_where_the_persian_calendar_says() {
    let Some(h) = harness!() else { return };
    open(&h).await;
    let now = today(&h).await;
    let out = dash(&h, &h.admin, json!({"calendar": "jalali"})).await;
    let start = sarbast_posting::jalali::jalali_month_start(now);
    assert_eq!(out["month"]["from"], day(start));
    assert_eq!(out["months"][5]["from"], day(start));
    assert_eq!(
        out["months"][4]["from"],
        day(sarbast_posting::jalali::add_jalali_months(now, -1))
    );
}

#[tokio::test]
async fn money_and_cost_stay_with_those_allowed_to_see_them() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("shopdash").await;
    basic_books(&h.ctx(&owner)).await;
    let seller = h.member(&owner, "dashseller", &["trade.manager"]).await;
    let out = dash(&h, &seller, json!({})).await;
    assert!(out.get("sales").is_some() && out.get("receivable").is_some());
    for hidden in [
        "profit", "expenses", "received", "cash", "cheques", "bills", "outlook", "stock",
        "usd_rate", "flow", "payable",
    ] {
        assert!(out.get(hidden).is_none(), "{hidden} leaked: {out}");
    }
    assert!(out["series"]["rows"][0].get("profit").is_none());
    assert!(out["months"][0].get("expenses").is_none());
    let nobody = h.member(&owner, "dashnobody", &["party.viewer"]).await;
    let out = dash(&h, &nobody, json!({})).await;
    assert!(
        out.get("sales").is_none() && out.get("cash").is_none() && out.get("low_stock").is_none()
    );
}

/// SQL in the shop's own workspace (the tables are behind row-level security).
async fn run(ctx: &Ctx, query: String, bind: Uuid) {
    sotun_engine::unit(
        ctx,
        Box::pin(async move {
            let mut tx = sql::read_tx(ctx).await?;
            sqlx::query("set local statement_timeout = 0")
                .execute(tx.conn())
                .await
                .expect("timeout");
            sqlx::query(sqlx::AssertSqlSafe(query))
                .bind(bind)
                .execute(tx.conn())
                .await
                .expect("sql");
            tx.commit().await?;
            Ok(())
        }),
    )
    .await
    .expect("unit");
}

/// `n` copies of the row `id`, each with the given columns replaced (SQL over the series `g`).
async fn copies(ctx: &Ctx, table: &str, id: Uuid, n: i32, change: &str) {
    run(
        ctx,
        format!(
            "insert into {table} select (jsonb_populate_record(null::{table}, to_jsonb(r) || {change})).* \
             from {table} r, generate_series(1, {n}) g where r.id = $1"
        ),
        id,
    )
    .await;
}

async fn one(ctx: &Ctx, query: String) -> Uuid {
    let mut tx = sql::read_tx(ctx).await.expect("tx");
    let id = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
        .fetch_one(tx.conn())
        .await
        .expect("row");
    tx.commit().await.expect("commit");
    id
}

/// 20,000 items and 50,000 invoices with their lines, entries and stock moves. Run by name:
/// `cargo test -p sarbast-setup --test shop_dash speed -- --ignored --nocapture`.
#[tokio::test]
#[ignore = "fills a big shop; run when the dashboard queries change"]
async fn speed_on_a_big_shop() {
    let Some(h) = harness!() else { return };
    let shop = open(&h).await;
    let ctx = h.ctx(&h.admin);
    let t = |app: &str, model: &str| sql::table(&ctx, app, model).expect("table");
    let (item, inv, line) = (
        t("stock", "item"),
        t("trade", "invoice"),
        t("trade", "invoice_line"),
    );
    let (entry, jline) = (t("ledger", "journal_entry"), t("ledger", "journal_line"));
    let mv = t("stock", "stock_move");
    copies(
        &ctx,
        &item,
        shop.cup,
        20_000,
        "jsonb_build_object('id', gen_random_uuid(), 'code', 'G' || g, 'name', 'Good ' || g)",
    )
    .await;
    let sale = one(
        &ctx,
        format!("select id from {inv} where kind::text = 'sale' order by \"date\" desc limit 1"),
    )
    .await;
    copies(
        &ctx,
        &inv,
        sale,
        50_000,
        "jsonb_build_object('id', gen_random_uuid(), 'number', 'B' || g, 'idem_key', null, \
         'journal_entry', null, 'date', (current_date - (g % 365))::text, \
         'due_date', (current_date - (g % 365) + 15)::text, 'paid_minor', case when g % 5 = 0 then 0 else 10000 end)",
    )
    .await;
    let first = one(
        &ctx,
        format!("select id from {line} where invoice = '{sale}' limit 1"),
    )
    .await;
    run(
        &ctx,
        format!(
        "insert into {line} select (jsonb_populate_record(null::{line}, to_jsonb(r) || jsonb_build_object( \
           'id', gen_random_uuid(), 'invoice', i.id, 'seq', s.seq, 'item', g.id))).* \
         from {line} r \
         cross join (select id, row_number() over () as n from {inv} where number like 'B%') i \
         cross join (values (1), (2)) s(seq) \
         join (select id, row_number() over () as n from {item}) g on g.n = (i.n * s.seq) % 20000 + 1 \
         where r.id = $1"
        ),
        first,
    )
    .await;
    let stock_move = one(&ctx, format!("select id from {mv} limit 1")).await;
    run(
        &ctx,
        format!(
        "insert into {mv} select (jsonb_populate_record(null::{mv}, to_jsonb(r) || jsonb_build_object( \
           'id', gen_random_uuid(), 'item', l.item, 'qty', 1, 'direction', 'out', 'source_id', l.id))).* \
         from {mv} r, {line} l join {inv} i on i.id = l.invoice where r.id = $1 and i.number like 'B%'"
        ),
        stock_move,
    )
    .await;
    let e = one(
        &ctx,
        format!("select id from {entry} order by \"date\" desc limit 1"),
    )
    .await;
    run(
        &ctx,
        format!(
        "insert into {entry} select (jsonb_populate_record(null::{entry}, to_jsonb(r) || jsonb_build_object( \
           'id', gen_random_uuid(), 'number', 'B' || g, 'idem_key', null, 'source_id', 'B' || g, \
           'date', (current_date - (g % 365))::text))).* \
         from {entry} r, generate_series(1, 50000) g where r.id = $1"
        ),
        e,
    )
    .await;
    run(
        &ctx,
        format!(
        "insert into {jline} select (jsonb_populate_record(null::{jline}, to_jsonb(r) || jsonb_build_object( \
           'id', gen_random_uuid(), 'entry', n.id))).* \
         from {jline} r, {entry} n where r.entry = $1 and n.number like 'B%'"
        ),
        e,
    )
    .await;
    for table in [&item, &inv, &line, &entry, &jline, &mv] {
        sqlx::query(sqlx::AssertSqlSafe(format!("analyze {table}")))
            .execute(&h.owner)
            .await
            .expect("analyze");
    }

    let now = today(&h).await;
    // the first call warms the cache
    dash(&h, &h.admin, json!({"calendar": "jalali"})).await;
    for (name, days) in [("month", 29), ("year", 364)] {
        let start = Instant::now();
        let out = dash(
            &h,
            &h.admin,
            json!({"calendar": "jalali", "from": day(now - Duration::days(days)), "to": day(now)}),
        )
        .await;
        let ms = start.elapsed().as_millis();
        println!(
            "dashboard.shop {name}: {ms} ms, {} invoices",
            out["counts"]["invoices"]
        );
        assert!(out["counts"]["invoices"].as_i64().unwrap() >= 50_000);
        assert!(out["counts"]["items"].as_i64().unwrap() >= 20_000);
    }
}
