//! Attachments (Fast-Input C) over HTTP against the real kernel (needs the test database):
//! hash dedupe, immutable blobs, hide and supersede audit trail, magic-byte and size limits,
//! the id-document permission, and the backup round trip with hash verification.

use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use sarbast_testkit::harness;
use serde_json::{Value, json};

fn png(tag: u8) -> Vec<u8> {
    let mut v = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    v.extend_from_slice(&[0, 0, 0, 13, b'I', b'H', b'D', b'R', tag, tag, tag, tag]);
    v
}

fn add_in(owner: &str, bytes: &[u8], role: &str) -> Value {
    json!({
        "owner_kind": "invoice", "owner_id": owner, "role": role,
        "name": "slip.png", "content_type": "image/png", "data_base64": B64.encode(bytes),
    })
}

async fn company(h: &sarbast_testkit::Harness, a: &sarbast_testkit::Actor) {
    h.call(
        a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Attach Co" },
                "profile": { "preset": "krg", "currency": "IQD", "second_currency": "USD", "rounding_minor": "250" } }),
    )
    .await
    .expect("complete");
}

#[tokio::test]
async fn same_file_is_stored_once_and_linked_many_times() {
    let Some(h) = harness!() else { return };
    let a = h.actor("attdedupe").await;
    company(&h, &a).await;
    let bytes = png(1);
    let first = h
        .call(
            &a,
            "sb_setup.attachment.add",
            add_in("inv-1", &bytes, "slip"),
        )
        .await
        .expect("add");
    assert_eq!(first["duplicate"], json!(false));
    let again = h
        .call(
            &a,
            "sb_setup.attachment.add",
            add_in("inv-1", &bytes, "slip"),
        )
        .await
        .expect("add twice");
    assert_eq!(again["duplicate"], json!(true), "same owner, same file");
    let other = h
        .call(
            &a,
            "sb_setup.attachment.add",
            add_in("inv-2", &bytes, "receipt"),
        )
        .await
        .expect("add elsewhere");
    assert_eq!(other["also_on"].as_array().map(Vec::len), Some(1));
    let blobs = h
        .list(&a, "setup", "attachment_blob", None)
        .await
        .expect("blobs");
    assert_eq!(blobs.len(), 1, "one blob for the two links");
    let sha = first["link"]["sha256"].as_str().expect("sha");
    let seen = h
        .call(
            &a,
            "sb_setup.attachment.check",
            json!({ "sha256s": [sha, "00"] }),
        )
        .await
        .expect("check");
    assert_eq!(seen["existing"].as_array().map(Vec::len), Some(1));
    let got = h
        .call(
            &a,
            "sb_setup.attachment.get",
            json!({ "link_id": first["link"]["id"] }),
        )
        .await
        .expect("get");
    assert!(
        got["data_url"]
            .as_str()
            .is_some_and(|u| u.starts_with("data:image/png;base64,"))
    );
    let counts = h
        .call(
            &a,
            "sb_setup.attachment.counts",
            json!({ "owner_kind": "invoice", "owner_ids": ["inv-1", "inv-2", "inv-3"] }),
        )
        .await
        .expect("counts");
    assert_eq!(counts["counts"]["inv-1"], json!(1));
    assert_eq!(counts["counts"]["inv-3"], Value::Null);
}

#[tokio::test]
async fn blobs_and_links_are_never_edited_or_deleted_directly() {
    let Some(h) = harness!() else { return };
    let a = h.actor("attimmutable").await;
    company(&h, &a).await;
    let added = h
        .call(
            &a,
            "sb_setup.attachment.add",
            add_in("inv-1", &png(2), "slip"),
        )
        .await
        .expect("add");
    let id = added["link"]["id"].as_str().expect("id").to_string();
    assert!(
        h.create(
            &a,
            "setup",
            "attachment_link",
            json!({ "owner_kind": "invoice", "owner_id": "x", "blob_sha256": "ab" })
        )
        .await
        .is_err(),
        "links are only created by add"
    );
    assert!(
        h.patch(
            &a,
            "setup",
            "attachment_link",
            &id,
            1,
            json!({ "hidden": true })
        )
        .await
        .is_err(),
        "no direct edit"
    );
    assert!(
        h.delete(&a, "setup", "attachment_link", &id, 1)
            .await
            .is_err(),
        "no delete"
    );
    let blobs = h
        .list(&a, "setup", "attachment_blob", None)
        .await
        .expect("blobs");
    let bid = blobs[0]["id"].as_str().expect("blob id").to_string();
    assert!(
        h.delete(&a, "setup", "attachment_blob", &bid, 1)
            .await
            .is_err(),
        "a blob is never deleted"
    );
}

#[tokio::test]
async fn hide_and_supersede_keep_the_trail() {
    let Some(h) = harness!() else { return };
    let a = h.actor("atthide").await;
    company(&h, &a).await;
    let one = h
        .call(
            &a,
            "sb_setup.attachment.add",
            add_in("inv-1", &png(3), "slip"),
        )
        .await
        .expect("add");
    let id = one["link"]["id"].clone();
    let e = h
        .call(&a, "sb_setup.attachment.hide", json!({ "link_id": id }))
        .await
        .expect_err("a reason is needed");
    assert_eq!(e.status.as_u16(), 422, "{e}");
    let new = h
        .call(
            &a,
            "sb_setup.attachment.supersede",
            json!({ "link_id": id, "name": "better.png", "content_type": "image/png",
                    "data_base64": B64.encode(png(4)), "reason": "blurry" }),
        )
        .await
        .expect("supersede");
    let visible = h
        .call(
            &a,
            "sb_setup.attachment.list",
            json!({ "owner_kind": "invoice", "owner_id": "inv-1" }),
        )
        .await
        .expect("list");
    assert_eq!(visible["links"].as_array().map(Vec::len), Some(1));
    assert_eq!(visible["links"][0]["id"], new["link"]["id"]);
    let all = h
        .call(
            &a,
            "sb_setup.attachment.list",
            json!({ "owner_kind": "invoice", "owner_id": "inv-1", "include_hidden": true }),
        )
        .await
        .expect("list all");
    let links = all["links"].as_array().expect("links");
    assert_eq!(links.len(), 2, "the old one stays, hidden");
    let old = links.iter().find(|l| l["id"] == id).expect("old link");
    assert_eq!(old["hidden"], json!(true));
    assert_eq!(old["hidden_reason"], json!("blurry"));
    assert_eq!(old["superseded_by"], new["link"]["id"]);
    // hiding twice is harmless
    h.call(
        &a,
        "sb_setup.attachment.hide",
        json!({ "link_id": id, "reason": "again" }),
    )
    .await
    .expect("idempotent");
}

#[tokio::test]
async fn wrong_type_disguised_file_and_limits_are_refused() {
    let Some(h) = harness!() else { return };
    let a = h.actor("attlimits").await;
    company(&h, &a).await;
    let e = h
        .call(
            &a,
            "sb_setup.attachment.add",
            json!({ "owner_kind": "invoice", "owner_id": "i", "name": "a.exe",
                    "content_type": "application/x-msdownload", "data_base64": B64.encode(b"MZ") }),
        )
        .await
        .expect_err("type");
    assert_eq!(e.status.as_u16(), 415, "{e}");
    h.call(
        &a,
        "sb_setup.attachment.add",
        add_in("i", b"this is plain text, not a png", "slip"),
    )
    .await
    .expect_err("magic bytes decide, not the declared type");
    let big = vec![0u8; 11 * 1024 * 1024];
    let e = h
        .call(&a, "sb_setup.attachment.add", add_in("i", &big, "slip"))
        .await
        .expect_err("too large");
    assert_eq!(e.status.as_u16(), 413, "{e}");
    for n in 0..10u8 {
        h.call(
            &a,
            "sb_setup.attachment.add",
            add_in("full", &png(10 + n), "other"),
        )
        .await
        .expect("within the limit");
    }
    let e = h
        .call(
            &a,
            "sb_setup.attachment.add",
            add_in("full", &png(99), "other"),
        )
        .await
        .expect_err("too many");
    assert_eq!(e.status.as_u16(), 422, "{e}");
}

#[tokio::test]
async fn permissions_follow_the_matrix_and_id_documents_are_locked() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("attperm").await;
    company(&h, &owner).await;
    // the clerk may also read invoices, so the documents of an invoice are open to them
    let clerk = h
        .member(&owner, "clerk", &["ledger.clerk", "trade.viewer"])
        .await;
    let idl = h
        .call(
            &owner,
            "sb_setup.attachment.add",
            add_in("p-1", &png(20), "id"),
        )
        .await
        .expect("manager adds an id")["link"]["id"]
        .clone();
    let made = h
        .call(
            &clerk,
            "sb_setup.attachment.add",
            add_in("p-1", &png(21), "slip"),
        )
        .await
        .expect("a clerk can attach");
    h.call(
        &clerk,
        "sb_setup.attachment.hide",
        json!({ "link_id": made["link"]["id"], "reason": "x" }),
    )
    .await
    .expect_err("a clerk cannot hide");
    let list = h
        .call(
            &clerk,
            "sb_setup.attachment.list",
            json!({ "owner_kind": "p", "owner_id": "p-1" }),
        )
        .await;
    drop(list);
    let list = h
        .call(
            &clerk,
            "sb_setup.attachment.list",
            json!({ "owner_kind": "invoice", "owner_id": "p-1" }),
        )
        .await
        .expect("list");

    let locked = list["links"]
        .as_array()
        .expect("links")
        .iter()
        .find(|l| l["role"] == "id")
        .unwrap_or_else(|| panic!("no id link in {list}"));
    assert_eq!(locked["locked"], json!(true));
    assert_eq!(locked["thumb"], Value::Null);
    let e = h
        .call(&clerk, "sb_setup.attachment.get", json!({ "link_id": idl }))
        .await
        .expect_err("id restricted");
    assert_eq!(e.status.as_u16(), 403, "{e}");
    h.call(&owner, "sb_setup.attachment.get", json!({ "link_id": idl }))
        .await
        .expect("the manager can open it");
}

#[tokio::test]
async fn backup_round_trip_keeps_attachments_and_a_tampered_file_is_refused() {
    let Some(h) = harness!() else { return };
    let a = h.actor("attbackup").await;
    let b = h.actor("attbackupother").await;
    company(&h, &a).await;
    company(&h, &b).await;
    let bytes = png(30);
    let added = h
        .call(
            &a,
            "sb_setup.attachment.add",
            add_in("inv-9", &bytes, "slip"),
        )
        .await
        .expect("add");
    let sha = added["link"]["sha256"].as_str().expect("sha").to_string();
    let file = h
        .call(&a, "sb_setup.backup.run", json!({}))
        .await
        .expect("backup");
    let content = file["content"].as_str().expect("content").to_string();
    assert!(content.contains("_attachment_manifest"));
    assert!(content.contains(&sha));

    // flip the stored bytes: the file must be refused and nothing replaced
    let good = B64.encode(&bytes);
    let evil = B64.encode(png(31));
    assert!(content.contains(&good));
    let tampered = content.replace(
        &format!("\"data_base64\":\"{good}\""),
        &format!("\"data_base64\":\"{evil}\""),
    );
    let e = h
        .call(
            &b,
            "sb_setup.backup.restore",
            json!({ "content": tampered, "confirm": "RESTORE" }),
        )
        .await
        .expect_err("hash mismatch");
    assert_eq!(e.status.as_u16(), 400, "{e}");

    h.call(
        &b,
        "sb_setup.backup.restore",
        json!({ "content": content, "confirm": "RESTORE" }),
    )
    .await
    .expect("restore");
    let links = h
        .call(
            &b,
            "sb_setup.attachment.list",
            json!({ "owner_kind": "invoice", "owner_id": "inv-9" }),
        )
        .await
        .expect("list after restore");
    assert_eq!(links["links"].as_array().map(Vec::len), Some(1));
    let got = h
        .call(
            &b,
            "sb_setup.attachment.get",
            json!({ "link_id": links["links"][0]["id"] }),
        )
        .await
        .expect("the file is back and re-hashes clean");
    assert_eq!(got["sha256"], json!(sha));
}

#[tokio::test]
async fn an_id_document_is_not_revealed_to_users_who_cannot_open_it() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("attleak").await;
    company(&h, &owner).await;
    let clerk = h.member(&owner, "clerk", &["ledger.clerk"]).await;
    let bytes = png(40);
    h.call(
        &owner,
        "sb_setup.attachment.add",
        add_in("p-1", &bytes, "id"),
    )
    .await
    .expect("manager adds an id");
    // the same file on another record: the clerk is told nothing about the id document
    let r = h
        .call(
            &clerk,
            "sb_setup.attachment.add",
            add_in("p-2", &bytes, "slip"),
        )
        .await
        .expect("clerk attaches the same file");
    assert_eq!(r["also_on"], json!([]), "{r}");
    // the manager still sees the hint
    let r = h
        .call(
            &owner,
            "sb_setup.attachment.add",
            add_in("p-3", &bytes, "slip"),
        )
        .await
        .expect("manager attaches the same file");
    assert!(
        r["also_on"].as_array().is_some_and(|a| !a.is_empty()),
        "{r}"
    );
    // the clerk uploading the id file onto the record that holds it gets a locked link
    let dup = h
        .call(
            &clerk,
            "sb_setup.attachment.add",
            add_in("p-1", &bytes, "slip"),
        )
        .await
        .expect("duplicate");
    assert_eq!(dup["duplicate"], json!(true));
    assert_eq!(dup["link"]["locked"], json!(true), "{dup}");
}

fn line(account: uuid::Uuid, debit: i64, credit: i64) -> Value {
    json!({
        "account_id": account.to_string(),
        "debit_minor": debit.to_string(),
        "credit_minor": credit.to_string(),
    })
}

fn journal_in(entry: &str, bytes: &[u8], claim_closed: bool) -> Value {
    let mut v = add_in(entry, bytes, "slip");
    v["owner_kind"] = json!("journal");
    v["closed_period"] = json!(claim_closed);
    v
}

#[tokio::test]
async fn closed_period_is_computed_on_the_server_and_only_a_manager_may_hide() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("attclosed").await;
    let books = sarbast_testkit::fixtures::basic_books(&h.ctx(&owner)).await;
    let lines = json!([
        line(books.account("cash"), 50, 0),
        line(books.account("sales"), 0, 50)
    ]);
    let nov = h
        .call(
            &owner,
            "sb_ledger.journal.post",
            json!({ "date": "2026-11-05", "lines": lines }),
        )
        .await
        .expect("post nov");
    let dec = h
        .call(
            &owner,
            "sb_ledger.journal.post",
            json!({ "date": "2026-12-05", "lines": lines }),
        )
        .await
        .expect("post dec");
    let (nov_id, dec_id) = (
        nov["id"].as_str().unwrap().to_string(),
        dec["id"].as_str().unwrap().to_string(),
    );
    h.call(
        &owner,
        "sb_ledger.close.period",
        json!({ "month": "2026-11-01", "status": "closed" }),
    )
    .await
    .expect("close nov");
    let acct = h.member(&owner, "acct", &["ledger.accountant"]).await;

    // the client's flag is ignored in both directions
    let closed = h
        .call(
            &acct,
            "sb_setup.attachment.add",
            journal_in(&nov_id, &png(40), false),
        )
        .await
        .expect("attach to a closed entry");
    assert_eq!(
        closed["link"]["closed_period"],
        json!(true),
        "server says closed"
    );
    let open = h
        .call(
            &acct,
            "sb_setup.attachment.add",
            journal_in(&dec_id, &png(41), true),
        )
        .await
        .expect("attach to an open entry");
    assert_eq!(
        open["link"]["closed_period"],
        json!(false),
        "server says open"
    );
    let listed = h
        .call(
            &acct,
            "sb_setup.attachment.list",
            json!({ "owner_kind": "journal", "owner_id": nov_id }),
        )
        .await
        .expect("list");
    assert_eq!(listed["closed_period"], json!(true));
    assert_eq!(listed["can_hide_closed"], json!(false));

    // an accountant may hide on an open record but not on a closed one; the manager may
    let e = h
        .call(
            &acct,
            "sb_setup.attachment.hide",
            json!({ "link_id": closed["link"]["id"], "reason": "wrong file" }),
        )
        .await
        .expect_err("closed period");
    assert_eq!(e.status.as_u16(), 403, "{e}");
    let e = h
        .call(
            &acct,
            "sb_setup.attachment.supersede",
            json!({ "link_id": closed["link"]["id"], "name": "n.png", "content_type": "image/png",
                    "data_base64": B64.encode(png(42)) }),
        )
        .await
        .expect_err("supersede on a closed period");
    assert_eq!(e.status.as_u16(), 403, "{e}");
    h.call(
        &acct,
        "sb_setup.attachment.hide",
        json!({ "link_id": open["link"]["id"], "reason": "wrong file" }),
    )
    .await
    .expect("open period: accountant may hide");
    let ok = h
        .call(
            &owner,
            "sb_setup.attachment.hide",
            json!({ "link_id": closed["link"]["id"], "reason": "scanned twice" }),
        )
        .await
        .expect("manager hides on a closed period");
    assert_eq!(ok["link"]["hidden"], json!(true));
}

fn jpeg_with_gps() -> Vec<u8> {
    let mut v = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x06, b'J', b'F', b'I', b'F'];
    v.extend_from_slice(&[0xFF, 0xE1, 0x00, 0x0C]);
    v.extend_from_slice(b"Exif\0\0GPS!!");
    v.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x02, 0x11, 0x22, 0xFF, 0xD9]);
    v
}

#[tokio::test]
async fn exif_is_stripped_on_the_server_before_the_hash_and_the_store() {
    let Some(h) = harness!() else { return };
    let a = h.actor("attexif").await;
    company(&h, &a).await;
    let dirty = jpeg_with_gps();
    let mut input = add_in("exif-1", &dirty, "slip");
    input["content_type"] = json!("image/jpeg");
    input["name"] = json!("photo.jpg");
    let made = h
        .call(&a, "sb_setup.attachment.add", input.clone())
        .await
        .expect("add");
    let clean = sarbast_setup::exif::strip("image/jpeg", &dirty);
    assert!(clean.len() < dirty.len());
    assert_eq!(
        made["link"]["sha256"],
        json!(sarbast_setup::attachment::sha256_hex(&clean))
    );
    assert_eq!(made["link"]["size"], json!(clean.len()));
    let got = h
        .call(
            &a,
            "sb_setup.attachment.get",
            json!({ "link_id": made["link"]["id"] }),
        )
        .await
        .expect("get");
    let url = got["data_url"].as_str().unwrap();
    let bytes = B64.decode(url.split_once(',').unwrap().1).unwrap();
    assert!(
        !bytes.windows(3).any(|w| w == b"GPS"),
        "no location left in the stored file"
    );
    // the same photo uploaded with and without metadata is one blob
    let again = h
        .call(&a, "sb_setup.attachment.add", {
            let mut i = input.clone();
            i["data_base64"] = json!(B64.encode(&clean));
            i
        })
        .await
        .expect("again");
    assert_eq!(again["duplicate"], json!(true));
}

#[tokio::test]
async fn limits_come_from_settings() {
    let Some(h) = harness!() else { return };
    let a = h.actor("attsettings").await;
    company(&h, &a).await;
    let before = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(before["attachments"]["max_mb"], json!(10));
    assert_eq!(before["attachments"]["max_files"], json!(10));
    for bad in [
        json!({ "max_mb": 0 }),
        json!({ "max_mb": 26 }),
        json!({ "max_files": 51 }),
    ] {
        h.call(
            &a,
            "sb_setup.settings.save",
            json!({ "section": "attachments", "value": bad }),
        )
        .await
        .expect_err("out of range");
    }
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "attachments", "value": { "max_mb": 1, "max_files": 2 } }),
    )
    .await
    .expect("save");
    let l = h
        .call(
            &a,
            "sb_setup.attachment.list",
            json!({ "owner_kind": "invoice", "owner_id": "lim" }),
        )
        .await
        .expect("list");
    assert_eq!(
        (l["max_mb"].clone(), l["max_per_owner"].clone()),
        (json!(1), json!(2))
    );
    for n in 0..2u8 {
        h.call(
            &a,
            "sb_setup.attachment.add",
            add_in("lim", &png(60 + n), "other"),
        )
        .await
        .expect("within");
    }
    let e = h
        .call(
            &a,
            "sb_setup.attachment.add",
            add_in("lim", &png(70), "other"),
        )
        .await
        .expect_err("third file");
    assert_eq!(e.status.as_u16(), 422, "{e}");
    let big = vec![0u8; 2 * 1024 * 1024];
    let e = h
        .call(&a, "sb_setup.attachment.add", add_in("lim-2", &big, "slip"))
        .await
        .expect_err("over 1 MB");
    assert_eq!(e.status.as_u16(), 413, "{e}");
}

#[tokio::test]
async fn documents_are_as_private_as_the_record_they_belong_to() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("attowner").await;
    company(&h, &owner).await;
    let link = h
        .call(
            &owner,
            "sb_setup.attachment.add",
            add_in("inv-77", &png(31), "slip"),
        )
        .await
        .expect("manager adds")["link"]["id"]
        .clone();
    // a role with no read access to invoices gets nothing about their documents
    let clerk = h.member(&owner, "noinv", &["ledger.clerk"]).await;
    let counts = json!({ "owner_kind": "invoice", "owner_ids": ["inv-77"] });
    let list = json!({ "owner_kind": "invoice", "owner_id": "inv-77" });
    for (cap, input) in [
        ("sb_setup.attachment.list", list.clone()),
        ("sb_setup.attachment.counts", counts.clone()),
        ("sb_setup.attachment.get", json!({ "link_id": link })),
    ] {
        let e = h
            .call(&clerk, cap, input)
            .await
            .expect_err("no invoice access");
        assert_eq!(
            (e.status.as_u16(), e.code.as_str()),
            (403, "attachment.owner_forbidden"),
            "{cap}: {e}"
        );
    }
    // an unknown kind is for managers only
    let e = h
        .call(
            &clerk,
            "sb_setup.attachment.list",
            json!({ "owner_kind": "secret", "owner_id": "x" }),
        )
        .await
        .expect_err("unknown kind");
    assert_eq!(e.status.as_u16(), 403, "{e}");
    // the same role with invoice read access, and the manager, read them
    let viewer = h
        .member(&owner, "withinv", &["ledger.clerk", "trade.viewer"])
        .await;
    for who in [&viewer, &owner] {
        let r = h
            .call(who, "sb_setup.attachment.list", list.clone())
            .await
            .expect("list");
        assert_eq!(r["links"].as_array().map(Vec::len), Some(1), "{r}");
        h.call(who, "sb_setup.attachment.counts", counts.clone())
            .await
            .expect("counts");
    }
}

#[tokio::test]
async fn who_cannot_open_a_document_cannot_hide_or_replace_it() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("attguard").await;
    company(&h, &owner).await;
    let mut ids = Vec::new();
    for (kind, record, role, tag) in [("party", "p-1", "id", 51), ("payment", "pay-1", "slip", 52)]
    {
        let v = json!({
            "owner_kind": kind, "owner_id": record, "role": role,
            "name": "scan.png", "content_type": "image/png", "data_base64": B64.encode(png(tag)),
        });
        let one = h.call(&owner, "sb_setup.attachment.add", v).await;
        ids.push(one.expect("add")["link"]["id"].clone());
    }
    // sees parties but no ID documents; and may not list payments at all
    let buyer = h.member(&owner, "people", &["party.manager"]).await;
    for (id, code) in [
        (&ids[0], "attachment.id_restricted"),
        (&ids[1], "forbidden"),
    ] {
        for (capability, v) in [
            (
                "sb_setup.attachment.hide",
                json!({ "link_id": id, "reason": "gone" }),
            ),
            (
                "sb_setup.attachment.supersede",
                json!({ "link_id": id, "name": "n.png", "content_type": "image/png",
                        "data_base64": B64.encode(png(53)) }),
            ),
        ] {
            let e = h.call(&buyer, capability, v).await.expect_err(capability);
            assert_eq!(e.status.as_u16(), 403, "{capability}: {e}");
            if code != "forbidden" {
                assert_eq!(e.code, code);
            }
        }
    }
    for (kind, record) in [("party", "p-1"), ("payment", "pay-1")] {
        let v = json!({ "owner_kind": kind, "owner_id": record });
        let seen = h.call(&owner, "sb_setup.attachment.list", v).await;
        assert_eq!(
            seen.expect("list")["links"].as_array().map(Vec::len),
            Some(1)
        );
    }
}
