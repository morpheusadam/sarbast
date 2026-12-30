//! A made-up Zhmeryar shop comes over whole: every balance it showed is the balance here.
//! The files in `tests/data` were written by Zhmeryar's own backup and export code from invented
//! rows; `expected.json` holds the figures its own services showed for them.

use base64::Engine as _;
use rust_decimal::Decimal;
use sarbast_posting::st;
use sarbast_testkit::{Actor, Harness, harness};
use serde_json::{Value, json};

const EXPECTED: &str = include_str!("data/expected.json");
const BACKUP: &[u8] = include_bytes!("data/shop.sql");
const MYSQL: &[u8] = include_bytes!("data/shop-mysql.sql");
const PARTIAL: &[u8] = include_bytes!("data/shop-mysqldump.sql");
const EXPORT: &[u8] = include_bytes!("data/shop-export.jsonl.gz");

async fn shop_owner(h: &Harness, tag: &str, currency: &str) -> Actor {
    let a = h.actor(tag).await;
    let v = json!({
        "company": { "name": "Shop" },
        "profile": { "preset": "iran", "currency": currency, "second_currency": "USD",
                     "rounding_minor": "0" },
        "edition_profile": "inventory",
    });
    h.call(&a, "sb_setup.setup.complete", v)
        .await
        .expect("setup");
    a
}

async fn read(h: &Harness, a: &Actor, file: &[u8]) -> Result<Value, String> {
    let data = base64::engine::general_purpose::STANDARD.encode(file);
    loop {
        let out = h
            .call(a, "sb_import.file.read", json!({ "data": data }))
            .await;
        match out.map_err(|e| e.code) {
            // the tests run side by side and only a few files are read at once
            Err(code) if code == "import.busy" => {
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            done => return done,
        }
    }
}

async fn book(h: &Harness, a: &Actor, token: &Value, shop: &str) -> Value {
    let v = json!({ "token": token, "shop_id": shop });
    h.call(a, "sb_import.file.commit", v).await.expect("commit");
    loop {
        let s = h.call(a, "sb_import.file.status", json!({ "token": token }));
        let s = s.await.expect("status");
        if s["state"] != "running" {
            return s;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
}

fn dec(v: &Value) -> Decimal {
    v.as_str().and_then(|s| s.parse().ok()).unwrap_or_default()
}

/// Sum of `debit - credit` on receivable and payable of one party, straight from the lines.
async fn balance(h: &Harness, a: &Actor, code: &str, unit: &str) -> i128 {
    let ctx = h.ctx(a);
    let p = st::find_one(&ctx, "party", "party", json!({ "code": code })).await;
    let p = st::id_of(&p.unwrap().expect("party")).unwrap().to_string();
    let u = st::find_one(&ctx, "ledger", "unit", json!({ "code": unit })).await;
    let u = st::id_of(&u.unwrap().expect("unit")).unwrap().to_string();
    let f = json!({ "party": p, "unit": u });
    let lines = st::list_all(&ctx, "ledger", "journal_line", Some(f), &[]).await;
    (lines.unwrap().iter())
        .map(|l| st::minor_of(l, "debit_minor") - st::minor_of(l, "credit_minor"))
        .sum()
}

async fn comes_over(file: &[u8], tag: &str, currency: &str, per_toman: i64) {
    let Some(h) = harness!() else { return };
    let a = shop_owner(&h, tag, currency).await;
    let seen = read(&h, &a, file).await.expect("read");
    let shop = &seen["shops"][0];
    let want: Value = serde_json::from_str(EXPECTED).unwrap();
    let want = &want["1"];
    assert_eq!(shop["counts"]["customers"], want["counts"]["customers"]);
    assert_eq!(shop["counts"]["products"], want["counts"]["products"]);
    assert_eq!(shop["counts"]["payments"], want["counts"]["payments"]);

    let s = book(&h, &a, &seen["token"], "1").await;
    assert_eq!(s["state"], "done", "{s:#}");
    let r = &s["report"];
    assert_eq!(r["differences"], 0, "{r:#}");
    assert_eq!(s["done"], s["total"]);

    // the accounts, against what Zhmeryar's own code showed
    let accounts = want["totals"]["accounts"].as_object().unwrap();
    assert_eq!(
        r["accounts"]["same"].as_u64().unwrap() + r["accounts"]["rounded"].as_u64().unwrap(),
        accounts.len() as u64
    );
    // the stock, line by line
    let stock = want["totals"]["stock"].as_object().unwrap();
    let some = stock.values().filter(|v| !dec(v).is_zero()).count();
    assert!(r["stock"]["same"].as_u64().unwrap() >= some as u64);
    assert_eq!(r["stock"]["different"], 0);
    // what still waited for the owner keeps waiting on the customer page
    let ctx = h.ctx(&a);
    let source = sarbast_import::source::read(file).unwrap();
    let open = |c: &&sarbast_import::source::Claim| c.company_id == 1 && c.status == "pending";
    let claims = st::list_all(&ctx, "portal", "claim", None, &[])
        .await
        .unwrap();
    assert_eq!(
        claims.len(),
        source.tables.claims.iter().filter(open).count()
    );
    assert!(
        claims
            .iter()
            .all(|c| st::str_of(c, "status") == Some("pending"))
    );
    let unapproved = (source.tables.customers.iter())
        .filter(|c| c.company_id == 1 && c.approval_status.as_deref() == Some("pending"));
    let signups = st::list_all(&ctx, "portal", "registration", None, &[])
        .await
        .unwrap();
    assert_eq!(signups.len(), unapproved.count());
    // customers who never sold to the shop owe exactly what they owed there
    let parties = st::list_all(&ctx, "party", "party", None, &[])
        .await
        .unwrap();
    let mut checked = 0;
    for (id, w) in want["totals"]["customers"].as_object().unwrap() {
        let c = (source.tables.customers.iter()).find(|c| c.id.to_string() == *id);
        let name = &c.expect("customer").name;
        let p = (parties.iter().find(|p| st::str_of(p, "name") == Some(name))).expect("party");
        if st::str_of(p, "kind") != Some("customer") {
            continue;
        }
        let code = st::str_of(p, "code").unwrap();
        let local = (dec(&w["IRR"]) * Decimal::from(per_toman)).round();
        let got = balance(&h, &a, code, currency).await;
        assert!(
            (Decimal::from(got) - local).abs() <= Decimal::TEN,
            "{name}: {got} {local}"
        );
        let usd = (dec(&w["USD"]) * Decimal::ONE_HUNDRED).round();
        assert_eq!(
            Decimal::from(balance(&h, &a, code, "USD").await),
            usd,
            "{name}"
        );
        checked += 1;
    }
    assert!(checked > 5, "only {checked} customers compared");

    // the same file again changes nothing
    let again = read(&h, &a, file).await.expect("read again");
    assert!(again["shops"][0]["already"].is_string());
    let s = book(&h, &a, &again["token"], "1").await;
    assert_eq!(s["state"], "done");
    let now = st::list_all(&ctx, "party", "party", None, &[])
        .await
        .unwrap();
    assert_eq!(now.len(), parties.len());
}

#[tokio::test]
async fn a_backup_comes_over_in_toman() {
    comes_over(BACKUP, "zh-toman", "IRT", 1).await;
}

#[tokio::test]
async fn a_mysql_backup_comes_over_in_rial() {
    comes_over(MYSQL, "zh-rial", "IRR", 10).await;
}

#[tokio::test]
async fn an_export_comes_over() {
    comes_over(EXPORT, "zh-export", "IRT", 1).await;
}

/// The fixtures with their one other person at work: without a movement of their own, nobody can
/// tell an account belonged to this shop.
fn with_a_worker(file: &[u8]) -> Vec<u8> {
    use std::io::{Read, Write};
    if !file.starts_with(&[0x1f, 0x8b]) {
        let sql = std::str::from_utf8(file).expect("sql");
        let (before, after) = ("'فاکتور inv-000001', 1,", "'فاکتور inv-000001', 3,");
        assert!(sql.contains(before));
        return sql.replacen(before, after, 1).into_bytes();
    }
    let mut text = String::new();
    flate2::read::GzDecoder::new(file)
        .read_to_string(&mut text)
        .expect("unpack");
    let worker = json!({ "t": "users", "r": { "id": 3, "name": "Sara \"Staff\" O'Brien",
                         "email": "staff@example.test", "role": null } });
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    for (n, line) in text.lines().enumerate() {
        let line = if line.starts_with(r#"{"t":"stock_movements","r":{"id":1,"#) {
            line.replacen("\"user_id\":1,", "\"user_id\":3,", 1)
        } else {
            line.replacen("\"users\":1,", "\"users\":2,", 1)
        };
        writeln!(gz, "{line}").expect("write");
        if n == 0 {
            writeln!(gz, "{worker}").expect("write");
        }
    }
    gz.finish().expect("finish")
}

#[tokio::test]
async fn the_people_of_the_old_shop_wait_for_an_invitation() {
    let Some(h) = harness!() else { return };
    for (file, tag) in [(BACKUP, "zh-staff-sql"), (EXPORT, "zh-staff-export")] {
        let a = shop_owner(&h, tag, "IRT").await;
        let seen = read(&h, &a, &with_a_worker(file)).await.expect("read");
        let s = book(&h, &a, &seen["token"], "1").await;
        assert_eq!(s["state"], "done", "{tag}: {s:#}");

        // name, login email and the smallest job, nothing else
        let staff = h.call(&a, "sb_import.staff.list", json!({})).await;
        assert_eq!(
            staff.expect("staff")["items"],
            json!([{ "name": "Sara \"Staff\" O'Brien", "email": "staff@example.test",
                     "role": "storekeeper" }]),
            "{tag}"
        );
        // only who may invite reads it, and the saved run is no way around that
        let helper = h
            .member(&a, &format!("{tag}-help"), &["setup.manager"])
            .await;
        for (who, what) in [
            (&helper, "sb_import.staff.list"),
            (&a, "setup.import_run.list"),
        ] {
            let e = h.call(who, what, json!({})).await.expect_err(what);
            assert_eq!(e.status, 403, "{what}: {e:?}");
        }
    }
}

#[tokio::test]
async fn what_cannot_come_over_says_why_and_writes_nothing() {
    let Some(h) = harness!() else { return };
    let a = shop_owner(&h, "zh-no", "IRT").await;
    for (file, code) in [
        (&b""[..], "import.empty"),
        (b"%PDF-1.7 something else", "import.not_zhmeryar"),
        (PARTIAL, "import.incomplete"),
        (&BACKUP[..BACKUP.len() / 2], "import.damaged"),
        (&EXPORT[..EXPORT.len() / 2], "import.damaged"),
    ] {
        assert_eq!(read(&h, &a, file).await.unwrap_err(), code);
    }
    // a company that keeps its books in dinars
    let b = shop_owner(&h, "zh-iqd", "IQD").await;
    let seen = read(&h, &b, BACKUP).await.expect("read");
    let s = book(&h, &b, &seen["token"], "1").await;
    assert_eq!(s["state"], "failed");
    assert_eq!(s["error"]["code"], "import.base_currency");
    // the file belongs to the workspace that sent it
    let v = json!({ "token": seen["token"] });
    let e = h.call(&a, "sb_import.file.status", v).await.unwrap_err();
    assert_eq!(e.code, "import.gone");
    let ctx = h.ctx(&b);
    let parties = st::list_all(&ctx, "party", "party", None, &[])
        .await
        .unwrap();
    assert!(parties.is_empty());
}

/// A packed export of one made-up shop: `rows` as `(table, row)` after the company.
fn small_export(rows: &[(&str, Value)]) -> Vec<u8> {
    use std::io::Write;
    let company = json!({
        "id": 7, "user_id": 1, "name": "Small shop", "currency": "IRR",
        "registration_number": "4411", "invoice_footer": "Thank you", "logo": "logos/a.png",
        "usd_to_irr": "0", "created_at": "2026-05-01T10:00:00+03:30",
    });
    let header = json!({ "t": "header", "format": "zhmeryar-export", "version": 1,
                         "money_label": "toman" });
    let mut lines = vec![header];
    let mut counts = serde_json::Map::new();
    for (t, r) in std::iter::once(("companies", company)).chain(rows.iter().cloned()) {
        let n = counts.get(t).and_then(Value::as_u64).unwrap_or(0);
        counts.insert(t.into(), json!(n + 1));
        lines.push(json!({ "t": t, "r": r }));
    }
    lines.push(json!({ "t": "footer", "counts": counts, "totals": {} }));
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    for l in lines {
        writeln!(gz, "{l}").expect("write");
    }
    gz.finish().expect("finish")
}

#[tokio::test]
async fn money_on_a_cancelled_invoice_is_shown_before_anything_is_saved() {
    let Some(h) = harness!() else { return };
    let a = shop_owner(&h, "zh-void", "IRT").await;
    let file = small_export(&[
        ("users", json!({ "id": 1, "name": "Owner" })),
        ("users", json!({ "id": 2, "name": "Helper" })),
        // an account of the same installation that never worked in this shop
        ("users", json!({ "id": 3, "name": "Stranger" })),
        (
            "warehouses",
            json!({ "id": 1, "company_id": 7, "code": "W1", "name": "Back room",
                    "is_default": true, "is_active": true }),
        ),
        (
            "products",
            json!({ "id": 1, "company_id": 7, "sku": "A1", "name": "Tea", "unit": "pcs",
                    "cost_price": "0", "sale_price": "0", "tax_rate": "0", "track_stock": true,
                    "reorder_level": "0", "is_active": true }),
        ),
        (
            "stock_levels",
            json!({ "company_id": 7, "product_id": 1, "warehouse_id": 1, "quantity": "1" }),
        ),
        (
            "stock_movements",
            json!({ "id": 1, "company_id": 7, "movement_number": "M-1",
                    "movement_date": "2026-05-01", "type": "in", "product_id": 1,
                    "warehouse_id": 1, "quantity": "1", "user_id": 2 }),
        ),
        (
            "accounts",
            json!({ "id": 1, "company_id": 7, "code": "1", "name": "Cash", "type": "asset",
                    "balance": "500000", "is_active": true }),
        ),
        (
            "customers",
            json!({ "id": 1, "company_id": 7, "name": "Buyer", "credit_limit": "0",
                    "is_active": true }),
        ),
        (
            "invoices",
            json!({ "id": 1, "company_id": 7, "customer_id": 1, "invoice_number": "S-1",
                    "issue_date": "2026-05-02", "type": "sales", "status": "cancelled",
                    "discount": "0", "tax": "0", "total": "500000" }),
        ),
        (
            "payments",
            json!({ "id": 1, "company_id": 7, "invoice_id": 1, "account_id": 1,
                    "payment_number": "R-1", "payment_date": "2026-05-02", "type": "receipt",
                    "method": "cash", "amount": "500000" }),
        ),
    ]);
    let seen = read(&h, &a, &file).await.expect("read");
    let notes = &seen["shops"][0]["notes"];
    assert_eq!(notes["void_invoice_payment"], 1);
    assert_eq!(notes["users_not_created"], 1);
    assert_eq!(notes["logo_not_taken"], 1);

    let s = book(&h, &a, &seen["token"], "7").await;
    assert_eq!(s["state"], "differences", "{s:#}");
    let row = &s["report"]["customers"]["rows"][0];
    assert_eq!(row["zhmeryar_minor"], "0", "{row}");
    assert_eq!(row["sarbast_minor"], "-500000");
    let ctx = h.ctx(&a);
    let parties = st::list_all(&ctx, "party", "party", None, &[])
        .await
        .unwrap();
    assert!(parties.is_empty(), "nothing before the owner says yes");

    let v = json!({ "token": seen["token"], "shop_id": "7", "accept": true });
    h.call(&a, "sb_import.file.commit", v)
        .await
        .expect("commit");
    let s = loop {
        let v = json!({ "token": seen["token"] });
        let s = h
            .call(&a, "sb_import.file.status", v)
            .await
            .expect("status");
        if s["state"] != "running" {
            break s;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    };
    assert_eq!(s["state"], "done", "{s:#}");
    let notes = &s["report"]["notes"];
    assert_eq!(notes["users_not_created"]["samples"], json!(["Helper"]));
    assert_eq!(notes["void_invoice_payment"]["count"], 1);
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .unwrap();
    assert_eq!(st::str_of(&company[0], "registration_number"), Some("4411"));
    assert_eq!(
        company[0].get("print_settings").unwrap()["footer_note"],
        "Thank you"
    );
}

#[tokio::test]
async fn the_export_and_then_the_backup_of_one_shop_book_it_once() {
    let Some(h) = harness!() else { return };
    let a = shop_owner(&h, "zh-twice", "IRT").await;
    let seen = read(&h, &a, EXPORT).await.expect("export");
    assert_eq!(book(&h, &a, &seen["token"], "1").await["state"], "done");
    let ctx = h.ctx(&a);
    let count = || async {
        let v = st::list_all(&ctx, "trade", "invoice", None, &[]).await;
        v.unwrap().len()
    };
    let booked = count().await;
    let again = read(&h, &a, BACKUP).await.expect("backup");
    assert!(again["shops"][0]["already"].is_string(), "{again:#}");
    assert_eq!(book(&h, &a, &again["token"], "1").await["state"], "done");
    assert_eq!(count().await, booked);
}

#[tokio::test]
async fn an_export_brings_the_company_details_and_pictures() {
    let Some(h) = harness!() else { return };
    let a = shop_owner(&h, "impco", "IRT").await;
    let seen = read(&h, &a, EXPORT).await.expect("read");
    let done = book(&h, &a, &seen["token"], "1").await;
    assert_eq!(done["state"], "done", "{done:#}");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .unwrap();
    assert_eq!(s["company"]["registration_number"], "R-7001");
    assert_eq!(s["company"]["email"], "shop@example.test");
    assert_eq!(s["company"]["website"], "https://shop.example.test");
    assert_eq!(s["company"]["brand_color"], "#0a7f5a");
    assert_eq!(s["print"]["footer_note"], "متشکریم 🌷");
    let art = h.call(&a, "sb_setup.art.get", json!({})).await.unwrap();
    for kind in ["logo", "signature", "stamp"] {
        let url = art[kind].as_str().unwrap();
        assert!(url.starts_with("data:image/png;base64,"), "{kind}: {url}");
    }
}

#[tokio::test]
async fn a_picture_that_cannot_be_kept_is_told_in_the_report() {
    let Some(h) = harness!() else { return };
    let a = shop_owner(&h, "impgif", "IRT").await;
    let mut text = String::new();
    std::io::Read::read_to_string(&mut flate2::read::GzDecoder::new(EXPORT), &mut text).unwrap();
    let text = text.replacen("image/png", "image/gif", 1);
    let seen = read(&h, &a, text.as_bytes()).await.expect("read");
    let done = book(&h, &a, &seen["token"], "1").await;
    assert_eq!(done["state"], "done", "{done:#}");
    let told = &done["report"]["notes"]["skipped_picture"];
    assert_eq!(told["count"], 1, "{done:#}");
}

#[tokio::test]
async fn rounding_leaves_no_paid_invoice_open_and_raises_no_alarm() {
    let Some(h) = harness!() else { return };
    let a = shop_owner(&h, "zh-round", "IRT").await;
    let account = |id: i64, name: &str, kind: &str, balance: &str| {
        let r = json!({ "id": id, "company_id": 7, "code": id.to_string(), "name": name,
                        "type": kind, "balance": balance, "is_active": true });
        ("accounts", r)
    };
    let invoice = |id: i64, total: &str| {
        let r = json!({ "id": id, "company_id": 7, "customer_id": 1,
                        "invoice_number": format!("S-{id}"), "issue_date": "2026-05-02",
                        "type": "sales", "status": "paid", "discount": "0", "tax": "0",
                        "total": total });
        ("invoices", r)
    };
    let payment = |id: i64, invoice: i64, amount: &str| {
        let r = json!({ "id": id, "company_id": 7, "invoice_id": invoice, "account_id": 1,
                        "payment_number": format!("R-{id}"), "payment_date": "2026-05-02",
                        "type": "receipt", "method": "cash", "amount": amount });
        ("payments", r)
    };
    let mut rows = vec![
        account(1, "Cash", "asset", "301.85"),
        account(2, "Capital", "equity", "2.00"),
        (
            "customers",
            json!({ "id": 1, "company_id": 7, "name": "Buyer", "credit_limit": "0",
                    "is_active": true }),
        ),
        // each half rounds up: together a toman more than the invoice
        invoice(1, "101.24"),
        payment(1, 1, "50.62"),
        payment(2, 1, "50.62"),
        // each part rounds down: together a toman less than the invoice
        invoice(2, "200.61"),
        payment(3, 2, "100.31"),
        payment(4, 2, "50.15"),
        payment(5, 2, "50.15"),
    ];
    for id in 1..=4 {
        rows.push((
            "journal_entries",
            json!({ "id": id, "company_id": 7, "entry_number": format!("J-{id}"),
                    "entry_date": "2026-05-03", "status": "posted" }),
        ));
        for (n, account, customer, kind) in
            [(0, None, Some(1), "debit"), (1, Some(2), None, "credit")]
        {
            rows.push((
                "transactions",
                json!({ "id": id * 2 + n, "company_id": 7, "journal_entry_id": id,
                        "account_id": account, "customer_id": customer, "type": kind,
                        "amount": "0.50" }),
            ));
        }
    }
    let seen = read(&h, &a, &small_export(&rows)).await.expect("read");
    let s = book(&h, &a, &seen["token"], "7").await;
    assert_eq!(s["state"], "done", "{s:#}");
    let ctx = h.ctx(&a);
    let invoices = st::list_all(&ctx, "trade", "invoice", None, &[])
        .await
        .unwrap();
    assert_eq!(invoices.len(), 2);
    for i in &invoices {
        let total = st::minor_of(i, "total_minor");
        assert_eq!(st::minor_of(i, "paid_minor"), total, "{i:#}");
    }
}
