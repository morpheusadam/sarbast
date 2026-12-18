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
    let e = err(&h, "sb_gold.voucher.void", json!({"id": id})).await;
    assert_eq!(e.errors[0].code, "gold.closing.archived_readonly");
    let e = err(
        &h,
        "sb_gold.voucher.describe",
        json!({"id": id, "description": "x"}),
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
    let e = err(
        &h,
        "sb_gold.closing.apply",
        opts(json!({"cutoff": ""})),
    )
    .await;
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
