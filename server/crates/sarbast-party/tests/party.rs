//! Database tests of the party area: create, list, statement, import and the role rules.

use sarbast_posting::{AccountRef as A, EntryDraft, LineDraft as L, post, st};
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

#[tokio::test]
async fn update_hides_and_delete_refuses_used_parties() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let c = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Dara", "phone2": "0750 111 2222", "group": "Bazaar"}),
        )
        .await
        .expect("create");
    assert_eq!(c["phone2"], json!("0750 111 2222"));
    assert_eq!(c["group"], json!("Bazaar"));
    assert_eq!(c["active"], json!(true));

    let u = h
        .call(
            a,
            "sb_party.party.update",
            json!({"id": c["id"], "name": "Dara Trading", "kind": "both",
                   "credit_limit_minor": "1000", "active": false}),
        )
        .await
        .expect("update");
    assert_eq!(u["name"], json!("Dara Trading"));
    assert_eq!(u["phone2"], json!(""));
    assert_eq!(u["credit_limit"]["minor"], json!("1000"));
    assert_eq!(u["active"], json!(false));

    let shown = h
        .call(a, "sb_party.party.list", json!({}))
        .await
        .expect("list");
    assert_eq!(shown.as_array().map(Vec::len), Some(0));
    let all = h
        .call(a, "sb_party.party.list", json!({"all": true}))
        .await
        .expect("list all");
    assert_eq!(all.as_array().map(Vec::len), Some(1));

    h.call(a, "sb_party.party.delete", json!({"id": c["id"]}))
        .await
        .expect("delete unused");
    let gone = h
        .call(a, "sb_party.party.list", json!({"all": true}))
        .await
        .expect("list after delete");
    assert_eq!(gone.as_array().map(Vec::len), Some(0));
}

#[tokio::test]
async fn open_balance_blocks_hiding_and_deleting_and_counts_to_the_limit() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let p = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Sara", "credit_limit_minor": "2000"}),
        )
        .await
        .expect("create");
    let pid: Uuid = p["id"].as_str().unwrap().parse().unwrap();
    post(
        &ctx,
        EntryDraft {
            date: "2026-02-01".into(),
            memo: "test".into(),
            source_kind: "test".into(),
            source_id: "s1".into(),
            purpose: "main".into(),
            lines: vec![
                L::dr(A::key("ar"), "IQD", 1500).party(pid),
                L::cr(A::key("sales"), "IQD", 1500),
            ],
            ..EntryDraft::default()
        },
    )
    .await
    .expect("post");

    use sarbast_party::party::over_credit_limit;
    assert!(!over_credit_limit(&ctx, pid, 500).await.expect("at limit"));
    assert!(over_credit_limit(&ctx, pid, 501).await.expect("above"));

    let hide = h
        .call(
            a,
            "sb_party.party.update",
            json!({"id": p["id"], "name": "Sara", "active": false}),
        )
        .await
        .expect_err("hide with balance");
    assert_eq!(field_code(&hide.body), "party.has_balance");
    let del = h
        .call(a, "sb_party.party.delete", json!({"id": p["id"]}))
        .await
        .expect_err("delete used");
    assert_eq!(field_code(&del.body), "party.in_use");
}

#[tokio::test]
async fn a_party_photo_is_stored_read_back_and_removed() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let p = h
        .call(a, "sb_party.party.create", json!({"name": "Photo Person"}))
        .await
        .expect("create");
    let id = p["id"].clone();
    assert_eq!(p["has_photo"], json!(false));

    // a 1x1 PNG
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let photo = json!({"name": "face.png", "content_type": "image/png", "data_base64": png});
    let set = h
        .call(
            a,
            "sb_party.party.set_photo",
            json!({"id": id, "photo": photo}),
        )
        .await
        .expect("set photo");
    assert_eq!(set["has_photo"], json!(true));
    let got = h
        .call(a, "sb_party.party.photo", json!({"id": id}))
        .await
        .expect("get photo");
    assert_eq!(
        got["data_url"],
        json!(format!("data:image/png;base64,{png}"))
    );

    let text = json!({"name": "a.txt", "content_type": "text/plain", "data_base64": "aGk="});
    h.call(
        a,
        "sb_party.party.set_photo",
        json!({"id": id, "photo": text}),
    )
    .await
    .expect_err("only pictures");

    h.call(
        a,
        "sb_party.party.set_photo",
        json!({"id": id, "photo": null}),
    )
    .await
    .expect("remove");
    let none = h
        .call(a, "sb_party.party.photo", json!({"id": id}))
        .await
        .expect("get none");
    assert_eq!(none["data_url"], Value::Null);
}

#[tokio::test]
async fn messages_are_queued_marked_and_a_card_belongs_to_one_contact() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let one = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Sms One", "phone": "+964 750 000 1111"}),
        )
        .await
        .expect("create one");
    let two = h
        .call(a, "sb_party.party.create", json!({"name": "Sms Two"}))
        .await
        .expect("create two");

    h.call(
        a,
        "sb_party.sms.queue",
        json!({"party_id": two["id"], "body": "hi"}),
    )
    .await
    .expect_err("no phone");
    let msg = h
        .call(
            a,
            "sb_party.sms.queue",
            json!({"party_id": one["id"], "body": "hi"}),
        )
        .await
        .expect("queue");
    assert_eq!(msg["status"], json!("queued"));
    h.call(
        a,
        "sb_party.sms.set_status",
        json!({"id": msg["id"], "status": "sent"}),
    )
    .await
    .expect("sent");
    h.call(
        a,
        "sb_party.sms.set_status",
        json!({"id": msg["id"], "status": "cancelled"}),
    )
    .await
    .expect_err("already sent");
    let list = h
        .call(a, "sb_party.sms.list", json!({}))
        .await
        .expect("list");
    assert_eq!(list[0]["party_name"], json!("Sms One"));
    assert_eq!(list[0]["status"], json!("sent"));

    for body in ["{name}: {balance}", "{name}"] {
        h.call(a, "sb_party.sms.set_template", json!({"body": body}))
            .await
            .expect("save template");
        let got = h
            .call(a, "sb_party.sms.template", json!({}))
            .await
            .expect("template");
        assert_eq!(got["body"], json!(body));
    }
    for kind in ["birthday", "wedding", "special"] {
        let body = format!("{kind}: {{name}}");
        h.call(
            a,
            "sb_party.sms.set_template",
            json!({"kind": kind, "body": body}),
        )
        .await
        .expect("save kind template");
        let got = h
            .call(a, "sb_party.sms.template", json!({"kind": kind}))
            .await
            .expect("kind template");
        assert_eq!(got["body"], json!(body));
    }
    let balance = h
        .call(a, "sb_party.sms.template", json!({}))
        .await
        .expect("balance template");
    assert_eq!(balance["body"], json!("{name}"));
    h.call(
        a,
        "sb_party.sms.set_template",
        json!({"kind": "nope", "body": "x"}),
    )
    .await
    .expect_err("unknown kind");

    let set = h
        .call(
            a,
            "sb_party.party.set_card",
            json!({"id": one["id"], "card_id": " e2ab "}),
        )
        .await
        .expect("card");
    assert_eq!(set["card_id"], json!("E2AB"));
    let used = h
        .call(
            a,
            "sb_party.party.set_card",
            json!({"id": two["id"], "card_id": "E2AB"}),
        )
        .await
        .expect_err("used");
    assert_eq!(field_code(&used.body), "party.card_used");
    // a contact with messages can still be deleted
    h.call(a, "sb_party.party.delete", json!({"id": one["id"]}))
        .await
        .expect("delete");
}

#[tokio::test]
async fn profile_and_contact_log_are_kept() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let c = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Sara", "profile": {"honorific": "mrs", "birth_date": "1990-03-21",
                   "email": "sara@example.com", "card_no": "RF-0042", "satisfaction": "4", "discount_percent": "2.5"}}),
        )
        .await
        .expect("create");
    assert_eq!(c["profile"]["honorific"], json!("mrs"));
    assert_eq!(c["profile"]["birth_date"], json!("1990-03-21"));
    assert_eq!(c["profile"]["card_no"], json!("RF-0042"));
    assert_eq!(c["profile"]["satisfaction"], json!("4"));
    assert_eq!(c["profile"]["discount_percent"], json!("2.5"));

    // an update without `profile` keeps it
    let kept = h
        .call(
            a,
            "sb_party.party.update",
            json!({"id": c["id"], "name": "Sara"}),
        )
        .await
        .expect("update");
    assert_eq!(kept["profile"], c["profile"]);

    let bad = h
        .call(
            a,
            "sb_party.party.update",
            json!({"id": c["id"], "name": "Sara", "profile": {"satisfaction": "9"}}),
        )
        .await
        .expect_err("out of range");
    assert_eq!(bad.code, "validation");

    h.call(
        a,
        "sb_party.party.add_call",
        json!({"id": c["id"], "date": "2026-12-01", "request": "price of a ring"}),
    )
    .await
    .expect("log");
    let log = h
        .call(a, "sb_party.party.calls", json!({"id": c["id"]}))
        .await
        .expect("calls");
    assert_eq!(log[0]["request"], json!("price of a ring"));
    h.call(a, "sb_party.party.delete_call", json!({"id": log[0]["id"]}))
        .await
        .expect("remove");
    let log = h
        .call(a, "sb_party.party.calls", json!({"id": c["id"]}))
        .await
        .expect("calls");
    assert_eq!(log, json!([]));
}

#[tokio::test]
async fn groups_are_renamed_and_phonebook_contacts_stay_out_of_the_trade_lists() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    for (name, group) in [("Ali", "VIP"), ("Baran", "Old")] {
        h.call(
            a,
            "sb_party.party.create",
            json!({"name": name, "group": group, "profile": {"category": "cash_buyer", "doc_start": "100"}}),
        )
        .await
        .expect("create");
    }
    let o = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Plumber", "kind": "other"}),
        )
        .await
        .expect("create phonebook contact");
    assert_eq!(o["code"], json!("O-0001"));
    let r = h
        .call(
            a,
            "sb_party.party.rename_group",
            json!({"from": "Old", "to": "VIP"}),
        )
        .await
        .expect("merge");
    assert_eq!(r["count"], json!(1));
    let list = h
        .call(a, "sb_party.party.list", json!({}))
        .await
        .expect("list");
    let rows = list.as_array().expect("array");
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|p| p["group"] == json!("VIP")));
    assert_eq!(rows[0]["profile"]["category"], json!("cash_buyer"));
    assert_eq!(rows[0]["profile"]["doc_start"], json!("100"));
    let everyone = h
        .call(a, "sb_party.party.list", json!({"staff": true}))
        .await
        .expect("all");
    assert_eq!(everyone.as_array().map(Vec::len), Some(3));
}

#[tokio::test]
async fn club_points_are_earned_spent_and_never_go_below_zero() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let c = h
        .call(a, "sb_party.party.create", json!({"name": "Club Member"}))
        .await
        .expect("create");
    let v = h
        .call(
            a,
            "sb_party.club.add_points",
            json!({"id": c["id"], "points": "120", "date": "2026-12-01", "note": "ring"}),
        )
        .await
        .expect("earn");
    assert_eq!(v["balance"], json!("120"));
    let v = h
        .call(
            a,
            "sb_party.club.add_points",
            json!({"id": c["id"], "points": -50, "date": "2026-12-02"}),
        )
        .await
        .expect("spend");
    assert_eq!(v["balance"], json!("70"));
    assert_eq!(v["rows"][0]["points"], json!("-50"));
    let over = h
        .call(
            a,
            "sb_party.club.add_points",
            json!({"id": c["id"], "points": "-71"}),
        )
        .await
        .expect_err("below zero");
    assert_eq!(over.code, "validation");
    let zero = h
        .call(
            a,
            "sb_party.club.add_points",
            json!({"id": c["id"], "points": "0"}),
        )
        .await
        .expect_err("zero");
    assert_eq!(zero.code, "validation");
    let read = h
        .call(a, "sb_party.club.points", json!({"id": c["id"]}))
        .await
        .expect("read");
    assert_eq!(read["balance"], json!("70"));
    assert_eq!(read["rows"].as_array().map(Vec::len), Some(2));
}

/// Exam row 19: the parties list can show what a party owes in a foreign currency.
#[tokio::test]
async fn foreign_balances_list_the_non_base_units_of_each_party() {
    let Some(h) = harness!() else { return };
    let a = h.admin.clone();
    let _books = basic_books(&h.ctx(&a)).await;
    let p = h
        .call(&a, "sb_party.party.create", json!({"name": "Dollar Dan"}))
        .await
        .expect("party");
    let none = h
        .call(&a, "sb_party.party.foreign_balances", json!({}))
        .await
        .expect("none");
    assert_eq!(none.as_array().map(Vec::len), Some(0));
    h.exec(
        &a,
        "sb_ledger.opening.post",
        json!({ "date": "2026-03-10", "lines": [
            { "party_id": p["id"], "side": "owes_us", "amount_minor": "400", "unit": "USD",
              "base_minor": "16800" }] }),
    )
    .await
    .expect("foreign opening");
    let rows = h
        .call(&a, "sb_party.party.foreign_balances", json!({}))
        .await
        .expect("rows");
    assert_eq!(rows.as_array().map(Vec::len), Some(1), "{rows}");
    assert_eq!(rows[0]["party_id"], p["id"]);
    assert_eq!(rows[0]["balance"][0]["unit"], json!("USD"), "{rows}");
    assert_eq!(rows[0]["balance"][0]["minor"], json!("400"), "{rows}");

    // D6/D17: one query, one cell per unit; the base cell never holds the dollar debt
    let all = h
        .call(&a, "sb_party.party.balances_by_unit", json!({}))
        .await
        .expect("by unit");
    assert_eq!(all[0]["party_id"], p["id"]);
    assert_eq!(all[0]["balances"][0]["unit"], json!("USD"), "{all}");
    assert_eq!(all[0]["balances"][0]["minor"], json!("400"), "{all}");
    let early = h
        .call(
            &a,
            "sb_party.party.balances_by_unit",
            json!({"as_of": "2026-03-09"}),
        )
        .await
        .expect("as of before");
    assert_eq!(early.as_array().map(Vec::len), Some(0), "{early}");
    let list = h
        .call(&a, "sb_party.party.list", json!({}))
        .await
        .expect("list");
    let row = list
        .as_array()
        .and_then(|l| l.iter().find(|r| r["id"] == p["id"]))
        .expect("party row");
    assert_eq!(row["balance"]["minor"], json!("0"), "{row}");
    assert_eq!(row["balances"][0]["unit"], json!("USD"), "{row}");
    // the statement runs per unit: the base unit is empty, USD shows the 400
    let base = h
        .call(&a, "sb_party.party.statement", json!({"id": p["id"]}))
        .await
        .expect("base statement");
    assert_eq!(base["lines"].as_array().map(Vec::len), Some(0), "{base}");
    assert_eq!(base["balances"][0]["unit"], json!("USD"), "{base}");
    let usd = h
        .call(
            &a,
            "sb_party.party.statement",
            json!({"id": p["id"], "unit": "USD"}),
        )
        .await
        .expect("usd statement");
    assert_eq!(usd["lines"][0]["balance"]["minor"], json!("400"), "{usd}");
    assert_eq!(usd["unit"], json!("USD"));
}

#[tokio::test]
async fn role_tags_are_stored_normalised_filtered_and_validated() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let c = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Aria Lab", "kind": "supplier", "roles": ["Lab", "lab", " wholesaler "]}),
        )
        .await
        .expect("create tagged party");
    assert_eq!(c["roles"], json!(["lab", "wholesaler"]));
    h.call(
        a,
        "sb_party.party.create",
        json!({"name": "Plain Buyer", "kind": "customer"}),
    )
    .await
    .expect("create plain party");
    let plain = h
        .call(a, "sb_party.party.list", json!({"kind": "all"}))
        .await
        .expect("list");
    let plain_row = plain
        .as_array()
        .and_then(|v| v.iter().find(|p| p["name"] == json!("Plain Buyer")))
        .cloned()
        .expect("plain row");
    assert_eq!(plain_row["roles"], json!([]));

    let labs = h
        .call(
            a,
            "sb_party.party.list",
            json!({"kind": "all", "role": "lab"}),
        )
        .await
        .expect("list labs");
    assert_eq!(labs.as_array().map(Vec::len), Some(1));
    assert_eq!(labs[0]["name"], json!("Aria Lab"));

    let id = c["id"].as_str().expect("id").to_string();
    let up = h
        .call(
            a,
            "sb_party.party.update",
            json!({"id": id, "name": "Aria Lab", "kind": "supplier", "roles": ["colleague"]}),
        )
        .await
        .expect("update roles");
    assert_eq!(up["roles"], json!(["colleague"]));

    let bad = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Bad Tag", "roles": ["Not A Slug!"]}),
        )
        .await
        .expect_err("bad tag");
    assert_eq!(field_code(&bad.body), "validation");
}

#[tokio::test]
async fn club_rules_award_points_and_set_levels() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let c = h
        .call(a, "sb_party.party.create", json!({"name": "Level Lena"}))
        .await
        .expect("create");
    let off = h
        .call(
            a,
            "sb_party.club.award",
            json!({"id": c["id"], "amount_minor": "100000"}),
        )
        .await
        .expect("off");
    assert_eq!(
        off["awarded"],
        json!("0"),
        "no points while the club is off"
    );
    let bad = h
        .call(
            a,
            "sb_party.club.rules_save",
            json!({"enabled": true, "earn_per": "1000", "levels": [{"name": "A", "min_points": "5"}, {"name": "A", "min_points": "9"}]}),
        )
        .await
        .expect_err("duplicate level");
    assert_eq!(bad.code, "validation");
    h.call(
        a,
        "sb_party.club.rules_save",
        json!({"enabled": true, "earn_per": "1000", "levels": [{"name": "Gold", "min_points": "100"}, {"name": "Silver", "min_points": "20"}]}),
    )
    .await
    .expect("save");
    let won = h
        .call(
            a,
            "sb_party.club.award",
            json!({"id": c["id"], "amount_minor": "25500", "date": "2026-12-15"}),
        )
        .await
        .expect("award");
    assert_eq!(won["awarded"], json!("25"));
    let s = h
        .call(a, "sb_party.club.status", json!({"id": c["id"]}))
        .await
        .expect("status");
    assert_eq!(s["balance"], json!("25"));
    assert_eq!(s["level"], json!("Silver"));
    assert_eq!(s["next_level"], json!("Gold"));
    let members = h
        .call(a, "sb_party.club.members", json!({}))
        .await
        .expect("members");
    assert_eq!(members.as_array().map(Vec::len), Some(1));
    let http = h
        .create(
            a,
            "party",
            "club_rule",
            json!({"enabled": true, "earn_per": 1, "levels": ""}),
        )
        .await;
    assert!(
        http.is_err(),
        "the rule is only written through the capability"
    );
}

async fn post_for(ctx: &sotun_kernel::Ctx, date: &str, sid: &str, party: Uuid) {
    post(
        ctx,
        EntryDraft {
            date: date.into(),
            memo: "test".into(),
            source_kind: "test".into(),
            source_id: sid.into(),
            purpose: "main".into(),
            lines: vec![
                L::dr(A::key("ar"), "IQD", 100).party(party),
                L::cr(A::key("sales"), "IQD", 100),
            ],
            ..EntryDraft::default()
        },
    )
    .await
    .expect("post");
}

fn names(r: &Value) -> Vec<&str> {
    r["items"]
        .as_array()
        .expect("items")
        .iter()
        .map(|i| i["name"].as_str().unwrap_or(""))
        .collect()
}

#[tokio::test]
async fn search_orders_by_recency_and_matches_folded_names_codes_and_phones() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let mut ids = Vec::new();
    for (n, ph) in [
        ("Ali Gold", "0750 123 4567"),
        ("علي كريم", "0770 999 1111"),
        ("Alan Zed", ""),
        ("Baran", ""),
    ] {
        let mut body = json!({"name": n});
        if !ph.is_empty() {
            body["phone"] = json!(ph);
        }
        let p = h
            .call(a, "sb_party.party.create", body)
            .await
            .expect("create");
        ids.push(p["id"].as_str().unwrap().parse::<Uuid>().unwrap());
    }
    // nobody used yet: tie-break by name
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "al"}))
        .await
        .expect("search");
    assert_eq!(names(&r), vec!["Alan Zed", "Ali Gold"]);
    assert_eq!(r["total_matches"], json!(2));
    // use Ali, then Karim (Arabic letters): recency wins
    post_for(&ctx, "2026-02-01", "s1", ids[0]).await;
    // `posted_at` has second resolution
    tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    post_for(&ctx, "2026-02-02", "s2", ids[1]).await;
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "al"}))
        .await
        .expect("search");
    assert_eq!(names(&r), vec!["Ali Gold", "Alan Zed"]);
    // Persian spelling finds the Arabic-letter name; digits fold; phone and code match
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "علی"}))
        .await
        .expect("fa");
    assert_eq!(names(&r), vec!["علي كريم"]);
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "۰۷۷۰"}))
        .await
        .expect("phone");
    assert_eq!(names(&r), vec!["علي كريم"]);
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "c-0001"}))
        .await
        .expect("code");
    assert_eq!(names(&r), vec!["Ali Gold"]);
    // empty box = most recent first, limit honoured
    let r = h
        .call(a, "sb_party.party.search", json!({"limit": 2}))
        .await
        .expect("recent");
    assert_eq!(names(&r), vec!["علي كريم", "Ali Gold"]);
    assert!(r["items"][0]["last_used_at"].is_string());
    assert_eq!(r["items"][0]["balance"]["minor"], json!("100"));
    // ids returns exactly those
    let r = h
        .call(
            a,
            "sb_party.party.search",
            json!({"ids": [ids[3].to_string()]}),
        )
        .await
        .expect("ids");
    assert_eq!(names(&r), vec!["Baran"]);
    // LIKE wildcards are literal
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "%"}))
        .await
        .expect("wild");
    assert!(names(&r).is_empty());
    // count
    let c = h
        .call(a, "sb_party.party.count", json!({}))
        .await
        .expect("count");
    assert_eq!(c["total"], json!(4));
}

#[tokio::test]
async fn search_leaves_hidden_parties_out_and_follows_renames() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let p = h
        .call(a, "sb_party.party.create", json!({"name": "Hidden Hana"}))
        .await
        .expect("create");
    let q = h
        .call(a, "sb_party.party.create", json!({"name": "Shown Sara"}))
        .await
        .expect("create");
    h.call(
        a,
        "sb_party.party.update",
        json!({"id": p["id"], "name": "Hidden Hana", "active": false}),
    )
    .await
    .expect("hide");
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "ha"}))
        .await
        .expect("s");
    assert!(names(&r).is_empty());
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "ha", "all": true}))
        .await
        .expect("s all");
    assert_eq!(names(&r), vec!["Hidden Hana"]);
    h.call(
        a,
        "sb_party.party.update",
        json!({"id": q["id"], "name": "Renamed Rami"}),
    )
    .await
    .expect("rename");
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "rami"}))
        .await
        .expect("renamed");
    assert_eq!(names(&r), vec!["Renamed Rami"]);
    let r = h
        .call(a, "sb_party.party.search", json!({"q": "sara"}))
        .await
        .expect("old");
    assert!(names(&r).is_empty());
}

#[tokio::test]
async fn the_last_used_projection_is_kept_on_posting_and_rebuilds_to_the_same_rows() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let mut ids = Vec::new();
    for n in ["Pia", "Qadir"] {
        let p = h
            .call(a, "sb_party.party.create", json!({"name": n}))
            .await
            .expect("create");
        ids.push(p["id"].as_str().unwrap().parse::<Uuid>().unwrap());
    }
    post_for(&ctx, "2026-03-01", "u1", ids[0]).await;
    tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    post_for(&ctx, "2026-03-02", "u2", ids[1]).await;
    let live = h
        .call(a, "sb_party.party.search", json!({}))
        .await
        .expect("live");
    // Qadir was used last, so it leads although its name sorts after Pia
    assert_eq!(names(&live), vec!["Qadir", "Pia"]);
    let uses = |r: &Value| -> Vec<Value> {
        r["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["last_used_at"].clone())
            .collect()
    };
    let n = h
        .call(a, "sb_party.party.use_rebuild", json!({}))
        .await
        .expect("rebuild");
    assert_eq!(n["parties"], json!(2));
    let again = h
        .call(a, "sb_party.party.search", json!({}))
        .await
        .expect("again");
    assert_eq!(names(&again), names(&live));
    assert_eq!(uses(&again), uses(&live));
}

/// G3: redeem value, ledger rows by kind, reversal counter rows and the fake SMS record.
#[tokio::test]
async fn club_redeem_reverse_and_fake_sms_record() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let c = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Sms Sam", "phone": "07700900123"}),
        )
        .await
        .expect("create");
    let pid: Uuid = c["id"].as_str().expect("id").parse().expect("uuid");
    // redeem_per must be a whole number and rides along with notify
    let bad = h
        .call(
            a,
            "sb_party.club.rules_save",
            json!({"enabled": true, "earn_per": "100", "redeem_per": "-3", "levels": []}),
        )
        .await
        .expect_err("negative redeem rate");
    assert_eq!(bad.code, "validation");
    h.call(
        a,
        "sb_party.club.rules_save",
        json!({"enabled": true, "earn_per": "100", "redeem_per": "5", "notify": true, "levels": []}),
    )
    .await
    .expect("save");
    let r = h
        .call(a, "sb_party.club.rules", json!({}))
        .await
        .expect("rules");
    assert_eq!(r["redeem_per"], json!("5"));
    assert_eq!(r["notify"], json!(true));

    let inv = Uuid::now_v7();
    let got = sarbast_party::club::award_for_invoice(&ctx, pid, inv, "2026-12-01", 10_000)
        .await
        .expect("earn");
    assert_eq!(got, 100);
    let again = sarbast_party::club::award_for_invoice(&ctx, pid, inv, "2026-12-01", 10_000)
        .await
        .expect("again");
    assert_eq!(again, 0, "once per invoice");
    assert_eq!(
        sarbast_party::club::redeem_value(&ctx, pid, 40)
            .await
            .expect("value"),
        200
    );
    let short = sarbast_party::club::redeem_value(&ctx, pid, 101)
        .await
        .expect_err("more than the balance");
    assert!(!short.to_string().is_empty());

    sarbast_party::club::reverse_source(&ctx, pid, &format!("invoice:{inv}"), "2026-12-02")
        .await
        .expect("reverse");
    sarbast_party::club::reverse_source(&ctx, pid, &format!("invoice:{inv}"), "2026-12-02")
        .await
        .expect("reverse twice");
    let p = h
        .call(a, "sb_party.club.points", json!({"id": c["id"]}))
        .await
        .expect("points");
    assert_eq!(p["balance"], json!("0"), "one counter row, not two");
    let kinds: Vec<&str> = p["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .filter_map(|r| r["kind"].as_str())
        .collect();
    assert_eq!(kinds.len(), 2, "{kinds:?}");
    assert!(kinds.contains(&"earn") && kinds.contains(&"reverse"));

    let sent = sarbast_party::smsgw::provider().sent();
    assert!(
        sent.iter()
            .any(|m| m.to == "07700900123" && m.body.contains("100")),
        "the fake provider kept the notice"
    );
    assert!(sent.iter().all(|m| m.receipt.starts_with("fake-")));
}

/// Two spenders race for the same points: exactly one wins and the balance never goes below zero.
#[tokio::test]
async fn club_points_cannot_be_double_spent() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    // several rounds of many spenders: one lost race is enough to show a missing lock
    for round in 0..6 {
        let c = h
            .call(
                a,
                "sb_party.party.create",
                json!({"name": format!("Racer {round}")}),
            )
            .await
            .expect("create");
        h.call(
            a,
            "sb_party.club.add_points",
            json!({"id": c["id"], "points": "100", "date": "2026-12-01"}),
        )
        .await
        .expect("earn");
        let spend = || {
            h.call(
                a,
                "sb_party.club.add_points",
                json!({"id": c["id"], "points": "-100", "date": "2026-12-02"}),
            )
        };
        let rs = tokio::join!(
            spend(),
            spend(),
            spend(),
            spend(),
            spend(),
            spend(),
            spend(),
            spend()
        );
        let all = [&rs.0, &rs.1, &rs.2, &rs.3, &rs.4, &rs.5, &rs.6, &rs.7];
        let wins = all.iter().filter(|r| r.is_ok()).count();
        assert_eq!(wins, 1, "round {round}: {all:?}");
        let read = h
            .call(a, "sb_party.club.points", json!({"id": c["id"]}))
            .await
            .expect("read");
        assert_eq!(read["balance"], json!("0"), "round {round}");
    }
}
/// Points taken back by a return or an undo lower what counts towards the level.
#[tokio::test]
async fn club_earned_total_drops_when_points_are_reversed() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let c = h
        .call(a, "sb_party.party.create", json!({"name": "Returner"}))
        .await
        .expect("create");
    h.call(
        a,
        "sb_party.club.rules_save",
        json!({"enabled": true, "earn_per": "1000", "levels": [{"name": "Gold", "min_points": "100"}]}),
    )
    .await
    .expect("rules");
    let ctx = h.ctx(a);
    let party = Uuid::parse_str(c["id"].as_str().unwrap()).unwrap();
    let (sale, ret) = (Uuid::new_v4(), Uuid::new_v4());
    let got = sarbast_party::club::award_for_invoice(&ctx, party, sale, "2026-12-15", 150_000)
        .await
        .expect("award");
    assert_eq!(got, 150);
    let s = h
        .call(a, "sb_party.club.status", json!({"id": c["id"]}))
        .await
        .expect("status");
    assert_eq!(s["level"], json!("Gold"));
    sarbast_party::club::award_for_return(&ctx, party, sale, ret, "2026-12-16", 150_000, 150_000)
        .await
        .expect("return");
    let s = h
        .call(a, "sb_party.club.status", json!({"id": c["id"]}))
        .await
        .expect("status");
    assert_eq!(s["balance"], json!("0"));
    assert_eq!(
        s["earned"],
        json!("0"),
        "a returned sale no longer counts: {s}"
    );
    assert_ne!(s["level"], json!("Gold"), "{s}");
}

/// The message queue and the contact log are written only by their capabilities: the generic
/// record writes are closed, so a row cannot be forged, rewritten or hidden.
#[tokio::test]
async fn messages_and_contact_log_are_closed_to_the_generic_writes() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let c = h
        .call(
            a,
            "sb_party.party.create",
            json!({"name": "Log Owner", "phone": "+964 750 000 2222"}),
        )
        .await
        .expect("create");
    let msg = h
        .call(
            a,
            "sb_party.sms.queue",
            json!({"party_id": c["id"], "body": "hello"}),
        )
        .await
        .expect("queue");
    h.call(
        a,
        "sb_party.party.add_call",
        json!({"id": c["id"], "date": "2026-12-01", "request": "ring price"}),
    )
    .await
    .expect("log");
    let call_id = h
        .call(a, "sb_party.party.calls", json!({"id": c["id"]}))
        .await
        .expect("calls")[0]["id"]
        .as_str()
        .expect("call id")
        .to_string();
    let sms_id = msg["id"].as_str().expect("sms id");
    for (model, id, fields) in [
        ("sms", sms_id, json!({"status": "sent"})),
        ("party_call", call_id.as_str(), json!({"result": "forged"})),
    ] {
        assert!(
            h.create(a, "party", model, fields.clone())
                .await
                .is_err_and(|e| e.status.as_u16() == 403),
            "{model}: no generic create"
        );
        assert!(
            h.patch(a, "party", model, id, 1, fields)
                .await
                .is_err_and(|e| e.status.as_u16() == 403),
            "{model}: no generic update"
        );
        assert!(
            h.delete(a, "party", model, id, 1)
                .await
                .is_err_and(|e| e.status.as_u16() == 403),
            "{model}: no generic delete"
        );
    }
    // nothing changed, and the capabilities still work
    let list = h
        .call(a, "sb_party.sms.list", json!({}))
        .await
        .expect("list");
    assert_eq!(list[0]["status"], json!("queued"));
    h.call(
        a,
        "sb_party.sms.set_status",
        json!({"id": sms_id, "status": "sent"}),
    )
    .await
    .expect("mark sent");
    let log = h
        .call(a, "sb_party.party.calls", json!({"id": c["id"]}))
        .await
        .expect("calls");
    assert_eq!(log[0]["result"], json!(""));
}

#[tokio::test]
async fn searches_at_once_over_parties_without_folded_names_all_answer() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    // saved as an older version did: without the folded name the search fills in on the way
    for n in 0..30 {
        let r = st::rec(
            json!({"code": format!("OLD-{n}"), "name": format!("Old {n}"), "kind": "customer"}),
        );
        st::create(&ctx, "party", "party", &r, &[])
            .await
            .expect("old party");
    }
    let ask = || h.call(&h.admin, "sb_party.party.search", json!({"q": "old"}));
    let (a, b, c, d) = tokio::join!(ask(), ask(), ask(), ask());
    for found in [a, b, c, d] {
        assert_eq!(found.expect("search")["total_matches"], json!(30));
    }
}
