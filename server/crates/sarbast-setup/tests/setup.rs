//! Setup and desk capabilities over HTTP against the real kernel (needs the test database):
//! first-run setup, settings, the home desk and dashboard, the inbox and the assistant.

use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use serde_json::{Value, json};

fn minor(v: &Value) -> &str {
    v["minor"]
        .as_str()
        .unwrap_or_else(|| panic!("no minor in {v}"))
}

fn line(account: uuid::Uuid, debit: i64, credit: i64) -> Value {
    json!({
        "account_id": account.to_string(),
        "debit_minor": debit.to_string(),
        "credit_minor": credit.to_string(),
    })
}

fn profile() -> Value {
    json!({ "preset": "krg", "currency": "IQD", "second_currency": "USD", "rounding_minor": "250" })
}

#[tokio::test]
async fn a_solar_hijri_shop_starts_its_year_at_nowruz() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupnowruz").await;
    let mut profile = profile();
    profile["calendar"] = json!("jalali");
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Nowruz Co" }, "profile": profile, "edition_profile": "inventory" }),
    )
    .await
    .expect("complete");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    assert_eq!(s["company"]["fiscal_year_start"], "03-21");
}

#[tokio::test]
async fn complete_sets_up_the_company() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupfirst").await;

    let e = h
        .call(
            &a,
            "sb_setup.setup.complete",
            json!({ "company": { "name": "  " }, "profile": profile() }),
        )
        .await
        .expect_err("empty name");
    assert_eq!(e.code, "validation", "{e}");

    let out = h
        .call(
            &a,
            "sb_setup.setup.complete",
            json!({ "company": { "name": "Acme", "city": "Erbil" }, "profile": profile(), "gold": true }),
        )
        .await
        .expect("complete");
    assert_eq!(out["ok"], true);

    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    assert_eq!(s["company"]["name"], "Acme");
    assert_eq!(s["company"]["city"], "Erbil");
    assert_eq!(s["profile"]["preset"], "krg");
    assert_eq!(s["profile"]["currency"], "IQD");
    assert_eq!(s["profile"]["second_currency"], "USD");
    assert_eq!(s["profile"]["rounding_minor"], "250");
    let numbering = s["numbering"].as_array().expect("numbering");
    assert_eq!(numbering.len(), 6);
    assert!(
        numbering
            .iter()
            .any(|n| n["doc_type"] == "sale" && n["prefix"] == "S-")
    );
    assert!(
        s["users"]
            .as_array()
            .unwrap()
            .iter()
            .any(|u| u["id"] == a.user_id.to_string())
    );

    let ctx = h.ctx(&a);
    let flag = st::find_one(&ctx, "setup", "module_flag", json!({ "key": "gold" }))
        .await
        .expect("flag read")
        .expect("gold flag");
    assert!(st::bool_of(&flag, "enabled"));
    let company = st::list(&ctx, "setup", "company", None, &[], 5)
        .await
        .unwrap();
    assert_eq!(company.len(), 1);
    assert!(st::bool_of(&company[0], "setup_done"));

    // running it again updates instead of adding rows
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Acme Two" }, "profile": profile() }),
    )
    .await
    .expect("complete again");
    let company = st::list(&ctx, "setup", "company", None, &[], 5)
        .await
        .unwrap();
    assert_eq!(company.len(), 1);
    assert_eq!(st::str_of(&company[0], "name"), Some("Acme Two"));

    // D8: exactly one default cash box exists, and running setup again does not add another
    let boxes = h
        .call(&a, "sb_money.account.list", json!({}))
        .await
        .expect("accounts");
    let cash: Vec<&Value> = boxes
        .as_array()
        .or_else(|| boxes["items"].as_array())
        .expect("account list")
        .iter()
        .filter(|b| b["kind"] == "cash")
        .collect();
    assert_eq!(cash.len(), 1, "one default cash box: {boxes}");

    let hello = h
        .call(&a, "sb_setup.system.hello", json!({}))
        .await
        .expect("hello");
    assert_eq!(hello["company_name"], "Acme Two");
    assert_eq!(hello["sample_amount"]["unit"], "IQD");
}

#[tokio::test]
async fn first_profile_save_creates_the_company() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupfresh").await;
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "profile", "value": profile() }),
    )
    .await
    .expect("profile on a tenant without a company");
}

/// A document without a date belongs to the shop's own day, not to the server's UTC day.
#[tokio::test]
async fn today_follows_the_time_zone_of_the_country_profile() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupzone").await;
    let ctx = h.ctx(&a);
    let mut days = Vec::new();
    // 26 hours apart: never on the same calendar day
    for zone in [
        None,
        Some("Asia/Tehran"),
        Some("Pacific/Kiritimati"),
        Some("Etc/GMT+12"),
    ] {
        let mut value = profile();
        if let Some(z) = zone {
            value["time_zone"] = json!(z);
        }
        h.call(
            &a,
            "sb_setup.settings.save",
            json!({ "section": "profile", "value": value }),
        )
        .await
        .expect("profile");
        let s = h
            .call(&a, "sb_setup.settings.get", json!({}))
            .await
            .expect("settings");
        // without a zone the preset's own applies
        assert_eq!(
            s["profile"]["time_zone"],
            json!(zone.unwrap_or("Asia/Baghdad"))
        );
        days.push(sarbast_posting::clock::today(&ctx).await.expect("today"));
    }
    assert!(days[2] > days[3], "{days:?}");

    let mut value = profile();
    value["time_zone"] = json!("Mars/Olympus");
    let e = h
        .call(
            &a,
            "sb_setup.settings.save",
            json!({ "section": "profile", "value": value }),
        )
        .await
        .expect_err("unknown zone");
    assert_eq!(e.code, "validation", "{e}");
}

#[tokio::test]
async fn manual_backup_file_name_carries_business_date_and_label() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupbackupname").await;
    basic_books(&h.ctx(&a)).await;
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "company", "value": { "name": "Zarnegar Gold", "phone": "" } }),
    )
    .await
    .expect("company");
    let out = h
        .call(
            &a,
            "sb_setup.backup.run",
            json!({ "label": "Before year end" }),
        )
        .await
        .expect("backup");
    let name = out["file_name"].as_str().expect("name");
    assert!(
        name.starts_with("sarbast-backup-zarnegar-gold-")
            && name.ends_with("-before-year-end.ndjson"),
        "{name}"
    );
}

#[tokio::test]
async fn settings_round_trip() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupsettings").await;
    basic_books(&h.ctx(&a)).await;

    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "company", "value": { "name": "Renamed", "phone": "0750" } }),
    )
    .await
    .expect("company");
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "numbering", "value": [{ "doc_type": "sale", "prefix": "SA-", "next": "10", "padding": 4 }] }),
    )
    .await
    .expect("numbering");
    let e = h
        .call(
            &a,
            "sb_setup.settings.save",
            json!({ "section": "numbering", "value": [{ "doc_type": "sale", "prefix": "SA-", "next": 5, "padding": 4 }] }),
        )
        .await
        .expect_err("numbers cannot go back");
    assert_eq!(e.code, "validation", "{e}");
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "backup", "value": { "auto": true, "keep_days": 14 } }),
    )
    .await
    .expect("backup");
    let print = |paper: &str| json!({ "section": "print", "value": { "paper": paper, "copies": 2, "footer_note": "Thank you", "auto_print": true, "lock": "ab12" } });
    h.call(&a, "sb_setup.settings.save", print("80mm"))
        .await
        .expect("print");
    let e = h
        .call(&a, "sb_setup.settings.save", print("B5"))
        .await
        .expect_err("unknown paper");
    assert_eq!(e.code, "validation", "{e}");
    let stored = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings")["print"]
        .clone();
    assert_eq!(stored["paper"], "80mm", "{stored}");
    assert_eq!(stored["copies"], 2, "{stored}");
    assert_eq!(stored["auto_print"], true, "{stored}");
    assert_eq!(stored["show_signatures"], true, "{stored}");
    assert_eq!(stored["auto_print_invoices"], true, "{stored}");
    assert_eq!(stored["auto_print_receipts"], true, "{stored}");
    assert_eq!(stored["footer_note"], "Thank you", "{stored}");
    assert_eq!(stored["lock"], "ab12", "{stored}");
    let clerk = h.member(&a, "clerk", &["ledger.clerk"]).await;
    let user = |active: bool, role: &str| json!({ "section": "user", "value": { "id": clerk.user_id.to_string(), "active": active, "role_id": role } });
    let e = h
        .call(&a, "sb_setup.settings.save", user(true, "admin"))
        .await
        .expect_err("role change");
    assert_eq!(e.code, "not_implemented", "{e}");
    h.call(&a, "sb_setup.settings.save", user(false, "ledger.clerk"))
        .await
        .expect("disable");
    let users = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings")["users"]
        .clone();
    let row = users
        .as_array()
        .and_then(|u| u.iter().find(|u| u["id"] == clerk.user_id.to_string()))
        .expect("clerk row");
    assert_eq!(row["active"], false, "{row}");

    // Access is the full role list; only owners and admins may change it.
    let access = |roles: &[&str]| json!({ "section": "user", "value": { "id": clerk.user_id.to_string(), "active": true, "roles": roles } });
    let manager = h.member(&a, "settings", &["setup.manager"]).await;
    let e = h
        .call(&manager, "sb_setup.settings.save", access(&["admin"]))
        .await
        .expect_err("a settings manager cannot grant roles");
    assert_eq!(e.code, "authz.admin_required", "{e}");
    for refused in [&["owner"][..], &["root"][..]] {
        let e = h
            .call(&a, "sb_setup.settings.save", access(refused))
            .await
            .expect_err("refused role");
        assert_eq!(e.code, "validation", "{e}");
    }
    h.call(
        &a,
        "sb_setup.settings.save",
        access(&["trade.manager", "stock.viewer"]),
    )
    .await
    .expect("roles");
    let users = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings")["users"]
        .clone();
    let row = users
        .as_array()
        .and_then(|u| u.iter().find(|u| u["id"] == clerk.user_id.to_string()))
        .expect("clerk row");
    let mut held: Vec<&str> = row["roles"]
        .as_array()
        .expect("roles")
        .iter()
        .filter_map(|r| r.as_str())
        .collect();
    held.sort_unstable();
    assert_eq!(held, ["stock.viewer", "trade.manager"], "{row}");

    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    assert_eq!(s["company"]["name"], "Renamed");
    assert_eq!(s["company"]["phone"], "0750");
    let sale = s["numbering"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["doc_type"] == "sale")
        .cloned()
        .expect("sale");
    assert_eq!(sale["prefix"], "SA-");
    assert_eq!(sale["next"], "10");
    assert_eq!(sale["padding"], 4);
    assert_eq!(s["backup"]["auto"], true);
    assert_eq!(s["backup"]["keep_days"], 14);
}

#[tokio::test]
async fn company_defaults_are_validated_and_saves_write_only_changes() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupdefaults").await;
    basic_books(&h.ctx(&a)).await;
    let company = |extra: serde_json::Value| {
        let mut c = json!({ "name": "Gold Ltd", "legal_name": "", "tax_id": "", "phone": "", "address": "", "city": "" });
        c.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        json!({ "section": "company", "value": c })
    };
    let get = || h.call(&a, "sb_setup.settings.get", json!({}));

    h.call(
        &a,
        "sb_setup.settings.save",
        company(json!({ "fiscal_year_start": "03-21", "default_cash_box": "Main", "default_doc_currency": "USD" })),
    )
    .await
    .expect("defaults");
    let c = get().await.expect("get")["company"].clone();
    assert_eq!(c["fiscal_year_start"], "03-21");
    assert_eq!(c["default_cash_box"], "Main");
    assert_eq!(c["default_doc_currency"], "USD");

    for bad in [
        json!({ "fiscal_year_start": "13-01" }),
        json!({ "fiscal_year_start": "02-30" }),
        json!({ "default_doc_currency": "U$D" }),
    ] {
        assert!(
            h.call(&a, "sb_setup.settings.save", company(bad))
                .await
                .is_err()
        );
    }

    // an unchanged company save writes nothing: the row version stays
    let before = get().await.expect("get");
    h.call(&a, "sb_setup.settings.save", company(json!({ "fiscal_year_start": "03-21", "default_cash_box": "Main", "default_doc_currency": "USD" })))
        .await
        .expect("same");
    let after = get().await.expect("get");
    assert_eq!(before["company"], after["company"]);
    // a save that leaves the defaults out keeps them
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "company", "value": { "name": "Gold Ltd 2" } }),
    )
    .await
    .expect("name only");
    let c = get().await.expect("get")["company"].clone();
    assert_eq!(c["name"], "Gold Ltd 2");
    assert_eq!(c["default_cash_box"], "Main");
}

#[tokio::test]
async fn currency_rates_are_kept_and_checked() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setuprates").await;
    basic_books(&h.ctx(&a)).await;
    let save = |rows: serde_json::Value| json!({ "section": "rates", "value": rows });

    h.call(
        &a,
        "sb_setup.settings.save",
        save(json!([{ "code": "usd", "rate": "1480.5" }])),
    )
    .await
    .expect("rates");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(s["rates"][0]["code"], "USD");
    assert_eq!(s["rates"][0]["rate"], "1480.5");
    let first_at = s["rates"][0]["at"].as_str().unwrap().to_string();
    assert!(!first_at.is_empty());

    // the same rate keeps its stamp
    h.call(
        &a,
        "sb_setup.settings.save",
        save(json!([{ "code": "USD", "rate": "1480.5" }, { "code": "EUR", "rate": "1600" }])),
    )
    .await
    .expect("two rates");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(s["rates"].as_array().unwrap().len(), 2);
    assert_eq!(s["rates"][0]["at"], first_at.as_str());

    // a rate history: the same currency once per date
    h.call(
        &a,
        "sb_setup.settings.save",
        save(json!([
            { "code": "USD", "rate": "1480.5" },
            { "code": "USD", "rate": "1490", "date": "2026-03-01" },
            { "code": "USD", "rate": "1500", "date": "2026-03-10" }
        ])),
    )
    .await
    .expect("dated rates");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(s["rates"].as_array().unwrap().len(), 3);
    assert_eq!(s["rates"][2]["date"], "2026-03-10");
    assert!(s["rates"][0].get("date").is_none());

    for bad in [
        json!([{ "code": "USD", "rate": "0" }]),
        json!([{ "code": "USD", "rate": "abc" }]),
        json!([{ "code": "", "rate": "1" }]),
        json!([{ "code": "USD", "rate": "1" }, { "code": "usd", "rate": "2" }]),
        json!([{ "code": "USD", "rate": "1", "date": "2026-13-01" }]),
        json!([
            { "code": "USD", "rate": "1", "date": "2026-03-01" },
            { "code": "USD", "rate": "2", "date": "2026-03-01" }
        ]),
        json!("nope"),
    ] {
        let e = h
            .call(&a, "sb_setup.settings.save", save(bad))
            .await
            .expect_err("refused");
        assert_eq!(e.code, "validation", "{e}");
    }
}

#[tokio::test]
async fn desk_dashboard_inbox_and_assistant() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupdesk").await;
    let ctx = h.ctx(&a);
    let books = basic_books(&ctx).await;

    let hello = h
        .call(&a, "sb_setup.system.hello", json!({}))
        .await
        .expect("hello");
    let today = hello["business_date"].as_str().expect("date").to_string();

    h.call(
        &a,
        "sb_ledger.journal.post",
        json!({ "date": today, "memo": "cash sale", "lines": [line(books.account("cash"), 1000, 0), line(books.account("sales"), 0, 1000)] }),
    )
    .await
    .expect("post");

    let party = st::create(
        &ctx,
        "party",
        "party",
        &st::rec(json!({ "code": "C1", "name": "Karwan", "kind": "customer" })),
        &[],
    )
    .await
    .expect("party");
    let party_id = st::id_of(&party).unwrap();
    st::create(
        &ctx,
        "trade",
        "invoice",
        &st::rec(json!({
            "number": "S-000001", "kind": "sale", "party": party_id.to_string(), "date": today,
            "unit": books.iqd.to_string(), "state": "posted", "total_minor": "1000",
        })),
        &["state", "total_minor"],
    )
    .await
    .expect("invoice");
    // a draft invoice for the reminder
    st::create(
        &ctx,
        "trade",
        "invoice",
        &st::rec(json!({
            "number": "S-000002", "kind": "sale", "party": party_id.to_string(), "date": today,
            "unit": books.iqd.to_string(), "total_minor": "5",
        })),
        &["total_minor"],
    )
    .await
    .expect("draft invoice");

    let desk = h
        .call(&a, "sb_setup.home.desk", json!({}))
        .await
        .expect("desk");
    assert_eq!(desk["business_date"], today.as_str());
    assert_eq!(minor(&desk["sales_today"]), "1000");
    assert_eq!(desk["sales_today"]["unit"], "IQD");
    assert_eq!(desk["sales_today_count"], "1");
    assert_eq!(minor(&desk["cash_on_hand"]), "1000");
    assert!(!desk["user_name"].as_str().unwrap().is_empty());
    assert!(!desk["recent"].as_array().unwrap().is_empty());

    let dash = h
        .call(&a, "sb_setup.dashboard.get", json!({}))
        .await
        .expect("dashboard");
    assert_eq!(minor(&dash["revenue_month"]), "1000");
    assert_eq!(minor(&dash["gross_profit"]), "1000");
    assert_eq!(dash["gross_margin_pct"], "100");
    assert_eq!(minor(&dash["cash_and_bank"]), "1000");
    let trend = dash["sales_trend"].as_array().unwrap();
    assert_eq!(trend.len(), 30);
    assert_eq!(trend[29]["date"], today.as_str());
    assert_eq!(minor(&trend[29]["amount"]), "1000");
    assert_eq!(dash["top_customers"][0]["name"], "Karwan");
    assert_eq!(minor(&dash["top_customers"][0]["amount"]), "1000");
    let flow = dash["cash_flow"].as_array().unwrap();
    assert_eq!(flow.len(), 6);
    assert_eq!(minor(&flow[5]["inflow"]), "1000");

    // inbox: the draft reminder appears while drafts wait, and resolving it keeps it away
    let inbox = h
        .call(&a, "sb_setup.inbox.list", json!({}))
        .await
        .expect("inbox");
    assert_eq!(desk["open_documents"], "1");
    let reminder = format!("draft_reminder:{today}");
    {
        assert_eq!(inbox[0]["id"], reminder.as_str());
        assert_eq!(inbox[0]["status"], "open");
        h.call(
            &a,
            "sb_setup.inbox.resolve",
            json!({ "id": reminder, "decision": "done" }),
        )
        .await
        .expect("resolve");
        let again = h
            .call(&a, "sb_setup.inbox.list", json!({}))
            .await
            .expect("inbox again");
        assert_eq!(again[0]["status"], "done");
        let e = h
            .call(
                &a,
                "sb_setup.inbox.resolve",
                json!({ "id": reminder, "decision": "done" }),
            )
            .await
            .expect_err("twice");
        assert_eq!(e.code, "bad_transition", "{e}");
    }
    let e = h
        .call(
            &a,
            "sb_setup.inbox.resolve",
            json!({ "id": "nope", "decision": "done" }),
        )
        .await
        .expect_err("unknown");
    assert_eq!(e.code, "not_found", "{e}");

    // assistant
    let ask = |q: &str| {
        let q = q.to_string();
        let h = &h;
        let a = &a;
        async move {
            h.call(a, "sb_setup.assistant.ask", json!({ "question": q }))
                .await
                .expect("ask")
        }
    };
    let r = ask("فروش امروز چقدر بود؟").await;
    assert_eq!(r["key"], "sales_today");
    assert_eq!(r["params"]["amount"], "1000");
    assert_eq!(r["link"], "/sales");
    let r = ask("How much CASH do we have").await;
    assert_eq!(r["key"], "cash");
    assert_eq!(r["params"]["amount"], "1000");
    let r = ask("who owes us most").await;
    assert_eq!(r["key"], "unknown");
    let r = ask("low stock items").await;
    assert_eq!(r["key"], "low_stock");
    assert_eq!(r["params"]["count"], "0");
    let r = ask("hello there").await;
    assert_eq!(r["key"], "unknown");
    assert_eq!(r["link"], Value::Null);
}

#[tokio::test]
async fn members_without_setup_roles_see_only_the_desk() {
    let Some(h) = harness!() else { return };
    let owner = h.actor("setuppolicy").await;
    basic_books(&h.ctx(&owner)).await;
    let nobody = h.member(&owner, "setupnobody", &["ledger.clerk"]).await;
    h.call(&nobody, "sb_setup.home.desk", json!({}))
        .await
        .expect("desk is open to every member");
    h.call(&nobody, "sb_setup.system.hello", json!({}))
        .await
        .expect("hello is open to every member");
    for cap in [
        "sb_setup.settings.get",
        "sb_setup.dashboard.get",
        "sb_setup.inbox.list",
    ] {
        let e = h
            .call(&nobody, cap, json!({}))
            .await
            .expect_err("forbidden");
        assert_eq!(e.status.as_u16(), 403, "{cap}: {e}");
    }
    let viewer = h.member(&owner, "setupviewer", &["setup.viewer"]).await;
    h.call(&viewer, "sb_setup.settings.get", json!({}))
        .await
        .expect("viewer reads settings");
    let e = h
        .call(
            &viewer,
            "sb_setup.settings.save",
            json!({ "section": "backup", "value": { "keep_days": 5 } }),
        )
        .await
        .expect_err("viewer cannot save");
    assert_eq!(e.status.as_u16(), 403, "{e}");
}

#[tokio::test]
async fn backup_holds_the_records_and_is_recorded() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupbackup").await;
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Backup Co" }, "profile": profile() }),
    )
    .await
    .expect("complete");

    let out = h
        .call(&a, "sb_setup.backup.run", json!({}))
        .await
        .expect("backup");
    let content = out["content"].as_str().expect("content");
    assert!(content.starts_with(r#"{"format":"sotun-backup/1""#));
    assert!(content.contains("Backup Co"));
    assert!(out["rows"].as_u64().is_some_and(|n| n > 0));
    // header and the attachment manifest are not records
    let records = content
        .lines()
        .skip(1)
        .filter(|l| !l.contains("\"_attachment_manifest\""))
        .filter(|l| !l.contains("\"_backup_meta\""))
        .count() as u64;
    assert_eq!(records, out["rows"].as_u64().unwrap_or(0));

    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    assert_eq!(s["backup"]["last_backup"], out["last_backup"]);
}

#[tokio::test]
async fn restore_puts_the_records_back_all_or_nothing() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setuprestore").await;
    let b = h.actor("setuprestoreother").await;
    for (who, name) in [(&a, "Kept Co"), (&b, "Other Co")] {
        h.call(
            who,
            "sb_setup.setup.complete",
            json!({ "company": { "name": name }, "profile": profile() }),
        )
        .await
        .expect("complete");
    }
    let file = h
        .call(&a, "sb_setup.backup.run", json!({}))
        .await
        .expect("backup");
    let content = file["content"].as_str().expect("content");
    let name = async |who| {
        let s = h
            .call(who, "sb_setup.settings.get", json!({}))
            .await
            .expect("settings");
        s["company"]["name"]
            .as_str()
            .unwrap_or_default()
            .to_string()
    };

    // a damaged file changes nothing
    let damaged = format!("{content}{{\"table\":\"nope\",\"row\":{{}}}}\n");
    for bad in ["junk", damaged.as_str()] {
        let e = h
            .call(
                &b,
                "sb_setup.backup.restore",
                json!({ "content": bad, "confirm": "RESTORE" }),
            )
            .await
            .expect_err("refused");
        assert_eq!(e.status.as_u16(), 400, "{e}");
    }
    assert_eq!(name(&b).await, "Other Co");

    // into another workspace, then the same one again
    for who in [&b, &a, &a] {
        let out = h
            .call(
                who,
                "sb_setup.backup.restore",
                json!({ "content": content, "confirm": "RESTORE" }),
            )
            .await
            .expect("restore");
        // everything but the engine's own migration log, which a workspace only reads
        let kept = content
            .lines()
            .skip(1)
            .filter(|l| !l.contains("\"sotun_migrations\""))
            .filter(|l| !l.contains("\"_attachment_manifest\""))
            .filter(|l| !l.contains("\"_backup_meta\""))
            .count();
        assert_eq!(out["rows"].as_u64(), Some(kept as u64));
        assert!(
            out["previous"]
                .as_str()
                .is_some_and(|p| p.contains("setup_company"))
        );
        assert_eq!(name(who).await, "Kept Co");
    }
}

#[tokio::test]
async fn backup_carries_the_files_of_the_records() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupfiles").await;
    let b = h.actor("setupfilesother").await;
    for who in [&a, &b] {
        h.call(
            who,
            "sb_setup.setup.complete",
            json!({ "company": { "name": "Photo Co" }, "profile": profile() }),
        )
        .await
        .expect("complete");
    }
    let photo = h
        .call(
            &a,
            "files.file.upload",
            json!({ "name": "a.png", "content_type": "image/png", "data_base64": "iVBORw0KGgo=" }),
        )
        .await
        .expect("attach");
    h.call(
        &a,
        "party.party.create",
        json!({ "fields": { "code": "P1", "name": "Sara", "kind": "customer", "photo": photo } }),
    )
    .await
    .expect("party");

    let file = h
        .call(&a, "sb_setup.backup.run", json!({}))
        .await
        .expect("backup");
    let content = file["content"].as_str().expect("content");
    assert!(content.contains(r#""table":"_file""#));
    assert!(content.contains("iVBORw0KGgo="));

    h.call(
        &b,
        "sb_setup.backup.restore",
        json!({ "content": content, "confirm": "RESTORE" }),
    )
    .await
    .expect("restore");
    let again = h
        .call(&b, "sb_setup.backup.run", json!({}))
        .await
        .expect("backup again");
    assert!(
        again["content"]
            .as_str()
            .is_some_and(|c| c.contains("iVBORw0KGgo="))
    );
}

#[tokio::test]
async fn automatic_backup_is_written_once_a_day_and_can_be_fetched() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupauto").await;
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Auto Co" }, "profile": profile() }),
    )
    .await
    .expect("complete");

    let off = h
        .call(&a, "sb_setup.backup.auto", json!({}))
        .await
        .expect("off");
    assert_eq!(off["written"], false);
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "backup", "value": { "auto": true, "keep_days": 7 } }),
    )
    .await
    .expect("switch on");
    let first = h
        .call(&a, "sb_setup.backup.auto", json!({}))
        .await
        .expect("first");
    assert_eq!(first["written"], true);
    let second = h
        .call(&a, "sb_setup.backup.auto", json!({}))
        .await
        .expect("second");
    assert_eq!(second["written"], false);

    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    assert_eq!(s["backup"]["files"][0]["name"], first["file_name"]);
    let got = h
        .call(
            &a,
            "sb_setup.backup.get",
            json!({ "name": first["file_name"] }),
        )
        .await
        .expect("get");
    assert!(
        got["content"]
            .as_str()
            .is_some_and(|c| c.contains("Auto Co"))
    );
    h.call(&a, "sb_setup.backup.get", json!({ "name": "../x.ndjson" }))
        .await
        .expect_err("no such backup");
}

#[tokio::test]
async fn password_protected_backup_round_trips_and_refuses_a_wrong_password() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupsealed").await;
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Sealed Co" }, "profile": profile() }),
    )
    .await
    .expect("complete");
    let short = h
        .call(&a, "sb_setup.backup.run", json!({ "password": "short" }))
        .await
        .expect_err("short password");
    assert_eq!(short.status.as_u16(), 400, "{short}");
    let file = h
        .call(
            &a,
            "sb_setup.backup.run",
            json!({ "password": "correct horse" }),
        )
        .await
        .expect("sealed backup");
    assert_eq!(file["sealed"], true);
    assert!(
        file["file_name"]
            .as_str()
            .unwrap_or_default()
            .ends_with(".sealed")
    );
    let content = file["content"].as_str().expect("content");
    assert!(content.starts_with("sotun-seal/1\n") && !content.contains("Sealed Co"));
    for bad in [json!({}), json!({ "password": "wrong horse!" })] {
        let mut input = json!({ "content": content, "confirm": "RESTORE" });
        input["password"] = bad.get("password").cloned().unwrap_or(json!(""));
        let e = h
            .call(&a, "sb_setup.backup.restore", input)
            .await
            .expect_err("refused");
        assert_eq!(e.status.as_u16(), 400, "{e}");
    }
    let done = h
        .call(
            &a,
            "sb_setup.backup.restore",
            json!({ "content": content, "password": "correct horse", "confirm": "RESTORE" }),
        )
        .await
        .expect("restore");
    assert_eq!(done["previous_sealed"], true);
    assert!(
        done["previous"]
            .as_str()
            .unwrap_or_default()
            .starts_with("sotun-seal/1\n")
    );
}

#[tokio::test]
async fn company_column_sets_round_trip() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupcolumns").await;
    basic_books(&h.ctx(&a)).await;
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "columns", "value": { "contacts": ["phone", "city"] } }),
    )
    .await
    .expect("columns");
    let got = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(got["columns"]["contacts"], json!(["phone", "city"]));
    let e = h
        .call(
            &a,
            "sb_setup.settings.save",
            json!({ "section": "columns", "value": { "contacts": "phone" } }),
        )
        .await
        .expect_err("array required");
    assert_eq!(e.code, "validation", "{e}");
}

#[tokio::test]
async fn the_edition_is_chosen_at_setup_and_fixed_after_it() {
    for p in ["inventory", "gold", "general"] {
        let Some(h) = harness!() else { return };
        let a = h.actor(&format!("setupedition{p}")).await;
        h.call(
            &a,
            "sb_setup.setup.complete",
            json!({ "company": { "name": "Edition Co" }, "profile": profile(), "edition_profile": p }),
        )
        .await
        .expect("complete");
        let hello = h
            .call(&a, "sb_setup.system.hello", json!({}))
            .await
            .expect("hello");
        assert_eq!(hello["edition_profile"], p);
        assert_eq!(hello["gold_enabled"], p == "gold");
        let ctx = h.ctx(&a);
        assert_eq!(
            sarbast_posting::modules::require(&ctx, "gold")
                .await
                .is_ok(),
            p == "gold"
        );
        // no switching after setup, through either the edition or the old gold switch
        for change in [
            json!({ "section": "edition", "value": { "profile": "general" } }),
            json!({ "section": "modules", "value": { "gold": p != "gold" } }),
        ] {
            let e = h
                .call(&a, "sb_setup.settings.save", change)
                .await
                .expect_err("edition is fixed");
            assert_eq!(e.code, "validation", "{e}");
        }
        let got = h
            .call(&a, "sb_setup.settings.get", json!({}))
            .await
            .expect("get");
        assert_eq!(got["edition"]["profile"], p);
    }
}

#[tokio::test]
async fn a_company_without_a_chosen_profile_takes_it_from_the_old_gold_flag() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let profile_of = || sarbast_posting::modules::edition_profile(&ctx);
    assert_eq!(profile_of().await.expect("none"), "general");
    st::create(
        &ctx,
        "setup",
        "module_flag",
        &st::rec(json!({ "key": "gold", "enabled": true })),
        &[],
    )
    .await
    .expect("flag");
    assert_eq!(profile_of().await.expect("legacy gold"), "gold");
}

#[tokio::test]
async fn review_marks_are_append_only() {
    let Some(h) = harness!() else { return };
    let a = h.actor("reviewmarks").await;
    basic_books(&h.ctx(&a)).await;
    let mark = |state: &str| json!({ "scope": "party:p1", "ref": "2026-12-15|S-1|100|0", "state": state, "day": "2026-12-15", "note": "" });
    let first = h
        .create(&a, "setup", "review_mark", mark("reviewed"))
        .await
        .expect("a mark is appended");
    let id = first["id"].as_str().expect("id").to_string();
    let version = first["version"].as_i64().unwrap_or(1);
    assert!(
        h.patch(
            &a,
            "setup",
            "review_mark",
            &id,
            version,
            json!({ "state": "cleared" })
        )
        .await
        .is_err(),
        "a mark is never edited"
    );
    assert!(
        h.delete(&a, "setup", "review_mark", &id, version)
            .await
            .is_err(),
        "a mark is never deleted"
    );
    h.create(&a, "setup", "review_mark", mark("flagged"))
        .await
        .expect("a newer mark is appended");
    let rows = h
        .list(&a, "setup", "review_mark", None)
        .await
        .expect("list");
    assert_eq!(rows.len(), 2);
}

/// A workspace with two posted entries, backed up; returns (actor, file content).
async fn books_with_entries(
    h: &sarbast_testkit::Harness,
    tag: &str,
) -> (sarbast_testkit::Actor, String) {
    let a = h.actor(tag).await;
    let books = basic_books(&h.ctx(&a)).await;
    let (cash, sales) = (books.account("cash"), books.account("sales"));
    for (memo, amount) in [("first", 1000), ("second", 2500)] {
        h.call(
            &a,
            "sb_ledger.journal.post",
            json!({ "date": "2026-03-10", "memo": memo, "lines": [line(cash, amount, 0), line(sales, 0, amount)] }),
        )
        .await
        .expect("post");
    }
    let file = h
        .call(&a, "sb_setup.backup.run", json!({}))
        .await
        .expect("backup");
    let content = file["content"].as_str().expect("content").to_string();
    (a, content)
}

#[tokio::test]
async fn backup_round_trips_into_a_new_workspace_with_a_balanced_ledger() {
    let Some(h) = harness!() else { return };
    let (a, content) = books_with_entries(&h, "bkroundtrip").await;
    let b = h.actor("bkroundtripnew").await;
    h.call(
        &b,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Empty Co" }, "profile": profile() }),
    )
    .await
    .expect("complete");

    // the dry run reports counts and writes nothing
    let report = h
        .call(&b, "sb_setup.backup.check", json!({ "content": content }))
        .await
        .expect("check");
    assert_eq!(report["checksum"], "ok");
    assert_eq!(report["target_empty"], true);
    assert_eq!(report["confirm_word"], "RESTORE");
    assert!(report["rows"].as_u64().is_some_and(|n| n > 0));
    assert!(report["tables"]["ledger_journal_entry"].as_u64() == Some(2));
    let s = h
        .call(&b, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    assert_eq!(s["company"]["name"], "Empty Co");

    let done = h
        .call(
            &b,
            "sb_setup.backup.restore",
            json!({ "content": content, "confirm": "RESTORE" }),
        )
        .await
        .expect("restore");
    assert_eq!(done["ledger"]["ok"], true, "{done}");
    assert_eq!(done["ledger"]["entries"], 2);
    assert_eq!(done["ledger"]["unbalanced"], 0);
    assert_eq!(
        done["ledger"]["debit_minor"],
        done["ledger"]["credit_minor"]
    );

    // the copy equals the original: same ledger rows in a second backup of the new workspace
    let again = h
        .call(&b, "sb_setup.backup.run", json!({}))
        .await
        .expect("backup again");
    let rows = |c: &str, t: &str| {
        let mut v: Vec<String> = c
            .lines()
            .filter(|l| l.contains(&format!("\"table\":\"{t}\"")))
            .map(|l| {
                let mut row: Value = serde_json::from_str(l).expect("row");
                row["row"].as_object_mut().map(|o| o.remove("tenant_id"));
                row.to_string()
            })
            .collect();
        v.sort();
        v
    };
    let copy = again["content"].as_str().expect("content");
    for t in [
        "ledger_journal_entry",
        "ledger_journal_line",
        "ledger_account",
    ] {
        assert!(!rows(&content, t).is_empty(), "{t}");
        assert_eq!(rows(&content, t), rows(copy, t), "{t}");
    }
    drop(a);
}

#[tokio::test]
async fn restore_refuses_a_live_workspace_a_missing_word_and_a_changed_file() {
    let Some(h) = harness!() else { return };
    let (a, content) = books_with_entries(&h, "bkguard").await;

    // a workspace holding entries is never overwritten
    let e = h
        .call(
            &a,
            "sb_setup.backup.restore",
            json!({ "content": content, "confirm": "RESTORE" }),
        )
        .await
        .expect_err("not empty");
    assert_eq!(e.status.as_u16(), 400, "{e}");
    let checked = h
        .call(&a, "sb_setup.backup.check", json!({ "content": content }))
        .await
        .expect("check");
    assert_eq!(checked["target_empty"], false);

    let b = h.actor("bkguardnew").await;
    h.call(
        &b,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Guard Co" }, "profile": profile() }),
    )
    .await
    .expect("complete");
    // no typed word, or the wrong one
    for input in [
        json!({ "content": content }),
        json!({ "content": content, "confirm": "restore now" }),
    ] {
        let e = h
            .call(&b, "sb_setup.backup.restore", input)
            .await
            .expect_err("needs the word");
        assert_eq!(e.status.as_u16(), 400, "{e}");
    }

    // a copy cut at a line boundary loses its closing line: it must not restore without opt-in
    let cut = {
        let lines: Vec<&str> = content.lines().collect();
        format!(
            "{}
",
            lines[..lines.len() - 1].join(
                "
"
            )
        )
    };
    assert!(!cut.contains("_backup_meta"));
    let e = h
        .call(
            &b,
            "sb_setup.backup.restore",
            json!({ "content": cut, "confirm": "RESTORE" }),
        )
        .await
        .expect_err("no checksum");
    assert_eq!(
        (e.status.as_u16(), e.code.as_str()),
        (400, "backup.unverified"),
        "{e}"
    );
    let dry = h
        .call(&b, "sb_setup.backup.check", json!({ "content": cut }))
        .await
        .expect("check still reads it");
    assert_eq!(
        (dry["checksum"].as_str(), dry["restorable"].as_bool()),
        (Some("none"), Some(false))
    );

    // a changed value, a dropped row and a changed count are all refused, by the dry run too
    let changed = content.replacen("first", "forged", 1);
    let dropped = content
        .lines()
        .filter(|l| !l.contains("\"memo\": \"second\""))
        .collect::<Vec<_>>()
        .join("\n");
    assert_ne!(changed, content);
    assert!(dropped.lines().count() < content.lines().count());
    for bad in [changed, dropped] {
        for cap in ["sb_setup.backup.check", "sb_setup.backup.restore"] {
            let e = h
                .call(&b, cap, json!({ "content": bad, "confirm": "RESTORE" }))
                .await
                .expect_err("tampered");
            assert_eq!(e.status.as_u16(), 400, "{cap}: {e}");
        }
    }
    let s = h
        .call(&b, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    assert_eq!(s["company"]["name"], "Guard Co");
}

#[tokio::test]
async fn sealed_backup_check_needs_the_right_password() {
    let Some(h) = harness!() else { return };
    let a = h.actor("bksealedcheck").await;
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Seal Co" }, "profile": profile() }),
    )
    .await
    .expect("complete");
    let file = h
        .call(
            &a,
            "sb_setup.backup.run",
            json!({ "password": "correct horse" }),
        )
        .await
        .expect("sealed");
    let content = file["content"].as_str().expect("content");
    for password in [json!(""), json!("wrong horse!")] {
        let e = h
            .call(
                &a,
                "sb_setup.backup.check",
                json!({ "content": content, "password": password }),
            )
            .await
            .expect_err("refused");
        assert_eq!(e.status.as_u16(), 400, "{e}");
    }
    let ok = h
        .call(
            &a,
            "sb_setup.backup.check",
            json!({ "content": content, "password": "correct horse" }),
        )
        .await
        .expect("check");
    assert_eq!(ok["sealed"], true);
    assert_eq!(ok["checksum"], "ok");
}

#[tokio::test]
async fn automatic_backup_keeps_only_the_newest_copies_and_shows_its_status() {
    let Some(h) = harness!() else { return };
    let a = h.actor("bkautokeep").await;
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Keep Co" }, "profile": profile() }),
    )
    .await
    .expect("complete");
    for bad in [
        json!({ "keep_count": 0 }),
        json!({ "keep_count": 101 }),
        json!({ "interval_hours": 0 }),
    ] {
        let mut value = json!({ "auto": true });
        for (k, v) in bad.as_object().expect("object") {
            value[k] = v.clone();
        }
        let e = h
            .call(
                &a,
                "sb_setup.settings.save",
                json!({ "section": "backup", "value": value }),
            )
            .await
            .expect_err("range");
        assert_eq!(e.status.as_u16(), 422, "{e}");
    }
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "backup", "value": { "auto": true, "keep_count": 2, "interval_hours": 6 } }),
    )
    .await
    .expect("save");
    for _ in 0..4 {
        let out = h
            .call(&a, "sb_setup.backup.auto", json!({ "force": true }))
            .await
            .expect("forced");
        assert_eq!(out["written"], true);
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    }
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    assert_eq!(s["backup"]["keep_count"], 2);
    assert_eq!(s["backup"]["interval_hours"], 6);
    assert_eq!(
        s["backup"]["files"].as_array().map(Vec::len),
        Some(2),
        "{s}"
    );
    assert!(s["backup"]["last_auto"].is_string(), "{s}");
}

#[tokio::test]
async fn complete_seeds_the_chosen_chart_once() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupchart").await;
    let coa = json!([
        { "code": "T-1", "name": "Assets", "type": "asset", "is_group": true },
        { "code": "T-11", "name": "Shop stock", "type": "asset", "parent_code": "T-1" },
        { "code": "T-4", "name": "Sales", "type": "income" },
    ]);
    let input = json!({
        "company": { "name": "Chart Co" }, "profile": profile(), "coa": coa,
    });
    h.call(&a, "sb_setup.setup.complete", input.clone())
        .await
        .expect("complete with a chart");
    // the same chart again adds nothing
    h.call(&a, "sb_setup.setup.complete", input)
        .await
        .expect("complete again");
    let chart = h
        .call(&a, "sb_ledger.account.list", json!({}))
        .await
        .expect("chart");
    let rows = chart.as_array().expect("rows");
    let mine: Vec<_> = rows
        .iter()
        .filter(|r| r["code"].as_str().is_some_and(|c| c.starts_with("T-")))
        .collect();
    assert_eq!(mine.len(), 3, "{mine:?}");
    let group = mine.iter().find(|r| r["code"] == "T-1").expect("group");
    let child = mine.iter().find(|r| r["code"] == "T-11").expect("child");
    assert_eq!(child["parent_id"], group["id"]);
}

#[tokio::test]
async fn resolve_many_approves_only_open_approvals_of_one_rule() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupbulk").await;
    let ctx = h.ctx(&a);
    let push = |kind: &'static str, code: &'static str, source: &'static str| {
        let ctx = &ctx;
        async move {
            sarbast_setup::inbox::push(ctx, kind, code, json!({}), None, source)
                .await
                .expect("push")
        }
    };
    push("approval", "bulk_rule_a", "t.bulk:1").await;
    push("approval", "bulk_rule_a", "t.bulk:2").await;
    push("approval", "bulk_rule_b", "t.bulk:3").await;
    push("exception", "bulk_rule_a", "t.bulk:4").await;

    let e = h
        .call(
            &a,
            "sb_setup.inbox.resolve_many",
            json!({ "code": " ", "decision": "done" }),
        )
        .await
        .expect_err("empty code");
    assert_eq!(e.code, "validation", "{e}");

    let r = h
        .call(
            &a,
            "sb_setup.inbox.resolve_many",
            json!({ "code": "bulk_rule_a", "decision": "done" }),
        )
        .await
        .expect("bulk");
    assert_eq!(r["resolved"], 2, "{r}");

    let again = h
        .call(
            &a,
            "sb_setup.inbox.resolve_many",
            json!({ "code": "bulk_rule_a", "decision": "done" }),
        )
        .await
        .expect("bulk again");
    assert_eq!(again["resolved"], 0, "{again}");

    let list = h
        .call(&a, "sb_setup.inbox.list", json!({}))
        .await
        .expect("list");
    let open = |code: &str, kind: &str| {
        list.as_array()
            .expect("array")
            .iter()
            .filter(|i| i["code"] == code && i["kind"] == kind && i["status"] == "open")
            .count()
    };
    assert_eq!(open("bulk_rule_a", "approval"), 0);
    assert_eq!(open("bulk_rule_b", "approval"), 1);
    assert_eq!(open("bulk_rule_a", "exception"), 1);
}

/// A46: a settings save writes only the keys that changed, and each real change leaves an audit row.
#[tokio::test]
async fn settings_save_merges_per_key_and_audits_changes() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupmergeaudit").await;
    basic_books(&h.ctx(&a)).await;
    let save = |v: Value| json!({ "section": "company", "value": v });
    h.call(
        &a,
        "sb_setup.settings.save",
        save(json!({ "name": "Merge Co", "phone": "0750" })),
    )
    .await
    .expect("first");
    let before = h
        .call(&a, "sb_setup.audit.list", json!({ "limit": 200 }))
        .await
        .expect("audit")["items"]
        .as_array()
        .expect("items")
        .len();
    // identical save: no write, so no new audit row
    h.call(
        &a,
        "sb_setup.settings.save",
        save(json!({ "name": "Merge Co", "phone": "0750" })),
    )
    .await
    .expect("same");
    let same = h
        .call(&a, "sb_setup.audit.list", json!({ "limit": 200 }))
        .await
        .expect("audit")["items"]
        .as_array()
        .expect("items")
        .len();
    assert_eq!(same, before, "an unchanged save writes nothing");
    // one changed key: the name stays and one new audit row appears
    h.call(
        &a,
        "sb_setup.settings.save",
        save(json!({ "name": "Merge Co", "phone": "0751" })),
    )
    .await
    .expect("changed");
    let after = h
        .call(&a, "sb_setup.audit.list", json!({ "limit": 200 }))
        .await
        .expect("audit")["items"]
        .as_array()
        .expect("items")
        .len();
    assert_eq!(after, before + 1, "a changed key leaves an audit row");
    let hello = h
        .call(&a, "sb_setup.system.hello", json!({}))
        .await
        .expect("hello");
    assert_eq!(hello["company_name"], "Merge Co");
}

#[tokio::test]
async fn a_device_can_be_signed_out_from_settings() {
    let Some(h) = harness!() else { return };
    let a = h.actor("devices").await;
    let pool = h.pool.clone();
    // an API token has no login session: the device calls need a session token
    let mut tokens = Vec::new();
    for _ in 0..2 {
        let (token, _) = sotun_auth::service::login(
            &pool,
            &a.email,
            sarbast_testkit::PASSWORD,
            None,
            Some("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537".into()),
        )
        .await
        .expect("login");
        tokens.push(token);
    }
    let mut a = a;
    a.token = tokens[0].clone();
    let before = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    let devices = before["devices"].as_array().expect("devices").clone();
    assert_eq!(devices.len(), 2, "{before}");
    let id = devices[0]["id"].as_str().expect("id").to_string();
    h.call(&a, "sb_setup.device.revoke", json!({ "id": id }))
        .await
        .expect("revoke");
    let after = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("settings");
    let left: Vec<&str> = after["devices"]
        .as_array()
        .expect("devices")
        .iter()
        .filter_map(|d| d["id"].as_str())
        .collect();
    assert_eq!(left.len(), 1, "{after}");
    assert!(!left.contains(&id.as_str()));
    let e = h
        .call(&a, "sb_setup.device.revoke", json!({ "id": id }))
        .await
        .expect_err("already signed out");
    assert_eq!(e.status.as_u16(), 404, "{e}");
}

#[tokio::test]
async fn archived_flag_is_kept_in_the_company_settings() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setuparchive").await;
    basic_books(&h.ctx(&a)).await;
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(s["company"]["archived"], false);
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "company", "value": { "name": "Old Co", "archived": true } }),
    )
    .await
    .expect("archive");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(s["company"]["archived"], true);
    // a later save that does not mention the flag leaves it alone
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "company", "value": { "name": "Old Co", "phone": "1" } }),
    )
    .await
    .expect("save");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(s["company"]["archived"], true);
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "company", "value": { "name": "Old Co", "archived": false } }),
    )
    .await
    .expect("restore");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(s["company"]["archived"], false);
}

#[tokio::test]
async fn a_shop_cannot_change_its_base_currency_once_something_is_in_the_books() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setupcurrencylock").await;
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Shop" }, "profile": profile(), "edition_profile": "inventory" }),
    )
    .await
    .expect("complete");
    let mut usd = profile();
    usd["currency"] = json!("USD");
    let change = json!({ "section": "profile", "value": usd });
    // nothing booked yet: the currency is still open
    h.call(&a, "sb_setup.settings.save", change.clone())
        .await
        .expect("before the first entry");
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "profile", "value": profile() }),
    )
    .await
    .expect("back");
    h.call(
        &a,
        "sb_stock.item.create",
        json!({ "name": "Cup", "code": "CUP", "unit": "piece", "cost_minor": "500",
                "price_minor": "900", "opening_qty": "3" }),
    )
    .await
    .expect("opening stock posts an entry");
    let e = h
        .call(&a, "sb_setup.settings.save", change)
        .await
        .expect_err("locked");
    assert_eq!(e.body["errors"][0]["code"], "profile.currency_locked");
    // the other profile fields still save, and the screen is told
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "profile", "value": profile() }),
    )
    .await
    .expect("same currency");
    let got = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(got["profile"]["currency_locked"], true);
}

#[tokio::test]
async fn the_tax_of_an_invoice_can_be_one_rate_or_a_rate_per_line() {
    let Some(h) = harness!() else { return };
    let a = h.actor("setuptaxmode").await;
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Shop" }, "profile": profile(), "edition_profile": "inventory" }),
    )
    .await
    .expect("complete");
    let got = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(got["sales"]["tax_mode"], "line");
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "sales", "value": { "tax_mode": "invoice" } }),
    )
    .await
    .expect("save");
    let got = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .expect("get");
    assert_eq!(got["sales"]["tax_mode"], "invoice");
}

#[tokio::test]
async fn shop_roles_and_the_wider_assistant_stay_in_the_shop_edition() {
    for (edition, shop) in [("gold", false), ("inventory", true)] {
        let Some(h) = harness!() else { return };
        let a = h.actor(&format!("gate{edition}")).await;
        h.call(
            &a,
            "sb_setup.setup.complete",
            json!({ "company": { "name": "Test Co" }, "profile": profile(), "edition_profile": edition }),
        )
        .await
        .expect("complete");
        let got = h
            .call(&a, "sb_setup.settings.get", json!({}))
            .await
            .expect("settings");
        let offered = got["roles"]
            .as_array()
            .expect("roles")
            .iter()
            .any(|r| r["id"] == "shop.seller");
        assert_eq!(offered, shop, "{edition}");
        let clerk = h.member(&a, "clerk", &["ledger.clerk"]).await;
        let seller = json!({ "section": "user", "value": {
            "id": clerk.user_id.to_string(), "active": true, "roles": ["shop.seller"] } });
        let saved = h.call(&a, "sb_setup.settings.save", seller).await;
        assert_eq!(saved.is_ok(), shop, "{edition}");
        let answer = h
            .call(
                &a,
                "sb_setup.assistant.ask",
                json!({ "question": "سود این ماه" }),
            )
            .await
            .expect("ask");
        assert_eq!(answer["key"] == "unknown", !shop, "{edition}: {answer}");
    }
}
