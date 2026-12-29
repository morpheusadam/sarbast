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
    (h.call(a, "sb_import.file.read", json!({ "data": data }))
        .await)
        .map_err(|e| e.code)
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
    // customers who never sold to the shop owe exactly what they owed there
    let ctx = h.ctx(&a);
    let parties = st::list_all(&ctx, "party", "party", None, &[])
        .await
        .unwrap();
    let mut checked = 0;
    let source = sarbast_import::source::read(file).unwrap();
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
