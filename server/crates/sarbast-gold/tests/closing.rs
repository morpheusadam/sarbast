//! Closing: carry balances into opening entries, seal old documents, refuse every write on them
//! (needs the test database).

use sarbast_gold::common::{base_code, key_balance};
use sarbast_posting::{posting, st};
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};
use sotun_kernel::Ctx;

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
    st::id_of(&r).expect("id").to_string()
}

async fn allow_negative_stock(ctx: &Ctx, on: bool) {
    let company = st::list(ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(json!({ "allow_negative_stock": on })),
        &[],
    )
    .await
    .expect("allow_negative_stock");
}

async fn gold_on(ctx: &Ctx) -> String {
    let books = basic_books(ctx).await;
    let acc = make(
        ctx,
        "ledger",
        "account",
        json!({"code": "1290", "name": "Rial till", "type": "asset", "unit": books.iqd.to_string()}),
    )
    .await;
    let cash = make(
        ctx,
        "money",
        "cash_account",
        json!({"code": "T1", "name": "Rial till", "kind": "cash",
               "unit": books.iqd.to_string(), "account": acc}),
    )
    .await;
    make(
        ctx,
        "setup",
        "module_flag",
        json!({"key": "gold", "enabled": true}),
    )
    .await;
    allow_negative_stock(ctx, true).await;
    cash
}

async fn party(ctx: &Ctx, code: &str, kind: &str) -> String {
    make(
        ctx,
        "party",
        "party",
        json!({"code": code, "name": format!("Party {code}"), "kind": kind}),
    )
    .await
}

async fn exec(h: &Harness, a: &Actor, cap: &str, input: Value) -> Value {
    h.exec(a, cap, input)
        .await
        .unwrap_or_else(|e| panic!("{cap}: {e} {:?}", e.errors))
}

async fn err(h: &Harness, cap: &str, input: Value) -> sotun_types::Error {
    h.exec(&h.admin, cap, input)
        .await
        .expect_err("must be refused")
}

async fn bal(ctx: &Ctx, key: &str, unit: &str, party: Option<&str>) -> i128 {
    let p = party.map(|p| p.parse().expect("uuid"));
    key_balance(ctx, key, unit, p).await.expect("balance")
}

fn opts(extra: Value) -> Value {
    let mut o = json!({
        "scope": "all", "cutoff": "2026-03-31", "carry_date": "cutoff_next",
        "carry": {"party_balances": true, "bank_balances": true, "cheques": true,
            "tags": true, "made_goods": true, "melted_misc": true, "silver": true,
            "platinum": true, "coin_stock": true, "coin_account": true, "stones": true},
        "coin_codes": [], "archive_documents": true, "archive_parties_no_carry": false
    });
    for (k, v) in extra.as_object().expect("obj") {
        o[k] = v.clone();
    }
    o
}

async fn voucher(h: &Harness, a: &str, lines: Value) -> Value {
    exec(
        h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "date": "2026-03-05", "lines": lines}),
    )
    .await
}

#[tokio::test]
async fn closing_carries_balances_unchanged_and_seals_documents() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let cash = gold_on(&ctx).await;
    let a = party(&ctx, "CL1", "customer").await;
    let b = party(&ctx, "CL2", "customer").await;
    let base = base_code(&ctx).await.expect("base");
    let v1 = voucher(
        &h,
        &a,
        json!([
            {"kind": "gold_in", "weight": "10", "karat": 18, "wage_minor": "0"},
            {"kind": "sell", "weight": "1", "karat": 18, "rate_minor": "80000"},
            {"kind": "money_in", "amount_minor": "1000", "account_id": cash}
        ]),
    )
    .await;
    voucher(
        &h,
        &b,
        json!([{"kind": "sell", "weight": "2", "karat": 18, "rate_minor": "80000"}]),
    )
    .await;

    let before = (
        bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await,
        bal(&ctx, "gold_party", "XAU-MG", Some(&b)).await,
        bal(&ctx, "gold_stock", "XAU-MG", None).await,
        bal(&ctx, "ar", &base, Some(&a)).await,
        bal(&ctx, "ar", &base, Some(&b)).await,
    );

    let pre = exec(&h, &h.admin, "sb_gold.closing.preview", opts(json!({}))).await;
    assert_eq!(pre["documents"], json!(2));
    assert_eq!(pre["blocked"], json!([]));

    let done = exec(&h, &h.admin, "sb_gold.closing.apply", opts(json!({}))).await;
    assert_eq!(done["number"], json!("CL-0001"));
    let carried = done["carried_lines"].as_i64().expect("carried");
    assert!(carried > 0, "something was carried");

    let after = (
        bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await,
        bal(&ctx, "gold_party", "XAU-MG", Some(&b)).await,
        bal(&ctx, "gold_stock", "XAU-MG", None).await,
        bal(&ctx, "ar", &base, Some(&a)).await,
        bal(&ctx, "ar", &base, Some(&b)).await,
    );
    assert_eq!(before, after, "metal and money balances unchanged");

    // carry entries: balanced per unit, and 2 lines per carried group over all chunks
    let entries = st::list_all(&ctx, "ledger", "journal_entry", None, &[])
        .await
        .expect("entries");
    let closing: Vec<_> = entries
        .iter()
        .filter(|e| st::str_of(e, "source_kind") == Some("gold.closing"))
        .collect();
    assert!(closing.len() >= 2 && closing.len() % 2 == 0);
    assert!(closing.iter().all(|e| st::bool_of(e, "archived")));

    // archived documents refuse every write
    let id = v1["id"].clone();
    let e = err(
        &h,
        "sb_gold.voucher.void",
        json!({"reason": "wrong entry", "id": id}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.closing.archived_readonly");
    let e = err(
        &h,
        "sb_gold.voucher.describe",
        json!({"id": id, "note": "x"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.closing.archived_readonly");
    let ent = closing[0];
    let e = posting::reverse(
        &ctx,
        st::uuid_of(ent, "id").expect("id"),
        "2026-04-02",
        Some("try"),
    )
    .await
    .expect_err("archived entry");
    assert_eq!(e.errors[0].code, "gold.closing.archived_readonly");

    // hidden from the list by default, shown on request
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    assert_eq!(list.as_array().map_or(0, Vec::len), 0);
    let all = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.list",
        json!({"include_archived": true}),
    )
    .await;
    assert_eq!(all.as_array().map_or(0, Vec::len), 2);

    let again = exec(&h, &h.admin, "sb_gold.closing.preview", opts(json!({}))).await;
    assert_eq!(again["documents"], json!(0));
    let rows = exec(&h, &h.admin, "sb_gold.closing.list", json!({})).await;
    assert_eq!(rows.as_array().map_or(0, Vec::len), 1);
}

#[tokio::test]
async fn closing_is_blocked_without_a_cutoff_or_with_open_balances() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let _cash = gold_on(&ctx).await;
    let a = party(&ctx, "CB1", "customer").await;
    voucher(
        &h,
        &a,
        json!([{"kind": "sell", "weight": "1", "karat": 18, "rate_minor": "80000"}]),
    )
    .await;

    let pre = exec(
        &h,
        &h.admin,
        "sb_gold.closing.preview",
        opts(json!({"cutoff": ""})),
    )
    .await;
    assert_eq!(pre["blocked"], json!(["gold.closing.cutoff_required"]));
    let e = err(&h, "sb_gold.closing.apply", opts(json!({"cutoff": ""}))).await;
    assert_eq!(e.errors[0].code, "gold.closing.cutoff_required");

    let no_carry = opts(json!({"archive_parties_no_carry": true}));
    let pre = exec(&h, &h.admin, "sb_gold.closing.preview", no_carry.clone()).await;
    assert_eq!(pre["blocked"], json!(["gold.closing.balance_not_zero"]));
    let e = err(&h, "sb_gold.closing.apply", no_carry).await;
    assert_eq!(e.errors[0].code, "gold.closing.balance_not_zero");
    // nothing was sealed
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    assert_eq!(list.as_array().map_or(0, Vec::len), 1);
}

#[tokio::test]
async fn draft_vouchers_report_their_amounts() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let cash = gold_on(&ctx).await;
    let a = party(&ctx, "DR1", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save_draft",
        json!({"party_id": a, "lines": [
            {"kind": "sell", "weight": "1", "karat": 18, "rate_minor": "80000"},
            {"kind": "money_in", "amount_minor": "1000", "account_id": cash}
        ]}),
    )
    .await;
    let drafts = exec(&h, &h.admin, "sb_gold.voucher.drafts", json!({})).await;
    let amounts = drafts[0]["amounts"].as_array().expect("amounts");
    assert_eq!(amounts.len(), 2);
    assert_eq!(amounts[1], json!("-1000"));
}

/// The lines of a closing's carry-in entry: (account, unit code, memo, signed amount).
async fn carry_in(ctx: &Ctx, number: &str) -> Vec<(String, String, String, i128)> {
    let closings = st::list_all(ctx, "gold", "closing", None, &[])
        .await
        .expect("closings");
    let rec = closings
        .iter()
        .find(|c| st::str_of(c, "number") == Some(number))
        .expect("closing record");
    let entry = st::uuid_of(rec, "opening_entry").expect("opening entry");
    let units: std::collections::HashMap<String, String> =
        st::list_all(ctx, "ledger", "unit", None, &[])
            .await
            .expect("units")
            .iter()
            .map(|u| {
                (
                    st::id_of(u).expect("id").to_string(),
                    st::str_of(u, "code").unwrap_or("").to_string(),
                )
            })
            .collect();
    st::list_all(
        ctx,
        "ledger",
        "journal_line",
        Some(json!({ "entry": entry.to_string() })),
        &[],
    )
    .await
    .expect("lines")
    .iter()
    .map(|l| {
        (
            st::uuid_of(l, "account").expect("account").to_string(),
            units
                .get(&st::uuid_of(l, "unit").expect("unit").to_string())
                .cloned()
                .unwrap_or_default(),
            st::str_of(l, "memo").unwrap_or("").to_string(),
            st::minor_of(l, "debit_minor") - st::minor_of(l, "credit_minor"),
        )
    })
    .collect()
}

async fn account_of(ctx: &Ctx, cash_account: &str) -> String {
    let rec = st::get(
        ctx,
        "money",
        "cash_account",
        cash_account.parse().expect("uuid"),
    )
    .await
    .expect("cash account");
    st::uuid_of(&rec, "account").expect("account").to_string()
}

#[tokio::test]
async fn only_the_chosen_coins_are_carried() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let _cash = gold_on(&ctx).await;
    let mut ids = Vec::new();
    for name in ["Emami", "Azadi"] {
        let c = exec(
            &h,
            &h.admin,
            "sb_gold.coin.save",
            json!({"name": name, "weight": "8.133", "purity": "900", "buy_minor": "500", "sell_minor": "600"}),
        )
        .await;
        exec(
            &h,
            &h.admin,
            "sb_gold.coin.move",
            json!({"side": "opening", "coin_id": c["id"], "qty": 5, "date": "2026-03-05"}),
        )
        .await;
        ids.push(c["id"].as_str().expect("id").to_string());
    }
    let mut units = Vec::new();
    for id in &ids {
        let rec = st::get(&ctx, "gold", "coin", id.parse().expect("uuid"))
            .await
            .expect("coin");
        units.push(st::str_of(&rec, "unit_code").expect("unit").to_string());
    }
    let before = (
        bal(&ctx, "coin_stock", &units[0], None).await,
        bal(&ctx, "coin_stock", &units[1], None).await,
    );
    assert_eq!(before, (5, 5));
    let o = opts(json!({"coin_codes": [ids[0]], "archive_documents": true}));
    let pre = exec(&h, &h.admin, "sb_gold.closing.preview", o.clone()).await;
    assert_eq!(pre["blocked"], json!([]));
    let done = exec(&h, &h.admin, "sb_gold.closing.apply", o).await;
    let lines = carry_in(&ctx, done["number"].as_str().expect("number")).await;
    let coin_units: Vec<&str> = lines
        .iter()
        .filter(|l| l.1 == units[0] || l.1 == units[1])
        .map(|l| l.1.as_str())
        .collect();
    assert!(coin_units.iter().all(|u| *u == units[0]), "only coin one");
    assert_eq!(coin_units.len(), 2, "its stock line and the clearing line");
    assert_eq!(done["carried_lines"], json!(1));
    // balances stay exactly what they were
    assert_eq!(
        (
            bal(&ctx, "coin_stock", &units[0], None).await,
            bal(&ctx, "coin_stock", &units[1], None).await,
        ),
        before
    );
}

#[tokio::test]
async fn every_cash_and_bank_account_is_carried_per_account() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let cash = gold_on(&ctx).await;
    let a = party(&ctx, "CB9", "customer").await;
    voucher(
        &h,
        &a,
        json!([{"kind": "money_in", "amount_minor": "7000", "account_id": cash}]),
    )
    .await;
    let acc = account_of(&ctx, &cash).await;
    let on = exec(&h, &h.admin, "sb_gold.closing.preview", opts(json!({}))).await;
    assert_eq!(on["blocked"], json!([]));
    let done = exec(&h, &h.admin, "sb_gold.closing.apply", opts(json!({}))).await;
    let lines = carry_in(&ctx, done["number"].as_str().expect("number")).await;
    let till: Vec<_> = lines.iter().filter(|l| l.0 == acc).collect();
    assert_eq!(till.len(), 1, "the till has no system key but is carried");
    assert_eq!(till[0].3, 7000);
}

#[tokio::test]
async fn bank_balances_off_leaves_every_cash_account_out() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let cash = gold_on(&ctx).await;
    let a = party(&ctx, "CB8", "customer").await;
    voucher(
        &h,
        &a,
        json!([{"kind": "money_in", "amount_minor": "7000", "account_id": cash}]),
    )
    .await;
    let acc = account_of(&ctx, &cash).await;
    let o = opts(
        json!({"carry": {"party_balances": true, "bank_balances": false, "cheques": true,
            "tags": true, "made_goods": true, "melted_misc": true, "silver": true,
            "platinum": true, "coin_stock": true, "coin_account": true, "stones": true}}),
    );
    let done = exec(&h, &h.admin, "sb_gold.closing.apply", o).await;
    let lines = carry_in(&ctx, done["number"].as_str().expect("number")).await;
    assert!(lines.iter().all(|l| l.0 != acc));
}

async fn carried_kinds(pick: (bool, bool, bool), want: Vec<(&str, i128)>) {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let _cash = gold_on(&ctx).await;
    let supplier = party(&ctx, "SP1", "supplier").await;
    let a = party(&ctx, "SP2", "customer").await;
    // two single tags (3 g and 10 g fine), one batch tag of 5 pieces (4.5 g fine), loose 7.5 g fine
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"party_id": supplier, "rows": [
            {"name": "Ring", "karat": 18, "weight": "4"},
            {"tag": "BR-1", "name": "Bracelet", "karat": 24, "weight": "10"},
            {"tag": "M-1", "name": "Studs", "karat": 18, "weight": "6", "count": 5}
        ]}),
    )
    .await;
    voucher(
        &h,
        &a,
        json!([{"kind": "gold_in", "weight": "10", "karat": 18, "wage_minor": "0"}]),
    )
    .await;
    let stock = bal(&ctx, "gold_stock", "XAU-MG", None).await;
    assert_eq!(stock, 3_000 + 10_000 + 4_500 + 7_500);
    let cutoff = sarbast_gold::common::today(&ctx).await.expect("today");
    let only = |tags: bool, made: bool, melted: bool| {
        opts(
            json!({"cutoff": cutoff, "carry": {"party_balances": false, "bank_balances": false,
            "cheques": false, "tags": tags, "made_goods": made, "melted_misc": melted,
            "silver": false, "platinum": false, "coin_stock": false, "coin_account": false,
            "stones": false}}),
        )
    };
    let amounts = |lines: &[(String, String, String, i128)]| -> Vec<(String, i128)> {
        let mut v: Vec<_> = lines
            .iter()
            .filter(|l| l.1 == "XAU-MG" && !l.2.is_empty() && l.3 > 0)
            .map(|l| (l.2.clone(), l.3))
            .collect();
        v.sort();
        v
    };
    let done = exec(
        &h,
        &h.admin,
        "sb_gold.closing.apply",
        only(pick.0, pick.1, pick.2),
    )
    .await;
    let lines = carry_in(&ctx, done["number"].as_str().expect("number")).await;
    let want: Vec<(String, i128)> = want.into_iter().map(|(m, v)| (m.to_string(), v)).collect();
    assert_eq!(amounts(&lines), want);
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, stock);
}

#[tokio::test]
async fn tags_are_carried_per_karat() {
    carried_kinds(
        (true, false, false),
        vec![("tags 18k", 3_000), ("tags 24k", 10_000)],
    )
    .await;
}

#[tokio::test]
async fn made_goods_and_melted_stock_are_carried_apart() {
    carried_kinds(
        (false, true, true),
        vec![("made goods 18k", 4_500), ("melted and misc", 7_500)],
    )
    .await;
}

#[tokio::test]
async fn parties_with_open_records_cannot_be_archived_without_carry() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let _cash = gold_on(&ctx).await;
    let a = party(&ctx, "OR1", "customer").await;
    let held = exec(
        &h,
        &h.admin,
        "sb_gold.custody.save",
        json!({"kind": "held", "party_id": a, "name": "Ring", "weight": "4.25", "qty": 2}),
    )
    .await;
    let no_carry = opts(json!({"archive_parties_no_carry": true}));
    let pre = exec(&h, &h.admin, "sb_gold.closing.preview", no_carry.clone()).await;
    assert_eq!(pre["blocked"], json!(["gold.closing.balance_not_zero"]));
    exec(
        &h,
        &h.admin,
        "sb_gold.custody.settle",
        json!({"id": held["id"]}),
    )
    .await;
    let pre = exec(&h, &h.admin, "sb_gold.closing.preview", no_carry).await;
    assert_eq!(pre["blocked"], json!([]));
}

#[tokio::test]
async fn archived_drafts_and_documents_refuse_every_write() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let cash = gold_on(&ctx).await;
    let a = party(&ctx, "AR1", "customer").await;
    let d = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save_draft",
        json!({"party_id": a, "lines": [
            {"kind": "money_in", "amount_minor": "1000", "account_id": cash}
        ]}),
    )
    .await;
    let id: uuid::Uuid = d["id"].as_str().expect("id").parse().expect("uuid");
    let cur = st::get(&ctx, "gold", "voucher", id).await.expect("draft");
    st::update(
        &ctx,
        "gold",
        "voucher",
        id,
        st::version_of(&cur),
        &st::rec(json!({"archived": true})),
        &["archived"],
    )
    .await
    .expect("seal");
    for cap in [
        "sb_gold.voucher.post_draft",
        "sb_gold.voucher.discard_draft",
        "sb_gold.voucher.void",
        "sb_gold.voucher.describe",
    ] {
        let input = if cap.ends_with("describe") {
            json!({"id": d["id"], "note": "x"})
        } else {
            json!({"id": d["id"]})
        };
        let e = err(&h, cap, input).await;
        assert_eq!(e.errors[0].code, "gold.closing.archived_readonly", "{cap}");
    }
    // the generic record writes stay closed over HTTP for sealed kinds
    for cap in [
        "gold.voucher.update",
        "gold.voucher.delete",
        "gold.tag_doc.update",
        "gold.tag_doc.delete",
        "ledger.journal_entry.update",
        "ledger.journal_line.update",
    ] {
        h.exec(&h.admin, cap, json!({"id": d["id"]}))
            .await
            .expect_err(cap);
    }
}

#[tokio::test]
async fn a_new_closing_must_cut_off_after_the_last_one() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    let _cash = gold_on(&ctx).await;
    let a = party(&ctx, "CL1", "customer").await;
    voucher(
        &h,
        &a,
        json!([{"kind": "sell", "weight": "1", "karat": 18, "rate_minor": "80000"}]),
    )
    .await;
    exec(&h, &h.admin, "sb_gold.closing.apply", opts(json!({}))).await;

    // same cutoff and an earlier cutoff are both refused, in preview and in apply
    for cutoff in ["2026-03-31", "2026-03-01"] {
        let o = opts(json!({"cutoff": cutoff}));
        let pre = exec(&h, &h.admin, "sb_gold.closing.preview", o.clone()).await;
        assert_eq!(
            pre["blocked"],
            json!(["gold.closing.cutoff_not_after_last"])
        );
        let e = err(&h, "sb_gold.closing.apply", o).await;
        assert_eq!(e.errors[0].code, "gold.closing.cutoff_not_after_last");
    }
    // a later cutoff is accepted
    exec(
        &h,
        &h.admin,
        "sb_gold.closing.apply",
        opts(json!({"cutoff": "2026-06-30"})),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.closing.list", json!({})).await;
    assert_eq!(list.as_array().map_or(0, Vec::len), 2);
}
