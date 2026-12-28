//! Excel live sync P3 (manual ingest): classify, review, apply, baseline advance, undo, hostile files
//! (needs the test database; synthetic data only).
use base64::Engine as _;
use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use serde_json::{Value, json};
use std::io::{Cursor, Read, Write};

fn b64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}

fn unzip(r: &Value) -> Vec<(String, Vec<u8>)> {
    let raw = base64::engine::general_purpose::STANDARD
        .decode(r["zip_b64"].as_str().expect("zip"))
        .unwrap();
    entries(&raw)
}

fn entries(raw: &[u8]) -> Vec<(String, Vec<u8>)> {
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

fn pack(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    {
        let mut w = zip::ZipWriter::new(&mut out);
        let o = zip::write::SimpleFileOptions::default();
        for (n, b) in files {
            w.start_file(n.as_str(), o).unwrap();
            w.write_all(b).unwrap();
        }
        w.finish().unwrap();
    }
    out.into_inner()
}

/// Edit shared strings of a workbook in place (what a user typing in Excel amounts to).
fn edit(xlsx: &[u8], from: &str, to: &str) -> Vec<u8> {
    let mut files = entries(xlsx);
    let ss = files
        .iter_mut()
        .find(|(n, _)| n == "xl/sharedStrings.xml")
        .expect("shared strings");
    let s = String::from_utf8(ss.1.clone()).unwrap();
    assert!(s.contains(from), "cell text {from} present");
    ss.1 = s
        .replace(&format!(">{from}<"), &format!(">{to}<"))
        .into_bytes();
    pack(&files)
}

async fn party_names(h: &sarbast_testkit::Harness, a: &sarbast_testkit::Actor) -> Vec<String> {
    let ctx = h.ctx(a);
    let mut v: Vec<String> = st::list_all(&ctx, "party", "party", None, &[])
        .await
        .unwrap()
        .iter()
        .map(|p| st::str_of(p, "name").unwrap_or("").to_string())
        .collect();
    v.sort();
    v
}

#[tokio::test]
async fn ingest_review_apply_undo() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xi").await;
    let ctx = h.ctx(&a);
    let _ = basic_books(&ctx).await;
    for i in 1..=3 {
        st::create(
            &ctx,
            "party",
            "party",
            &st::rec(json!({ "code": format!("P{i:03}"), "name": format!("Party {i}") })),
            &[],
        )
        .await
        .unwrap();
    }
    let r = h
        .exec(&a, "sb_excel.export.run", json!({ "locale": "en" }))
        .await
        .expect("export");
    let files = unzip(&r);
    let parties = files
        .iter()
        .find(|(n, _)| n.ends_with("01-Contacts/Parties.xlsx"))
        .unwrap()
        .1
        .clone();

    // The user edits Party 1 and Party 2 in Excel; meanwhile the app edits Party 2 too.
    let edited = edit(
        &edit(&parties, "Party 1", "Party One"),
        "Party 2",
        "Excel Two",
    );
    let p2 = st::find_one(&ctx, "party", "party", json!({ "code": "P002" }))
        .await
        .unwrap()
        .unwrap();
    st::update(
        &ctx,
        "party",
        "party",
        st::id_of(&p2).unwrap(),
        st::version_of(&p2),
        &st::rec(json!({ "name": "App Two" })),
        &[],
    )
    .await
    .unwrap();

    let cs = h
        .exec(
            &a,
            "sb_excel.ingest.run",
            json!({ "bytes_b64": b64(&edited), "file_name": "Parties.xlsx" }),
        )
        .await
        .expect("ingest");
    assert_eq!(cs["changeset"]["state"], "staged");
    assert_eq!(
        cs["changeset"]["counts"]["update"], 1,
        "Party 1 is excel-only"
    );
    assert_eq!(
        cs["changeset"]["counts"]["conflict"], 1,
        "Party 2 changed on both sides"
    );
    let changes = cs["changes"].as_array().unwrap();
    assert_eq!(changes.len(), 2, "unchanged rows are not listed");
    let id = cs["changeset"]["id"].as_str().unwrap().to_string();
    // nothing changed in the books yet
    assert_eq!(
        party_names(&h, &a).await,
        vec!["App Two", "Party 1", "Party 3"]
    );
    // the review payload is stable
    let again = h
        .exec(&a, "sb_excel.changeset.get", json!({ "changeset_id": id }))
        .await
        .unwrap();
    assert_eq!(again["changes"], cs["changes"]);

    // apply the default selection: only the clean change; the conflict stays out
    let ap = h
        .exec(&a, "sb_excel.apply", json!({ "changeset_id": id }))
        .await
        .expect("apply");
    assert_eq!(ap["applied"], 1);
    assert_eq!(
        party_names(&h, &a).await,
        vec!["App Two", "Party 3", "Party One"]
    );
    // a second apply is refused
    assert!(
        h.exec(&a, "sb_excel.apply", json!({ "changeset_id": id }))
            .await
            .is_err()
    );

    // baseline advanced: ingesting the same file again no longer sees Party 1 as a change
    let cs2 = h
        .exec(
            &a,
            "sb_excel.ingest.run",
            json!({ "bytes_b64": b64(&edited) }),
        )
        .await
        .expect("ingest 2");
    assert_eq!(
        cs2["changeset"]["counts"]["update"], 0,
        "baseline moved past Party 1"
    );
    assert_eq!(cs2["changeset"]["counts"]["conflict"], 1);
    assert!(
        cs2["changeset"]["warnings"]
            .as_array()
            .unwrap()
            .iter()
            .any(|w| w == "already_applied_file")
    );
    // the earlier staged changeset (none) is untouched; the applied one is still readable
    let first = h
        .exec(&a, "sb_excel.changeset.get", json!({ "changeset_id": id }))
        .await
        .unwrap();
    assert_eq!(first["changeset"]["state"], "applied");

    // undo puts Party 1 back
    let un = h
        .exec(&a, "sb_excel.undo", json!({ "changeset_id": id }))
        .await
        .expect("undo");
    assert_eq!(un["undone"], 1);
    assert_eq!(
        party_names(&h, &a).await,
        vec!["App Two", "Party 1", "Party 3"]
    );
    assert!(
        h.exec(&a, "sb_excel.undo", json!({ "changeset_id": id }))
            .await
            .is_err(),
        "nothing left to undo"
    );

    // choosing the file's side of a conflict applies it
    let c = cs2["changes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["kind"] == "conflict")
        .unwrap();
    let cid = c["id"].as_str().unwrap();
    let ap2 = h
        .exec(
            &a,
            "sb_excel.apply",
            json!({ "changeset_id": cs2["changeset"]["id"], "rows": [{ "change_id": cid, "fields": { "name": "excel" } }] }),
        )
        .await
        .expect("apply conflict");
    assert_eq!(ap2["applied"], 1);
    assert!(party_names(&h, &a).await.contains(&"Excel Two".to_string()));
}

#[tokio::test]
async fn ingest_rejects_hostile_files() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xh").await;
    let ctx = h.ctx(&a);
    let _ = basic_books(&ctx).await;
    st::create(
        &ctx,
        "party",
        "party",
        &st::rec(json!({ "code": "P001", "name": "Party 1" })),
        &[],
    )
    .await
    .unwrap();
    // not a workbook
    assert!(
        h.exec(
            &a,
            "sb_excel.ingest.run",
            json!({ "bytes_b64": b64(b"hello") })
        )
        .await
        .is_err()
    );
    assert!(
        h.exec(&a, "sb_excel.ingest.run", json!({ "bytes_b64": "!!!" }))
            .await
            .is_err()
    );
    // macros are refused
    let r = h
        .exec(&a, "sb_excel.export.run", json!({ "locale": "en" }))
        .await
        .unwrap();
    let parties = unzip(&r)
        .into_iter()
        .find(|(n, _)| n.ends_with("Parties.xlsx"))
        .unwrap()
        .1;
    let mut f = entries(&parties);
    f.push(("xl/vbaProject.bin".into(), vec![0u8; 16]));
    assert!(
        h.exec(
            &a,
            "sb_excel.ingest.run",
            json!({ "bytes_b64": b64(&pack(&f)) })
        )
        .await
        .is_err()
    );
    // a workbook of another company is refused (tenant check): a second actor in another tenant
    let b = h.actor("xz").await;
    let res = h
        .exec(
            &b,
            "sb_excel.ingest.run",
            json!({ "bytes_b64": b64(&parties) }),
        )
        .await;
    assert!(res.is_err(), "file of another company");
}

/// Remove the sheet row whose cell holds the shared string `text` (what deleting a row in Excel
/// amounts to).
fn drop_row(xlsx: &[u8], text: &str) -> Vec<u8> {
    let mut files = entries(xlsx);
    let ss = String::from_utf8(
        files
            .iter()
            .find(|(n, _)| n == "xl/sharedStrings.xml")
            .expect("shared strings")
            .1
            .clone(),
    )
    .unwrap();
    let idx = ss
        .split("<si>")
        .skip(1)
        .position(|s| s.contains(&format!(">{text}<")))
        .expect("string present");
    let cell = format!("t=\"s\"><v>{idx}</v>");
    let mut dropped = 0;
    for (n, b) in files.iter_mut() {
        if !n.starts_with("xl/worksheets/sheet") {
            continue;
        }
        let s = String::from_utf8(b.clone()).unwrap();
        let mut out = String::new();
        let mut rest = s.as_str();
        while let Some(i) = rest.find("<row ") {
            out.push_str(&rest[..i]);
            let tail = &rest[i..];
            let end = tail.find("</row>").expect("row end") + "</row>".len();
            if tail[..end].contains(&cell) {
                dropped += 1;
            } else {
                out.push_str(&tail[..end]);
            }
            rest = &tail[end..];
        }
        out.push_str(rest);
        *b = out.into_bytes();
    }
    assert_eq!(dropped, 1, "one row dropped");
    pack(&files)
}

async fn make_parties(
    h: &sarbast_testkit::Harness,
    a: &sarbast_testkit::Actor,
) -> (Vec<u8>, Vec<uuid::Uuid>) {
    let ctx = h.ctx(a);
    let _ = basic_books(&ctx).await;
    let mut ids = Vec::new();
    for i in 1..=3 {
        let p = st::create(
            &ctx,
            "party",
            "party",
            &st::rec(json!({ "code": format!("P{i:03}"), "name": format!("Party {i}") })),
            &[],
        )
        .await
        .unwrap();
        ids.push(st::id_of(&p).unwrap());
    }
    let r = h
        .exec(a, "sb_excel.export.run", json!({ "locale": "en" }))
        .await
        .expect("export");
    let parties = unzip(&r)
        .into_iter()
        .find(|(n, _)| n.ends_with("01-Contacts/Parties.xlsx"))
        .unwrap()
        .1;
    (parties, ids)
}

async fn party_active(
    h: &sarbast_testkit::Harness,
    a: &sarbast_testkit::Actor,
    id: uuid::Uuid,
) -> bool {
    let ctx = h.ctx(a);
    let p = st::get(&ctx, "party", "party", id)
        .await
        .expect("party still exists");
    p.get("active").and_then(Value::as_bool).unwrap_or(true)
}

async fn ingest(h: &sarbast_testkit::Harness, a: &sarbast_testkit::Actor, b: &[u8]) -> Value {
    h.exec(
        a,
        "sb_excel.ingest.run",
        json!({ "bytes_b64": b64(b), "file_name": "Parties.xlsx" }),
    )
    .await
    .expect("ingest")
}

fn change_id(cs: &Value, kind: &str) -> String {
    cs["changes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["kind"] == kind)
        .unwrap_or_else(|| panic!("a {kind} row"))["id"]
        .as_str()
        .unwrap()
        .to_string()
}

#[tokio::test]
async fn party_row_removed_is_archived_then_restored_after_review() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xr").await;
    let (parties, ids) = make_parties(&h, &a).await;

    // the user deletes the Party 2 row
    let cut = drop_row(&parties, "Party 2");
    let cs = ingest(&h, &a, &cut).await;
    assert_eq!(cs["changeset"]["counts"]["remove"], 1);
    assert_eq!(cs["changes"].as_array().unwrap().len(), 1);
    let rm = &cs["changes"][0];
    assert_eq!(rm["kind"], "remove");
    assert_eq!(rm["record_id"], ids[1].to_string());
    assert_eq!(rm["selected"], false, "never ticked by default");
    assert!(party_active(&h, &a, ids[1]).await, "nothing changed yet");
    let cs_id = cs["changeset"]["id"].as_str().unwrap().to_string();

    // applied only on the reviewer's tick (one of three rows is a mass removal: confirm it)
    let ap = h
        .exec(
            &a,
            "sb_excel.apply",
            json!({ "changeset_id": cs_id, "rows": [{ "change_id": rm["id"] }], "confirm_removals": true }),
        )
        .await
        .expect("apply archive");
    assert_eq!(ap["applied"], 1);
    assert!(
        !party_active(&h, &a, ids[1]).await,
        "archived: hidden, record kept"
    );
    assert!(party_active(&h, &a, ids[0]).await);
    assert_eq!(party_names(&h, &a).await.len(), 3, "never a hard delete");

    // the same file again: the hidden party is not removed twice
    let again = ingest(&h, &a, &cut).await;
    assert_eq!(again["changeset"]["counts"]["remove"], 0);
    assert_eq!(again["changeset"]["counts"]["restore"], 0);

    // the row comes back (the original file): a proposed restore, unticked
    let back = ingest(&h, &a, &parties).await;
    assert_eq!(back["changeset"]["counts"]["restore"], 1);
    let rs = back["changes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["kind"] == "restore")
        .unwrap();
    assert_eq!(rs["record_id"], ids[1].to_string());
    assert_eq!(rs["selected"], false);
    let back_id = back["changeset"]["id"].as_str().unwrap().to_string();
    let none = h
        .exec(&a, "sb_excel.apply", json!({ "changeset_id": back_id }))
        .await
        .expect("apply default selection");
    assert_eq!(none["applied"], 0, "an unticked restore is not applied");
    assert!(!party_active(&h, &a, ids[1]).await);
    // changeset was spent by the empty apply; ingest again to confirm the restore
    let back2 = ingest(&h, &a, &parties).await;
    let rid = change_id(&back2, "restore");
    let back2_id = back2["changeset"]["id"].as_str().unwrap().to_string();
    let ap2 = h
        .exec(
            &a,
            "sb_excel.apply",
            json!({ "changeset_id": back2_id, "rows": [{ "change_id": rid }] }),
        )
        .await
        .expect("apply restore");
    assert_eq!(ap2["applied"], 1);
    assert!(party_active(&h, &a, ids[1]).await, "restored");

    // undo of the restore hides it again; undo of the archive is a restore (never a delete)
    h.exec(&a, "sb_excel.undo", json!({ "changeset_id": back2_id }))
        .await
        .expect("undo restore");
    assert!(!party_active(&h, &a, ids[1]).await);
    assert_eq!(party_names(&h, &a).await.len(), 3);
}

#[tokio::test]
async fn party_archive_undo_restores_instead_of_deleting() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xu").await;
    let (parties, ids) = make_parties(&h, &a).await;
    let cs = ingest(&h, &a, &drop_row(&parties, "Party 2")).await;
    let rid = change_id(&cs, "remove");
    let cs_id = cs["changeset"]["id"].as_str().unwrap().to_string();
    h.exec(
        &a,
        "sb_excel.apply",
        json!({ "changeset_id": cs_id, "rows": [{ "change_id": rid }], "confirm_removals": true }),
    )
    .await
    .expect("apply");
    assert!(!party_active(&h, &a, ids[1]).await);
    h.exec(&a, "sb_excel.undo", json!({ "changeset_id": cs_id }))
        .await
        .expect("undo archive");
    assert!(party_active(&h, &a, ids[1]).await);
}

#[tokio::test]
async fn party_archive_is_refused_with_an_open_balance() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xb").await;
    let (parties, ids) = make_parties(&h, &a).await;
    let ctx = h.ctx(&a);
    sarbast_posting::post(
        &ctx,
        sarbast_posting::EntryDraft {
            date: "2026-02-01".into(),
            memo: "test".into(),
            source_kind: "test".into(),
            source_id: "xb1".into(),
            purpose: "main".into(),
            lines: vec![
                sarbast_posting::LineDraft::dr(sarbast_posting::AccountRef::key("ar"), "IQD", 1500)
                    .party(ids[1]),
                sarbast_posting::LineDraft::cr(
                    sarbast_posting::AccountRef::key("sales"),
                    "IQD",
                    1500,
                ),
            ],
            ..sarbast_posting::EntryDraft::default()
        },
    )
    .await
    .expect("post");

    let cs = ingest(&h, &a, &drop_row(&parties, "Party 2")).await;
    assert_eq!(cs["changeset"]["counts"]["remove"], 0);
    assert_eq!(cs["changeset"]["counts"]["invalid"], 1);
    let row = &cs["changes"][0];
    assert_eq!(row["kind"], "invalid");
    assert_eq!(row["selected"], false);
    assert!(
        row["messages"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m.as_str().unwrap_or("").contains("party.has_balance")),
        "the review row says why: {}",
        row["messages"]
    );
    let ap = h
        .exec(
            &a,
            "sb_excel.apply",
            json!({ "changeset_id": cs["changeset"]["id"], "rows": [{ "change_id": row["id"] }], "confirm_removals": true }),
        )
        .await
        .expect("apply");
    assert_eq!(ap["applied"], 0);
    assert!(party_active(&h, &a, ids[1]).await, "debt stays in view");
}

#[tokio::test]
async fn party_insert_from_a_new_row_and_undo_hides_it() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xn").await;
    let (parties, ids) = make_parties(&h, &a).await;

    // a new row: the id cell cleared, a fresh code and name (what a copied row looks like)
    let blank = edit(&parties, &ids[2].to_string(), "");
    let blank = edit(&blank, "P003", "P099");
    let blank = edit(&blank, "Party 3", "Party Nine");
    let cs = ingest(&h, &a, &blank).await;
    assert_eq!(cs["changeset"]["counts"]["insert"], 1);
    let ins = change_id(&cs, "insert");
    let cs_id = cs["changeset"]["id"].as_str().unwrap().to_string();
    let ap = h
        .exec(
            &a,
            "sb_excel.apply",
            json!({ "changeset_id": cs_id, "rows": [{ "change_id": ins }] }),
        )
        .await
        .expect("apply insert");
    assert_eq!(ap["applied"], 1);
    assert!(
        party_names(&h, &a)
            .await
            .contains(&"Party Nine".to_string())
    );

    let un = h
        .exec(&a, "sb_excel.undo", json!({ "changeset_id": cs_id }))
        .await
        .expect("undo insert");
    assert_eq!(un["undone"], 1);
    // hidden, not deleted
    let ctx = h.ctx(&a);
    let nine = st::find_one(&ctx, "party", "party", json!({ "code": "P099" }))
        .await
        .unwrap()
        .expect("record kept");
    assert_eq!(nine.get("active").and_then(Value::as_bool), Some(false));
}

/// An undo that cannot revert every row says so: `partial` is true and the skipped row is
/// listed with its reason (the record moved on after the apply).
#[tokio::test]
async fn undo_reports_the_rows_it_could_not_revert() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xu").await;
    let ctx = h.ctx(&a);
    let _ = basic_books(&ctx).await;
    let made = h
        .exec(
            &a,
            "sb_stock.item.create",
            json!({ "name": "Nut", "code": "N-1", "cost_minor": "10" }),
        )
        .await
        .expect("create item");
    let item_id = made["id"].as_str().unwrap().to_string();
    let items = export_file(&h, &a, "02-Catalog/Stock-Items.xlsx").await;
    let cs = ingest(&h, &a, &edit(&items, "Nut", "Nut Two")).await;
    let ups = update_ids(&cs);
    assert_eq!(ups.len(), 1, "one changed row: {cs}");
    apply_all(&h, &a, &cs, &[ups[0].0.clone()]).await;
    // somebody edits the same item again, so the workbook change can no longer be undone safely
    h.exec(
        &a,
        "sb_stock.item.update",
        json!({ "id": item_id, "code": "N-1", "name": "Nut Three" }),
    )
    .await
    .expect("later edit");
    let un = h
        .exec(
            &a,
            "sb_excel.undo",
            json!({ "changeset_id": cs["changeset"]["id"] }),
        )
        .await
        .expect("undo");
    assert_eq!(un["undone"], 0, "{un}");
    assert_eq!(un["partial"], true, "{un}");
    assert_eq!(un["skipped"][0]["reason"], "changed_since_apply", "{un}");
    let now = st::get(&ctx, "stock", "item", item_id.parse().unwrap())
        .await
        .unwrap();
    assert_eq!(st::str_of(&now, "name"), Some("Nut Three"));
}

async fn export_file(
    h: &sarbast_testkit::Harness,
    a: &sarbast_testkit::Actor,
    suffix: &str,
) -> Vec<u8> {
    let r = h
        .exec(a, "sb_excel.export.run", json!({ "locale": "en" }))
        .await
        .expect("export");
    unzip(&r)
        .into_iter()
        .find(|(n, _)| n.ends_with(suffix))
        .unwrap_or_else(|| panic!("{suffix} in the export"))
        .1
}

fn update_ids(cs: &Value) -> Vec<(String, String)> {
    cs["changes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["kind"] == "update")
        .map(|c| {
            (
                c["id"].as_str().unwrap().to_string(),
                c["record_id"].as_str().unwrap_or("").to_string(),
            )
        })
        .collect()
}

async fn apply_all(
    h: &sarbast_testkit::Harness,
    a: &sarbast_testkit::Actor,
    cs: &Value,
    ids: &[String],
) -> Value {
    let rows: Vec<Value> = ids.iter().map(|i| json!({ "change_id": i })).collect();
    h.exec(
        a,
        "sb_excel.apply",
        json!({ "changeset_id": cs["changeset"]["id"], "rows": rows }),
    )
    .await
    .expect("apply")
}

/// A protected column edited in the workbook never reaches the store around the chart command:
/// a system account keeps its type, and the refused row is reported, not silently dropped.
#[tokio::test]
async fn account_type_change_from_excel_is_refused_by_the_chart_command() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xc").await;
    let ctx = h.ctx(&a);
    let _ = basic_books(&ctx).await;
    let accounts = export_file(&h, &a, "05-Accounting/Accounts.xlsx").await;

    let all = st::list_all(&ctx, "ledger", "account", None, &[])
        .await
        .unwrap();
    let sys = all
        .iter()
        .find(|r| st::str_of(r, "system_key").is_some() && st::str_of(r, "type") == Some("asset"))
        .expect("a system asset account");
    let sys_id = st::id_of(sys).unwrap().to_string();

    // every asset row now says "income"
    let cs = ingest(&h, &a, &edit(&accounts, "asset", "income")).await;
    let mine: Vec<&Value> = cs["changes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["record_id"] == sys_id.as_str())
        .collect();
    assert_eq!(mine.len(), 1, "the system account row is listed: {cs}");
    assert_eq!(mine[0]["kind"], "invalid", "refused at review: {}", mine[0]);
    assert!(
        mine[0]["messages"].to_string().contains("account.system"),
        "the chart command says why: {}",
        mine[0]
    );
    // applying every staged update must still leave each system account with its type
    let ids: Vec<String> = update_ids(&cs).into_iter().map(|(c, _)| c).collect();
    apply_all(&h, &a, &cs, &ids).await;
    let after = st::list_all(&ctx, "ledger", "account", None, &[])
        .await
        .unwrap();
    let kept = after
        .iter()
        .find(|r| st::id_of(r).is_ok_and(|i| i.to_string() == sys_id))
        .expect("the system account is still there");
    assert_eq!(
        st::str_of(kept, "type"),
        Some("asset"),
        "system account kept: {kept:?}"
    );
}

/// Stock items from the workbook go through `sb_stock.item.update`: a column outside the
/// editable set is refused per row, a plain rename applies and the cost stays untouched.
#[tokio::test]
async fn stock_item_edits_from_excel_use_the_item_command() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xs").await;
    let ctx = h.ctx(&a);
    let _ = basic_books(&ctx).await;
    let made = h
        .exec(
            &a,
            "sb_stock.item.create",
            json!({ "name": "Pin", "code": "P-1", "cost_minor": "40" }),
        )
        .await
        .expect("create item");
    let item_id: uuid::Uuid = made["id"].as_str().unwrap().parse().unwrap();
    let before = st::get(&ctx, "stock", "item", item_id).await.unwrap();
    let items = export_file(&h, &a, "02-Catalog/Stock-Items.xlsx").await;

    // a protected column (kind) is refused for the row
    let cs = ingest(&h, &a, &edit(&items, "goods", "service")).await;
    assert!(update_ids(&cs).is_empty(), "nothing to apply: {cs}");
    let bad = cs["changes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["record_id"] == item_id.to_string().as_str())
        .unwrap_or_else(|| panic!("the item row is listed: {cs}"));
    assert_eq!(bad["kind"], "invalid", "{bad}");
    assert!(
        bad["messages"].to_string().contains("column_not_editable"),
        "{bad}"
    );
    let same = st::get(&ctx, "stock", "item", item_id).await.unwrap();
    assert_eq!(st::str_of(&same, "kind"), st::str_of(&before, "kind"));

    // a rename is applied through the item command; the cost is not touched
    let cs = ingest(&h, &a, &edit(&items, "Pin", "Pin Two")).await;
    let ups = update_ids(&cs);
    assert_eq!(ups.len(), 1, "one changed row: {cs}");
    let ap = apply_all(&h, &a, &cs, &[ups[0].0.clone()]).await;
    assert_eq!(ap["applied"], 1, "{ap}");
    let now = st::get(&ctx, "stock", "item", item_id).await.unwrap();
    assert_eq!(st::str_of(&now, "name"), Some("Pin Two"));
    assert_eq!(
        st::str_of(&now, "cost_minor"),
        st::str_of(&before, "cost_minor")
    );
}

/// One connection saves a record with an empty JSON field and then one with a value: the second
/// was refused while a null was always sent as text (Sotun a271197).
#[tokio::test]
async fn a_json_value_is_saved_after_an_empty_one_on_the_same_connection() {
    let Some(h) = harness!() else { return };
    let a = h.actor("xsnulljson").await;
    let ctx = h.ctx(&a);
    let made = sotun_engine::unit(&ctx, async {
        for after in [Value::Null, json!({ "name": "x" }), Value::Null] {
            st::create(
                &ctx,
                "excel",
                "xs_op",
                &st::rec(json!({
                    "run_id": "r", "changeset_id": "c", "kind": "apply", "op": "insert",
                    "model": "party.party", "record_id": "p", "after": after,
                })),
                &[],
            )
            .await?;
        }
        sotun_types::Result::Ok(())
    })
    .await;
    assert!(made.is_ok(), "{made:?}");
}
