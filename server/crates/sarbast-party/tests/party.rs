//! Database tests of the party area: create, list, statement, import and the role rules.

use sarbast_posting::{AccountRef as A, EntryDraft, LineDraft as L, post};
use sarbast_testkit::{fixtures::basic_books, harness};
use serde_json::{Value, json};
use uuid::Uuid;

fn field_code(body: &Value) -> &str {
    body["errors"][0]["code"].as_str().unwrap_or("")
}

#[tokio::test]
async fn create_gives_codes_and_refuses_a_taken_name() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let c = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Ali Gold", "phone": "0750 123 4567", "city": "Erbil",
                   "credit_limit_minor": "500000"}),
        )
        .await
        .expect("create customer");
    assert_eq!(c["code"], json!("C-0001"));
    assert_eq!(c["kind"], json!("customer"));
    assert_eq!(c["city"], json!("Erbil"));
    assert_eq!(c["balance"]["minor"], json!("0"));
    assert_eq!(c["credit_limit"]["minor"], json!("500000"));

    let s = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Baran Supply", "kind": "supplier"}),
        )
        .await
        .expect("create supplier");
    assert_eq!(s["code"], json!("S-0001"));
    assert_eq!(s["credit_limit"], Value::Null);

    let dup = h
        .call(a, "sb_party.party.create", json!({"name": "ali gold"}))
        .await
        .expect_err("taken name");
    assert_eq!(dup.code, "validation");
    assert_eq!(field_code(&dup.body), "party.name_taken");

    let bad = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "X", "phone": "abc"}),
        )
        .await
        .expect_err("bad phone");
    assert_eq!(field_code(&bad.body), "validation");

    let all = h
        .call(a, "sb_party.party.list", json!({}))
        .await
        .expect("list");
    assert_eq!(all.as_array().map(Vec::len), Some(2));
    let sup = h
        .call(a, "sb_party.party.list", json!({"kind": "supplier"}))
        .await
        .expect("list suppliers");
    assert_eq!(sup.as_array().map(Vec::len), Some(1));
    assert_eq!(sup[0]["name"], json!("Baran Supply"));
}

#[tokio::test]
async fn statement_and_balance_follow_posted_entries() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let p = h
        .call(a, "sb_party.party.create", json!({"name": "Dana"}))
        .await
        .expect("create");
    let pid: Uuid = p["id"].as_str().unwrap().parse().unwrap();
    for (date, sid, dr, amount) in [
        ("2026-02-01", "s1", true, 1500),
        ("2026-02-03", "s2", false, 400),
    ] {
        let lines = if dr {
            vec![
                L::dr(A::key("ar"), "IQD", amount).party(pid),
                L::cr(A::key("sales"), "IQD", amount),
            ]
        } else {
            vec![
                L::dr(A::key("cash"), "IQD", amount),
                L::cr(A::key("ar"), "IQD", amount).party(pid),
            ]
        };
        post(
            &ctx,
            EntryDraft {
                date: date.into(),
                memo: "test".into(),
                source_kind: "test".into(),
                source_id: sid.into(),
                purpose: "main".into(),
                lines,
                ..EntryDraft::default()
            },
        )
        .await
        .expect("post");
    }
    let st = h
        .call(
            a,
            "sb_party.party.statement",
            json!({"id": pid.to_string()}),
        )
        .await
        .expect("statement");
    let lines = st["lines"].as_array().expect("lines");
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0]["debit"]["minor"], json!("1500"));
    assert_eq!(lines[0]["doc_type"], json!("journal"));
    assert_eq!(lines[1]["credit"]["minor"], json!("400"));
    assert_eq!(lines[1]["balance"]["minor"], json!("1100"));
    assert_eq!(st["total_debit"]["minor"], json!("1500"));
    assert_eq!(st["party"]["balance"]["minor"], json!("1100"));

    let list = h
        .call(a, "sb_party.party.list", json!({}))
        .await
        .expect("list");
    assert_eq!(list[0]["balance"]["minor"], json!("1100"));
    assert_eq!(list[0]["balance"]["unit"], json!("IQD"));

    let bad = h
        .call(a, "sb_party.party.statement", json!({"id": "nope"}))
        .await
        .expect_err("bad id");
    assert_eq!(bad.code, "validation");
}

#[tokio::test]
async fn import_previews_issues_and_imports_clean_rows() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    h.call(a, "sb_party.party.create", json!({"name": "Hama"}))
        .await
        .expect("create");
    let text = "name,phone,city\nRebin,07501112233,Duhok\n,0750,Erbil\nhama,,Zakho\nShno,xx,Erbil";
    let pre = h
        .call(a, "sb_party.import.preview", json!({"text": text}))
        .await
        .expect("preview");
    assert_eq!(pre["target"], json!("parties"));
    assert_eq!(pre["rows"].as_array().map(Vec::len), Some(4));
    let issues: Vec<(u64, String)> = pre["issues"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            (
                i["row"].as_u64().unwrap(),
                i["code"].as_str().unwrap().to_string(),
            )
        })
        .collect();
    assert!(issues.contains(&(2, "required".into())), "{issues:?}");
    assert!(issues.contains(&(3, "duplicate".into())), "{issues:?}");
    assert!(issues.iter().all(|(r, _)| *r != 1), "{issues:?}");

    let done = h
        .call(a, "sb_party.import.commit", json!({"text": text}))
        .await
        .expect("commit");
    assert!(done["imported"].as_u64().unwrap() >= 1);
    let list = h
        .call(a, "sb_party.party.list", json!({}))
        .await
        .expect("list");
    let names: Vec<&str> = list
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|p| p["name"].as_str())
        .collect();
    assert!(names.contains(&"Rebin"));
    assert!(!names.iter().any(|n| n.is_empty()));
}

#[tokio::test]
async fn viewer_reads_but_cannot_create() {
    let Some(h) = harness!() else { return };
    let viewer = h.as_role("party.viewer").await;
    h.call(&viewer, "sb_party.party.list", json!({}))
        .await
        .expect("viewer lists");
    let err = h
        .call(&viewer, "sb_party.party.create", json!({"name": "Nope"}))
        .await
        .expect_err("viewer create");
    assert_eq!(err.status.as_u16(), 403, "{err}");
    let manager = h.as_role("party.manager").await;
    h.call(&manager, "sb_party.party.create", json!({"name": "Yes"}))
        .await
        .expect("manager creates");
}
