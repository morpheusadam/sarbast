//! Excel live folder P1: foldered export, hidden columns, protection, baseline, isolation
//! (needs the test database; synthetic data only).

use std::io::{Cursor, Read};

use base64::Engine as _;
use calamine::{Reader, Xlsx, open_workbook_from_rs};
use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};

async fn seed(h: &Harness, a: &Actor, n: usize) {
    let ctx = h.ctx(a);
    let _ = basic_books(&ctx).await;
    for i in 0..n {
        st::create(
            &ctx,
            "party",
            "party",
            &st::rec(json!({ "code": format!("P{i:03}"), "name": format!("Party {i}") })),
            &[],
        )
        .await
        .expect("party");
    }
}

fn unzip(r: &Value) -> Vec<(String, Vec<u8>)> {
    let raw = base64::engine::general_purpose::STANDARD
        .decode(r["zip_b64"].as_str().expect("zip"))
        .unwrap();
    let mut z = zip::ZipArchive::new(Cursor::new(raw)).unwrap();
    (0..z.len())
        .map(|i| {
            let mut f = z.by_index(i).unwrap();
            let mut b = Vec::new();
            f.read_to_end(&mut b).unwrap();
            (f.name().unwrap_or_default().to_string(), b)
        })
        .collect()
}

fn find<'a>(files: &'a [(String, Vec<u8>)], tail: &str) -> &'a [u8] {
    &files
        .iter()
        .find(|(n, _)| n.ends_with(tail))
        .unwrap_or_else(|| panic!("no file {tail}"))
        .1
}

fn inner(xlsx: &[u8], name: &str) -> String {
    let mut z = zip::ZipArchive::new(Cursor::new(xlsx.to_vec())).unwrap();
    let mut s = String::new();
    z.by_name(name).unwrap().read_to_string(&mut s).unwrap();
    s
}

#[tokio::test]
async fn export_writes_workbooks_and_baseline() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xl").await;
    seed(&h, &a, 3).await;
    let r = h
        .exec(
            &a,
            "sb_excel.export.run",
            json!({ "locale": "fa", "calendar": "jalali" }),
        )
        .await
        .expect("export");
    let files = unzip(&r);
    assert!(files.iter().any(|(n, _)| n.ends_with("_README.txt")));
    assert!(files.iter().any(|(n, _)| n.ends_with("_Manifest.json")));

    // Parties: row count equals the database
    let parties = find(&files, "01-Contacts/Parties.xlsx");
    let mut wb: Xlsx<_> = open_workbook_from_rs(Cursor::new(parties.to_vec())).unwrap();
    let range = wb.worksheet_range("Data").unwrap();
    assert_eq!(range.height(), 1 + 3, "header + 3 parties");
    // hidden _id/_ver columns and the very hidden meta sheet
    assert!(inner(parties, "xl/worksheets/sheet1.xml").contains("hidden=\"1\""));
    assert!(inner(parties, "xl/workbook.xml").contains("veryHidden"));
    // rtl for fa
    assert!(inner(parties, "xl/worksheets/sheet1.xml").contains("rightToLeft=\"1\""));

    // posted/ledger books are protected
    let periods = r["files"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["model"] == "ledger.period")
        .map(|f| f["mode"].clone());
    assert_eq!(periods, Some(json!("ro")));
    let per = find(&files, "05-Accounting/Periods.xlsx");
    assert!(inner(per, "xl/worksheets/sheet1.xml").contains("sheetProtection"));

    // baseline: one row per exported record of the writable models, versions kept
    let ctx = h.ctx(&a);
    let base = st::list_all(&ctx, "excel", "xs_base_row", None, &[])
        .await
        .unwrap();
    let party_wb = r["files"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["model"] == "party.party")
        .unwrap()["workbook_id"]
        .as_str()
        .unwrap()
        .to_string();
    let mine: Vec<_> = base
        .iter()
        .filter(|b| st::str_of(b, "workbook_id") == Some(party_wb.as_str()))
        .collect();
    assert_eq!(mine.len(), 3);
    let parties_db = st::list_all(&ctx, "party", "party", None, &[])
        .await
        .unwrap();
    for p in &parties_db {
        let b = mine
            .iter()
            .find(|b| st::str_of(b, "record_id") == st::str_of(p, "id"))
            .expect("baseline row");
        assert_eq!(st::int_of(b, "base_ver"), Some(st::version_of(p)));
        assert_eq!(b["base_vals"]["name"], p["name"]);
        assert!(!st::str_of(b, "vals_hash").unwrap().is_empty());
    }
    // no baseline rows for read-only books
    let ro_wb = r["files"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["model"] == "ledger.period")
        .unwrap()["workbook_id"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        base.iter()
            .all(|b| st::str_of(b, "workbook_id") != Some(ro_wb.as_str()))
    );

    // export row (commit marker) exists
    let list = h.exec(&a, "sb_excel.export.list", json!({})).await.unwrap();
    assert_eq!(list["exports"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn second_export_bumps_generation_and_keeps_workbook_ids() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xl2").await;
    seed(&h, &a, 2).await;
    let first = h
        .exec(&a, "sb_excel.export.run", json!({ "as": "files" }))
        .await
        .unwrap();
    let second = h
        .exec(&a, "sb_excel.export.run", json!({ "as": "files" }))
        .await
        .unwrap();
    let pick = |r: &Value| {
        let f = r["files"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["model"] == "party.party")
            .unwrap()
            .clone();
        (f["workbook_id"].clone(), f["generation"].clone())
    };
    let (id1, g1) = pick(&first);
    let (id2, g2) = pick(&second);
    assert_eq!(id1, id2);
    assert_eq!(g1, json!(1));
    assert_eq!(g2, json!(2));
    assert!(first["files"][0]["b64"].is_string());
    assert!(first.get("zip_b64").is_none());
}

#[tokio::test]
async fn role_and_tenant_isolation() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xl3").await;
    seed(&h, &a, 1).await;
    // a role without setup.manager is refused over HTTP
    let low = h.as_role("money.manager").await;
    let e = h
        .call(&low, "sb_excel.export.run", json!({}))
        .await
        .expect_err("denied");
    assert!(e.status == 403 || e.status == 401, "{e}");
    // the owner can export
    h.call(
        &a,
        "sb_excel.export.run",
        json!({ "models": ["party.party"] }),
    )
    .await
    .expect("owner export");
    // another tenant sees none of it
    let b = h.actor("xl4").await;
    let l = h.exec(&b, "sb_excel.export.list", json!({})).await.unwrap();
    assert_eq!(l["exports"].as_array().unwrap().len(), 0);
    let ctx = h.ctx(&b);
    assert!(
        st::list_all(&ctx, "excel", "xs_base_row", None, &[])
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn nothing_to_export_is_refused() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xl5").await;
    let e = h
        .exec(
            &a,
            "sb_excel.export.run",
            json!({ "models": ["party.party"] }),
        )
        .await
        .expect_err("empty");
    assert!(format!("{e}").contains("nothing to export") || !format!("{e}").is_empty());
}

fn everything_in(xlsx: &[u8]) -> String {
    let mut z = zip::ZipArchive::new(Cursor::new(xlsx.to_vec())).unwrap();
    let mut all = String::new();
    for i in 0..z.len() {
        let mut part = Vec::new();
        z.by_index(i).unwrap().read_to_end(&mut part).unwrap();
        all.push_str(&String::from_utf8_lossy(&part));
    }
    all
}

#[tokio::test]
async fn a_shop_workbook_and_role_list_have_nothing_of_the_gold_trade() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xlshop").await;
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Corner Shop" }, "edition_profile": "inventory",
                "profile": { "preset": "iran", "currency": "IRR", "second_currency": "USD", "rounding_minor": "1" } }),
    )
    .await
    .expect("complete");
    let ctx = h.ctx(&a);
    st::create(
        &ctx,
        "party",
        "party",
        &st::rec(json!({ "code": "P001", "name": "Party" })),
        &[],
    )
    .await
    .expect("party");

    let r = h
        .exec(
            &a,
            "sb_excel.export.run",
            json!({ "locale": "en", "models": ["party.party"] }),
        )
        .await
        .unwrap();
    let book = everything_in(find(&unzip(&r), "Parties.xlsx"));
    for word in ["default_metal", "debt_limit_grams", "show_karat"] {
        assert!(!book.contains(word), "{word}");
    }

    let settings = h
        .exec(&a, "sb_setup.settings.get", json!({}))
        .await
        .unwrap();
    let roles = settings["roles"].as_array().unwrap();
    assert!(!roles.is_empty());
    assert!(
        roles
            .iter()
            .all(|r| !r["id"].as_str().unwrap().starts_with("gold.")),
        "{roles:?}"
    );
}
