//! Gold area: rates, wholesale, the counter sale (money and metal on the ledger), fixing and the
//! module switch, all posted through `sarbast_posting` (needs the test database).

use sarbast_gold::common::{balance, key_balance, unit_id};
use sarbast_posting::st;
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

async fn gold_on(ctx: &Ctx) {
    basic_books(ctx).await;
    make(
        ctx,
        "setup",
        "module_flag",
        json!({"key": "gold", "enabled": true}),
    )
    .await;
    // most tests sell from an empty drawer; the stock guard has its own tests
    allow_negative_stock(ctx, true).await;
}

/// The company's `allow_negative_stock` setting (PAR-20), the same switch the stock module reads.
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

#[tokio::test]
async fn gold_settings_save_the_scale_option_and_a_new_shop_sets_its_first_rate() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.settings.save",
        json!({"karats": [18, 21], "scale_only_weight": true}),
    )
    .await;
    let got = exec(&h, &h.admin, "sb_gold.settings.get", json!({})).await;
    assert_eq!(got["scale_only_weight"], json!(true));
    // karats with no rate yet are listed at zero, so the first rate can be entered
    let today = exec(&h, &h.admin, "sb_gold.rate.today", json!({})).await;
    let k = today["karats"].as_array().expect("karats");
    assert!(
        k.iter().any(|v| v["karat"] == json!(21)),
        "21k listed before any rate"
    );
    assert!(k.iter().all(|v| v["sell"]["minor"] == json!("0")));
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 21, "buy_minor": "95000", "sell_minor": "100000"}]}),
    )
    .await;
    let today = exec(&h, &h.admin, "sb_gold.rate.today", json!({})).await;
    let k21 = today["karats"]
        .as_array()
        .expect("karats")
        .iter()
        .find(|v| v["karat"] == json!(21))
        .expect("21k")
        .clone();
    assert_eq!(k21["sell"]["minor"], json!("100000"));
}
#[tokio::test]
async fn gold_settings_keep_a_percent_wage_default_and_a_reference_karat() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let before = exec(&h, &h.admin, "sb_gold.settings.get", json!({})).await;
    assert_eq!(before["ref_karat"], json!(21), "21 stays the default");
    exec(
        &h,
        &h.admin,
        "sb_gold.settings.save",
        json!({"karats": [18, 21], "default_wage_mode": "percent", "ref_karat": 18}),
    )
    .await;
    let got = exec(&h, &h.admin, "sb_gold.settings.get", json!({})).await;
    assert_eq!(got["default_wage_mode"], json!("percent"));
    assert_eq!(got["ref_karat"], json!(18));
    // a later save without the field keeps the stored reference karat
    exec(
        &h,
        &h.admin,
        "sb_gold.settings.save",
        json!({"karats": [18, 21]}),
    )
    .await;
    let got = exec(&h, &h.admin, "sb_gold.settings.get", json!({})).await;
    assert_eq!(got["ref_karat"], json!(18));
    let e = err(
        &h,
        "sb_gold.settings.save",
        json!({"karats": [18], "ref_karat": 30}),
    )
    .await;
    assert!(!e.errors.is_empty(), "karat above 24 is refused");
}
#[tokio::test]
async fn rates_set_and_read_back() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [
            {"karat": 21, "buy_minor": "95000", "sell_minor": "100000"},
            {"karat": 18, "buy_minor": "80000", "sell_minor": "86000"}
        ]}),
    )
    .await;
    let today = exec(&h, &h.admin, "sb_gold.rate.today", json!({})).await;
    let k = today["karats"].as_array().expect("karats");
    assert_eq!(k[0]["karat"], json!(21), "sorted by karat, highest first");
    assert_eq!(k[0]["sell"]["minor"], json!("100000"));
    assert_eq!(k[1]["buy"]["minor"], json!("80000"));
    // one mithqal = 4.608 g of 21k at the sell rate
    assert_eq!(today["mithqal_21"]["minor"], json!("460800"));

    let e = err(
        &h,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 21, "buy_minor": "110000", "sell_minor": "100000"}]}),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation");
    assert_eq!(e.errors[0].code, "gold.rate.buy_above_sell");
    assert_eq!(e.errors[0].path, "karats.21");

    // the world ounce price is kept with the day's history row and survives a later save without it
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 21, "buy_minor": "95000", "sell_minor": "100000"}], "ounce_minor": "465025"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 21, "buy_minor": "95000", "sell_minor": "101000"}]}),
    )
    .await;
    let dash = exec(&h, &h.admin, "sb_gold.dashboard.get", json!({})).await;
    let last = dash["rate_history"]
        .as_array()
        .and_then(|a| a.last())
        .expect("history");
    assert_eq!(last["ounce"]["unit"], json!("USD"));
    assert_eq!(last["ounce"]["minor"], json!("465025"));
    assert_eq!(last["sell_21"]["minor"], json!("101000"));
    assert_eq!(last["buy_21"]["minor"], json!("95000"));

    // silver and platinum have their own per-gram rate, saved apart from the karats
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"metals": [{"metal": "silver", "buy_minor": "1100", "sell_minor": "1200"}]}),
    )
    .await;
    let today = exec(&h, &h.admin, "sb_gold.rate.today", json!({})).await;
    let silver = today["metals"]
        .as_array()
        .and_then(|a| a.iter().find(|m| m["metal"] == "silver"))
        .expect("silver rate");
    assert_eq!(silver["sell"]["minor"], json!("1200"));
    assert!(
        today["metals"]
            .as_array()
            .is_some_and(|a| a.iter().all(|m| m["metal"] != "platinum"))
    );
    assert!(today["karats"].as_array().is_some_and(|a| !a.is_empty()));
    let e = err(
        &h,
        "sb_gold.rate.set",
        json!({"metals": [{"metal": "platinum", "buy_minor": "9000", "sell_minor": "8000"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.rate.buy_above_sell");
    assert_eq!(e.errors[0].path, "metals.platinum");
}

/// A2-GOLD-1: the mithqal of the shop's country profile (`mithqal_grams`) is used, not a constant.
/// A 5 g mithqal at a 100 000 per gram sell rate is 500 000; the 4.608 g default stays 460 800.
#[tokio::test]
async fn mithqal_follows_the_country_profile_setting() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    make(
        &ctx,
        "setup",
        "country_profile",
        json!({"code": "krg", "name": "Kurdistan", "data": {"mithqal_grams": "5"}}),
    )
    .await;
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(json!({"country_profile": "krg"})),
        &[],
    )
    .await
    .expect("krg company");
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 21, "buy_minor": "95000", "sell_minor": "100000"}]}),
    )
    .await;
    let today = exec(&h, &h.admin, "sb_gold.rate.today", json!({})).await;
    assert_eq!(today["mithqal_21"]["minor"], json!("500000"));
}

/// A2-GOLD-2: with `allow_negative_stock` off, a gold-out document that takes more fine metal than
/// the stock holds is refused before anything posts; with it on, the same document posts.
#[tokio::test]
async fn gold_out_below_stock_follows_the_allow_negative_stock_setting() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    allow_negative_stock(&ctx, false).await;
    let smith = party(&ctx, "W1", "supplier").await;
    let buyer = party(&ctx, "C1", "customer").await;
    // 10 g of 24k in stock = 10 g fine
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "10", "karat": 24}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 10_000);

    // counter: a 15 g 21k piece is 13.125 g fine
    let tag = make(
        &ctx,
        "gold",
        "tag",
        json!({"tag": "T-1", "name": "Ring", "karat": 21, "weight": "15", "status": "in_stock"}),
    )
    .await;
    let sale = json!({
        "party_id": buyer,
        "lines": [{"tag_id": tag, "rate_minor": "100000", "wage_minor": "0"}],
        "payments": [{"method": "cash", "amount_minor": "1500000"}]
    });
    let e = err(&h, "sb_gold.counter.complete", sale.clone()).await;
    assert_eq!(e.code.as_str(), "validation");
    assert_eq!(e.errors[0].code, "gold.stock.negative");
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 10_000);
    assert_eq!(bal(&ctx, "cash", "IQD", None).await, 0);
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert_eq!(tags[0]["status"], json!("in_stock"));

    // voucher: selling 20 g or giving out 11 g is refused, 10 g (all of it) posts
    for line in [
        json!({"kind": "sell", "weight": "20", "karat": 24, "rate_minor": "80000"}),
        json!({"kind": "gold_out", "weight": "11", "karat": 24, "wage_minor": "0"}),
    ] {
        let e = err(
            &h,
            "sb_gold.voucher.save",
            json!({"party_id": buyer, "lines": [line]}),
        )
        .await;
        assert_eq!(e.errors[0].code, "gold.stock.negative");
    }
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 10_000);
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": buyer, "lines": [
            {"kind": "sell", "weight": "10", "karat": 24, "rate_minor": "80000"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 0);

    // the same counter sale posts once the company allows negative stock
    allow_negative_stock(&ctx, true).await;
    exec(&h, &h.admin, "sb_gold.counter.complete", sale).await;
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, -13_125);
}

/// Exam rows 59/60/128/138: counter money lands on the chosen (or default) real money account,
/// never on a hidden system account; a customer's excess goes to their account.
#[tokio::test]
async fn counter_money_goes_to_real_accounts() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let iqd = unit_id(&ctx, "IQD").await.expect("unit").expect("iqd");
    let ledger_acc = |code: &'static str, name: &'static str| {
        let ctx = &ctx;
        async move {
            make(
                ctx,
                "ledger",
                "account",
                json!({"code": code, "name": name, "type": "asset", "unit": iqd.to_string()}),
            )
            .await
        }
    };
    let till_acc = ledger_acc("1290", "Rial till").await;
    let pos_acc = ledger_acc("1291", "Mellat card reader").await;
    let other_acc = ledger_acc("1292", "Melli bank").await;
    let quiet_acc = ledger_acc("1293", "Spare till").await;
    let boxes = [
        ("C1", "Rial till", "cash", &till_acc),
        ("B1", "Mellat POS", "bank", &pos_acc),
        ("B2", "Melli", "bank", &other_acc),
        ("C2", "Spare till", "cash", &quiet_acc),
    ];
    let mut ids = Vec::new();
    for (code, name, kind, acc) in boxes {
        ids.push(
            make(
                &ctx,
                "money",
                "cash_account",
                json!({"code": code, "name": name, "kind": kind,
                       "unit": iqd.to_string(), "account": acc}),
            )
            .await,
        );
    }
    let buyer = party(&ctx, "C1", "customer").await;
    let tag = |t: &'static str| {
        let ctx = &ctx;
        async move {
            make(
                ctx,
                "gold",
                "tag",
                json!({"tag": t, "name": "Ring", "karat": 24, "weight": "1", "status": "in_stock"}),
            )
            .await
        }
    };
    let acc_bal = |id: &str| {
        let ctx = &ctx;
        let id = id.parse().expect("uuid");
        async move { balance(ctx, id, iqd, None).await.expect("balance") }
    };
    // sale 1: 1,000,000; card to the chosen Melli account, cash to the default till
    let t1 = tag("M-1").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "lines": [{"tag_id": t1, "rate_minor": "1000000"}],
            "payments": [
                {"method": "card", "amount_minor": "600000", "account_id": ids[2]},
                {"method": "cash", "amount_minor": "400000"}
            ]
        }),
    )
    .await;
    assert_eq!(acc_bal(&other_acc).await, 600_000);
    assert_eq!(acc_bal(&till_acc).await, 400_000);
    assert_eq!(bal(&ctx, "bank", "IQD", None).await, 0);
    assert_eq!(bal(&ctx, "cash", "IQD", None).await, 0);
    // sale 2: card on the default reader pays 1,500,000 on a 1,000,000 sale; the customer is
    // chosen, so the 500,000 excess goes to their account (credit), not handed back
    let t2 = tag("M-2").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "party_id": buyer,
            "lines": [{"tag_id": t2, "rate_minor": "1000000"}],
            "payments": [{"method": "card", "amount_minor": "1500000"}]
        }),
    )
    .await;
    assert_eq!(acc_bal(&pos_acc).await, 1_500_000);
    assert_eq!(bal(&ctx, "ar", "IQD", Some(&buyer)).await, -500_000);
    // sale 3: cash 1,200,000 with the customer chosen but `excess: change`: 200,000 handed back
    let t3 = tag("M-3").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "party_id": buyer,
            "excess": "change",
            "lines": [{"tag_id": t3, "rate_minor": "1000000"}],
            "payments": [{"method": "cash", "amount_minor": "1200000"}]
        }),
    )
    .await;
    assert_eq!(acc_bal(&till_acc).await, 1_400_000);
    assert_eq!(bal(&ctx, "ar", "IQD", Some(&buyer)).await, -500_000);
    // the box status lists every box and bank, a quiet one at zero
    let status = exec(&h, &h.admin, "sb_gold.box.status", json!({})).await;
    let rows: Vec<(String, String)> = status["money"]
        .as_array()
        .expect("money rows")
        .iter()
        .map(|r| {
            (
                r["name"].as_str().unwrap_or("").to_string(),
                r["balance"]["minor"].as_str().unwrap_or("").to_string(),
            )
        })
        .collect();
    for (name, minor) in [
        ("Rial till", "1400000"),
        ("Mellat POS", "1500000"),
        ("Melli", "600000"),
        ("Spare till", "0"),
    ] {
        assert!(
            rows.contains(&(name.to_string(), minor.to_string())),
            "{name} {minor} in {rows:?}"
        );
    }
}
#[tokio::test]
async fn counter_sale_silver_line_leaves_silver_stock() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    // 50 g of 925 silver, 2,000 per gram, paid in cash
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "lines": [{"metal": "silver", "fineness": "925", "weight": "50", "rate_minor": "2000", "wage_minor": "0"}],
            "payments": [{"method": "cash", "amount_minor": "100000"}]
        }),
    )
    .await;
    assert_eq!(bal(&ctx, "cash", "IQD", None).await, 100_000);
    assert_eq!(bal(&ctx, "gold_stock", "XAG-MG", None).await, -46_250);
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 0);
    let e = err(
        &h,
        "sb_gold.counter.complete",
        json!({
            "lines": [{"metal": "silver", "weight": "5", "rate_minor": "2000", "wage_minor": "0"}],
            "payments": [{"method": "cash", "amount_minor": "10000"}]
        }),
    )
    .await;
    assert!(format!("{e:?}").contains("fineness"));
}

/// Exam row 65: a counter sale can be back-dated to the shop's own day; a future day is refused.
#[tokio::test]
async fn counter_sale_takes_the_shops_own_day() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let sale = |date: &str| {
        json!({
            "date": date,
            "lines": [{"metal": "silver", "fineness": "925", "weight": "10", "rate_minor": "2000", "wage_minor": "0"}],
            "payments": [{"method": "cash", "amount_minor": "20000"}]
        })
    };
    exec(&h, &h.admin, "sb_gold.counter.complete", sale("2026-03-05")).await;
    let docs = st::list(&ctx, "gold", "sale", None, &[], 10)
        .await
        .expect("sales");
    assert_eq!(st::str_of(&docs[0], "date"), Some("2026-03-05"));
    let e = err(&h, "sb_gold.counter.complete", sale("2099-01-01")).await;
    assert_eq!(e.errors[0].path, "date");
}

#[tokio::test]
async fn counter_sale_posts_money_and_metal() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let smith = party(&ctx, "W1", "supplier").await;
    let buyer = party(&ctx, "C1", "customer").await;

    // 100 g of 18k from the goldsmith: 75 g of fine gold into stock, owed back to him in metal
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "100", "karat": 18}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 75_000);
    assert_eq!(
        bal(&ctx, "gold_party", "XAU-MG", Some(&smith)).await,
        -75_000
    );

    let tag = make(
        &ctx,
        "gold",
        "tag",
        json!({"tag": "T-1", "name": "Ring", "karat": 21, "weight": "10", "status": "in_stock"}),
    )
    .await;
    let sale = exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "party_id": buyer,
            "lines": [{"tag_id": tag, "rate_minor": "100000", "wage_minor": "50000"}],
            "payments": [{"method": "cash", "amount_minor": "1000000"}]
        }),
    )
    .await;
    assert!(sale["number"].as_str().is_some_and(|n| !n.is_empty()));

    // money: 1,000,000 metal + 50,000 wage; cash 1,000,000 and the rest on the buyer's account
    assert_eq!(bal(&ctx, "cash", "IQD", None).await, 1_000_000);
    assert_eq!(bal(&ctx, "ar", "IQD", Some(&buyer)).await, 50_000);
    assert_eq!(bal(&ctx, "gold_sales", "IQD", None).await, -1_000_000);
    assert_eq!(bal(&ctx, "gold_wage", "IQD", None).await, -50_000);
    // metal: 10 g of 21k = 8.75 g fine out of stock
    assert_eq!(
        bal(&ctx, "gold_stock", "XAU-MG", None).await,
        75_000 - 8_750
    );

    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert_eq!(tags[0]["status"], json!("sold"));
    assert!(
        tags[0]["exit_date"].as_str().is_some_and(|d| d.len() == 10),
        "{}",
        tags[0]
    );
    let e = err(
        &h,
        "sb_gold.counter.complete",
        json!({"lines": [{"tag_id": tag, "rate_minor": "100000"}],
               "payments": [{"method": "cash", "amount_minor": "1000000"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.counter.tag_unavailable");

    // short payment without a customer is refused
    let tag2 = make(
        &ctx,
        "gold",
        "tag",
        json!({"tag": "T-2", "name": "Chain", "karat": 18, "weight": "5", "status": "in_stock"}),
    )
    .await;
    let e = err(
        &h,
        "sb_gold.counter.complete",
        json!({"lines": [{"tag_id": tag2, "rate_minor": "86000"}],
               "payments": [{"method": "cash", "amount_minor": "1000"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.counter.underpaid");

    // cash box: 1,000,000 cash; metal profit = -8.75 g fine = -10 g of 21k
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 21, "buy_minor": "95000", "sell_minor": "105000"}]}),
    )
    .await;
    let b = exec(&h, &h.admin, "sb_gold.box.status", json!({})).await;
    assert_eq!(b["money"][0]["balance"]["minor"], json!("1000000"));
    // 1,050,000 less the 950,000 the piece cost at the buy rate of its day
    assert_eq!(b["money_profit"]["minor"], json!("100000"));
    assert_eq!(b["money_net"]["minor"], json!("1050000"));
    assert_eq!(b["gold_profit_21"], json!("-10"));
    // 1,050,000 at 105,000 per gram buys 10 g: the piece was sold at the day's rate
    assert_eq!(b["result_21"], json!("0"));

    let dash = exec(&h, &h.admin, "sb_gold.dashboard.get", json!({})).await;
    assert_eq!(dash["sold_today_amount"]["minor"], json!("1050000"));
    let profit = exec(&h, &h.admin, "sb_gold.report.tag_profit", json!({})).await;
    assert_eq!(profit["rows"].as_array().map(Vec::len), Some(1));
    assert_eq!(profit["rows"][0]["tag"], json!("T-1"));
    assert_eq!(profit["totals"]["weight"], json!("10"));
    assert_eq!(profit["totals"]["metal"]["minor"], json!("1000000"));
    assert_eq!(profit["totals"]["margin"]["minor"], json!("50000"));
    assert_eq!(profit["totals"]["cost"]["minor"], json!("0"));
    assert_eq!(profit["totals"]["net"]["minor"], json!("50000"));

    let rep = exec(&h, &h.admin, "sb_gold.report.stock_by_karat", json!({})).await;
    assert_eq!(
        rep["rows"].as_array().map(Vec::len),
        Some(2),
        "the 18k chain plus the loose-gold row (ledger gold with no tag)"
    );
    assert_eq!(rep["rows"][1]["item"], json!("Loose 21k"));
}

#[tokio::test]
async fn new_supplier_appears_in_wholesale_list_after_first_tx() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let sup = party(&ctx, "W9", "supplier").await;
    let before = exec(&h, &h.admin, "sb_gold.wholesale.list", json!({})).await;
    assert!(
        before
            .as_array()
            .unwrap()
            .iter()
            .all(|w| w["id"] != json!(sup))
    );
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": sup, "direction": "issue", "weight": "10", "karat": 21, "wage_minor": "5000"}),
    )
    .await;
    let after = exec(&h, &h.admin, "sb_gold.wholesale.list", json!({})).await;
    let row = after
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["id"] == json!(sup))
        .cloned();
    assert_eq!(row.map(|r| r["gold_21"].clone()), Some(json!("10")));
}
#[tokio::test]
async fn fixing_in_the_party_karat_is_dated() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let smith = party(&ctx, "W3", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "100", "karat": 18,
               "wage_minor": "0"}),
    )
    .await;
    // 10 g of 18k (7.5 g fine) at 100,000 a gram of 18k: exactly 1,000,000, no 21k rounding drift
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "grams_21": "10", "karat": 18, "rate_minor": "100000",
               "date": "2026-01-05"}),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "IQD", Some(&smith)).await, -1_000_000);
    assert_eq!(
        bal(&ctx, "gold_party", "XAU-MG", Some(&smith)).await,
        -75_000 + 7_500
    );
    let book = exec(&h, &h.admin, "sb_gold.fixing.book", json!({})).await;
    let hit = book["fixings"]
        .as_array()
        .and_then(|a| a.iter().find(|f| f["party_name"] == json!("Party W3")))
        .cloned();
    assert_eq!(hit.map(|f| f["date"].clone()), Some(json!("2026-01-05")));
}

#[tokio::test]
async fn fixing_turns_open_metal_into_money() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let smith = party(&ctx, "W2", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "100", "karat": 18,
               "wage_minor": "20000"}),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "IQD", Some(&smith)).await, -20_000);

    // fix 10 g of 21k (8.75 g fine) at 90,000 a gram: we owe him 900,000 more in money
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "grams_21": "10", "rate_minor": "90000"}),
    )
    .await;
    assert_eq!(
        bal(&ctx, "gold_party", "XAU-MG", Some(&smith)).await,
        -75_000 + 8_750
    );
    assert_eq!(bal(&ctx, "ap", "IQD", Some(&smith)).await, -920_000);

    let pb = exec(
        &h,
        &h.admin,
        "sb_gold.party.balance",
        json!({"party_id": smith}),
    )
    .await;
    assert_eq!(pb[0]["karat"], json!(21));
    assert_eq!(pb[0]["weight"], json!("-75.714"));
    let all = exec(&h, &h.admin, "sb_gold.party.balances", json!({})).await;
    let row = all
        .as_array()
        .and_then(|a| a.iter().find(|r| r["party_id"] == json!(smith)))
        .cloned();
    assert_eq!(row.map(|r| r["weight"].clone()), Some(json!("-75.714")));

    let book = exec(&h, &h.admin, "sb_gold.fixing.book", json!({})).await;
    assert_eq!(book["fixings"].as_array().map(Vec::len), Some(1));
    assert_eq!(book["unfixed"][0]["party_name"], json!("Party W2"));
    let list = exec(&h, &h.admin, "sb_gold.wholesale.list", json!({})).await;
    assert_eq!(list[0]["gold_21"], json!("-75.714"));

    let other = party(&ctx, "C9", "customer").await;
    let e = err(
        &h,
        "sb_gold.fixing.create",
        json!({"party_id": other, "grams_21": "1", "rate_minor": "90000"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.fixing.party_required");
    // a malformed rate is a field error, not a silent zero (G-B12)
    let e = err(
        &h,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "grams_21": "1", "rate_minor": "12x"}),
    )
    .await;
    assert_eq!(e.errors[0].path, "rate_minor", "{e}");
    let e = err(
        &h,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "grams_21": "500", "rate_minor": "90000"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.fixing.above_balance");
}

/// F44: a fixing told in dollars settles in dollars: the party leg is in USD with the base value on
/// it, the agreed amount stays exact and the rate is only the rounded per-gram view of it.
#[tokio::test]
async fn fixing_can_be_told_in_dollars_by_amount() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    if unit_id(&ctx, "USD").await.expect("unit").is_none() {
        make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await;
    }
    let smith = party(&ctx, "FX1", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "100", "karat": 21,
               "wage_minor": "0"}),
    )
    .await;
    // 3 g fixed for exactly 1,000.00 USD (a rate of 333.33 a gram would drift): the amount drives
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "grams_21": "3", "unit": "USD", "amount_minor": "100000",
               "base_minor": "1500000000", "date": "2026-01-05"}),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "USD", Some(&smith)).await, -100_000);
    assert_eq!(bal(&ctx, "ap", "IQD", Some(&smith)).await, 0);
    let book = exec(&h, &h.admin, "sb_gold.fixing.book", json!({})).await;
    let f = &book["fixings"][0];
    assert_eq!(f["amount"], json!({"unit": "USD", "minor": "100000"}));
    assert_eq!(f["rate"], json!({"unit": "USD", "minor": "33333"}));
    // G-B19: the balances report keeps the dollars in their own column pair, never mixed into base money
    let rep = exec(&h, &h.admin, "sb_gold.report.party_balances", json!({})).await;
    let cols: Vec<&str> = rep["columns"]
        .as_array()
        .expect("columns")
        .iter()
        .filter_map(|c| c["key"].as_str())
        .collect();
    assert!(
        cols.contains(&"money_USD") && cols.contains(&"money_USD_side"),
        "{cols:?}"
    );
    let row = rep["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .find(|r| r["party"] == json!("Party FX1"))
        .expect("FX1 row");
    assert_eq!(row["money_USD"], json!({"unit": "USD", "minor": "100000"}));
    assert_eq!(row["money_USD_side"], json!("we_owe"));
    // a dollar deal without any base value or rate is refused, never booked 1:1
    let e = err(
        &h,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "grams_21": "1", "unit": "USD", "amount_minor": "5000",
               "date": "2026-01-06"}),
    )
    .await;
    assert_eq!(e.code, "rate_missing", "{e}");
}

/// G-A21/26/36/37/41: a voucher buy/sell line can be priced in a foreign currency; the rate and its
/// source ride on the line, an unknown source is refused, and a stale table rate needs `accept_stale`.
#[tokio::test]
async fn voucher_buy_priced_in_dollars_takes_rate_source_and_the_stale_check() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    if unit_id(&ctx, "USD").await.expect("unit").is_none() {
        make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await;
    }
    let smith = party(&ctx, "VF1", "supplier").await;
    // typed rate + source: 1,000.00 USD owed in dollars
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": smith, "date": "2026-03-20", "lines": [
            {"kind": "buy", "weight": "100", "karat": 21, "unit": "USD",
             "amount_minor": "100000", "rate": "1500", "rate_source": "manual"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "USD", Some(&smith)).await, -100_000);
    // an unknown source is refused, never guessed
    let e = err(
        &h,
        "sb_gold.voucher.save",
        json!({"party_id": smith, "date": "2026-03-20", "lines": [
            {"kind": "buy", "weight": "1", "karat": 21, "unit": "USD",
             "amount_minor": "1000", "rate": "1500", "rate_source": "guess"}
        ]}),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation", "{e}");
    // a table rate older than the company limit is refused until the clerk accepts it
    exec(
        &h,
        &h.admin,
        "sb_money.rate.set",
        json!({"code": "USD", "rate": "1300", "date": "2026-03-01"}),
    )
    .await;
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(json!({ "rate_stale_days": "2" })),
        &[],
    )
    .await
    .expect("rate_stale_days");
    let line = |extra: Value| {
        let mut l = json!({"kind": "buy", "weight": "10", "karat": 21, "unit": "USD", "amount_minor": "5000"});
        l.as_object_mut()
            .expect("line")
            .extend(extra.as_object().expect("extra").clone());
        json!({"party_id": smith, "date": "2026-03-20", "lines": [l]})
    };
    let e = err(&h, "sb_gold.voucher.save", line(json!({}))).await;
    assert_eq!(e.code.as_str(), "rate_stale", "{e}");
    assert_eq!(e.status, 409);
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        line(json!({"accept_stale": true})),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "USD", Some(&smith)).await, -105_000);
}

/// G-A26/36/37: fixing, wholesale wage and a forward deal can all be told in a foreign currency;
/// `fx_rate` + `rate_source` ride on the document, an unknown source is refused and a stale table
/// rate needs `accept_stale`.
#[tokio::test]
async fn fixing_wholesale_and_commitment_take_unit_rate_source_and_stale_check() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    if unit_id(&ctx, "USD").await.expect("unit").is_none() {
        make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await;
    }
    let smith = party(&ctx, "FW1", "supplier").await;
    // wholesale receive with the wage in dollars at a typed rate
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "100", "karat": 21,
               "wage_minor": "5000", "unit": "USD", "fx_rate": "1500", "rate_source": "manual"}),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "USD", Some(&smith)).await, -5_000);
    assert_eq!(bal(&ctx, "ap", "IQD", Some(&smith)).await, 0);
    let e = err(
        &h,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "1", "karat": 21,
               "wage_minor": "100", "unit": "USD", "fx_rate": "1500", "rate_source": "guess"}),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation", "{e}");
    // fixing with a typed rate and source
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "grams_21": "3", "unit": "USD", "amount_minor": "100000",
               "fx_rate": "1500", "rate_source": "manual", "date": "2026-02-05"}),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "USD", Some(&smith)).await, -105_000);
    let e = err(
        &h,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "grams_21": "1", "unit": "USD", "amount_minor": "1000",
               "fx_rate": "1500", "rate_source": "guess", "date": "2026-02-05"}),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation", "{e}");
    // a stale table rate is refused until accepted: fixing, wholesale and commitment alike
    exec(
        &h,
        &h.admin,
        "sb_money.rate.set",
        json!({"code": "USD", "rate": "1300", "date": "2026-02-01"}),
    )
    .await;
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(json!({ "rate_stale_days": "2" })),
        &[],
    )
    .await
    .expect("rate_stale_days");
    let fixing = |extra: Value| {
        let mut v = json!({"party_id": smith, "grams_21": "1", "unit": "USD",
                           "amount_minor": "2000", "date": "2026-05-01"});
        v.as_object_mut()
            .expect("v")
            .extend(extra.as_object().expect("extra").clone());
        v
    };
    let e = err(&h, "sb_gold.fixing.create", fixing(json!({}))).await;
    assert_eq!(e.code.as_str(), "rate_stale", "{e}");
    assert_eq!(e.status, 409);
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        fixing(json!({"accept_stale": true})),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "USD", Some(&smith)).await, -107_000);
    let wholesale = |extra: Value| {
        let mut v = json!({"party_id": smith, "direction": "receive", "weight": "1", "karat": 21,
                           "wage_minor": "300", "unit": "USD", "date": "2026-05-01"});
        v.as_object_mut()
            .expect("v")
            .extend(extra.as_object().expect("extra").clone());
        v
    };
    let e = err(&h, "sb_gold.wholesale.tx", wholesale(json!({}))).await;
    assert_eq!(e.code.as_str(), "rate_stale", "{e}");
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        wholesale(json!({"accept_stale": true})),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "USD", Some(&smith)).await, -107_300);
    // forward deal priced in dollars: its own unit, frozen rate + source and base value
    let deal = |extra: Value| {
        let mut v = json!({"direction": "buy", "party_id": smith, "weight": "10", "karat": 21,
                           "rate_minor": "150000", "unit": "USD", "due_date": "2026-06-01",
                           "date": "2026-05-01"});
        v.as_object_mut()
            .expect("v")
            .extend(extra.as_object().expect("extra").clone());
        v
    };
    let e = err(&h, "sb_gold.commitment.save", deal(json!({}))).await;
    assert_eq!(e.code.as_str(), "rate_stale", "{e}");
    let e = err(
        &h,
        "sb_gold.commitment.save",
        deal(json!({"fx_rate": "1500", "rate_source": "guess"})),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation", "{e}");
    exec(
        &h,
        &h.admin,
        "sb_gold.commitment.save",
        deal(json!({"fx_rate": "1500", "rate_source": "manual"})),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.commitment.list", json!({})).await;
    let c = list
        .as_array()
        .expect("list")
        .iter()
        .find(|c| c["party_id"] == json!(smith))
        .expect("the deal")
        .clone();
    assert_eq!(c["rate"], json!({"unit": "USD", "minor": "150000"}));
    assert_eq!(c["amount"]["unit"], json!("USD"));
    assert_eq!(c["rate_source"], json!("manual"));
    assert_eq!(c["base_amount"]["unit"], json!("IQD"));
    assert_ne!(c["base_amount"]["minor"], c["amount"]["minor"]);
    // the open-deal report totals in the base unit
    let rep = exec(&h, &h.admin, "sb_gold.commitment.report", json!({})).await;
    assert_eq!(rep["groups"][0]["amount"]["unit"], json!("IQD"));
}

/// Eqtesad FAM-7 (SB-67): a voucher key the server does not read is refused with its path, never
/// dropped from the posted document; a known key still posts.
#[tokio::test]
async fn voucher_refuses_unknown_fields() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let buyer = party(&ctx, "C-STRICT", "customer").await;
    let line = json!({"kind": "gold_in", "weight": "1", "karat": 24, "bogus_field": "x"});
    let e = err(
        &h,
        "sb_gold.voucher.save",
        json!({"party_id": buyer, "lines": [line]}),
    )
    .await;
    assert_eq!(e.code, "validation", "{e}");
    assert_eq!(e.errors[0].path, "lines.0.bogus_field");
    let e = err(
        &h,
        "sb_gold.voucher.save",
        json!({"party_id": buyer, "lines": [{"kind": "gold_in", "weight": "1", "karat": 24}],
               "typo_header": 1}),
    )
    .await;
    assert_eq!(e.errors[0].path, "typo_header");
    // the draft path is strict too
    let e = err(
        &h,
        "sb_gold.voucher.save_draft",
        json!({"party_id": buyer, "lines": [{"kind": "gold_in", "weight": "1", "karat": 24, "x": 1}]}),
    )
    .await;
    assert_eq!(e.errors[0].path, "lines.0.x");
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": buyer, "lines": [{"kind": "gold_in", "weight": "1", "karat": 24}]}),
    )
    .await;
}

#[tokio::test]
async fn flag_off_hides_gold() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    basic_books(&ctx).await;
    for cap in [
        "sb_gold.dashboard.get",
        "sb_gold.rate.today",
        "sb_gold.counter.complete",
    ] {
        let e = err(&h, cap, json!({})).await;
        assert_eq!(e.code.as_str(), "module_disabled", "{cap}");
    }
    // the ping still answers so the glue can see the area is loaded
    exec(&h, &h.admin, "sb_gold.health.ping", json!({})).await;
}

#[tokio::test]
async fn tag_intake_and_correction_move_metal() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let supplier = party(&ctx, "S1", "supplier").await;
    let res = exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"party_id": supplier, "rows": [
            {"name": "Ring", "karat": 18, "weight": "4", "wage_mode": "per_gram", "wage_minor": "5000"},
            {"tag": "BR-1", "name": "Bracelet", "karat": 24, "weight": "10"}
        ]}),
    )
    .await;
    assert_eq!(res["tags"], json!(["T-00001", "BR-1"]));
    // 4 g of 18k = 3 g fine, plus 10 g fine
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 13_000);
    assert_eq!(
        bal(&ctx, "gold_party", "XAU-MG", Some(&supplier)).await,
        -13_000
    );

    let e = err(
        &h,
        "sb_gold.tag.intake",
        json!({"rows": [{"tag": "BR-1", "name": "Again", "karat": 18, "weight": "1"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.tag.duplicate");

    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let ring = tags
        .as_array()
        .expect("tags")
        .iter()
        .find(|t| t["tag"] == json!("T-00001"))
        .expect("ring");
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.update",
        json!({"id": ring["id"], "name": "Ring", "karat": 18, "weight": "2"}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 11_500);
    // the correction goes back to the supplier, not to profit and loss
    assert_eq!(
        bal(&ctx, "gold_party", "XAU-MG", Some(&supplier)).await,
        -11_500
    );
    assert_eq!(bal(&ctx, "gold_cost_of_sales", "XAU-MG", None).await, 0);

    // the descriptive fields are kept and listed; an unknown kind is refused
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.update",
        json!({"id": ring["id"], "name": "Ring", "karat": 18, "weight": "2", "kind": "stones",
            "colour": "Rose", "size": "17", "showcase": "Front", "maker": "Aras"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let row = list
        .as_array()
        .expect("tags")
        .iter()
        .find(|t| t["id"] == ring["id"])
        .expect("ring");
    for (field, value) in [
        ("kind", "stones"),
        ("colour", "Rose"),
        ("size", "17"),
        ("showcase", "Front"),
        ("maker", "Aras"),
    ] {
        assert_eq!(row[field], json!(value), "{field}");
    }
    let e = err(
        &h,
        "sb_gold.tag.update",
        json!({"id": ring["id"], "name": "Ring", "karat": 18, "weight": "2", "kind": "other"}),
    )
    .await;
    assert_eq!(e.errors[0].path, "kind");

    // an RFID chip is stored upper case and survives a correction; an empty value unties it
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.set_rfid",
        json!({"id": ring["id"], "rfid": " e2801 "}),
    )
    .await;
    let rfid_of = |list: Value| {
        list.as_array()
            .expect("tags")
            .iter()
            .find(|t| t["id"] == ring["id"])
            .expect("ring")["rfid"]
            .clone()
    };
    let list = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert_eq!(rfid_of(list), json!("E2801"));
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.set_rfid",
        json!({"id": ring["id"], "rfid": ""}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert_eq!(rfid_of(list), Value::Null);

    // the picture of a piece survives a later correction
    let photo = json!({"name": "r.png", "content_type": "image/png",
        "data_base64": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="});
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.set_photo",
        json!({"id": ring["id"], "photo": photo}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.update",
        json!({"id": ring["id"], "name": "Ring", "karat": 18, "weight": "2"}),
    )
    .await;
    let got = exec(&h, &h.admin, "sb_gold.tag.photo", json!({"id": ring["id"]})).await;
    assert!(
        got["data_url"]
            .as_str()
            .expect("url")
            .starts_with("data:image/png;base64,")
    );
}

#[tokio::test]
async fn voucher_takes_off_tare_and_weight_discount_and_reads_an_assayed_fineness() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "V1", "customer").await;

    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [
            {"kind": "gold_in", "weight": "10", "tare": "2", "fineness": "750", "assay_ref": "L-1", "wage_minor": "0"},
            {"kind": "sell", "weight": "3", "tare": "1", "karat": 18, "discount_weight": "0.5", "rate_minor": "80000"}
        ]}),
    )
    .await;
    // 8 g at 750 in (6 g fine); 2 g of 18k sold (1.5 g fine), 1.5 g charged
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, -6_000);
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 6_000 - 1_500);
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    assert_eq!(bal(&ctx, "ar", &base, Some(&a)).await, 120_000);

    for (line, code) in [
        (
            json!({"kind": "gold_in", "weight": "1", "tare": "1", "karat": 18, "wage_minor": "0"}),
            "gold.voucher.tare",
        ),
        (
            json!({"kind": "sell", "weight": "1", "karat": 18, "discount_weight": "1", "rate_minor": "80000"}),
            "gold.voucher.discount_weight",
        ),
    ] {
        let e = err(
            &h,
            "sb_gold.voucher.save",
            json!({"party_id": a, "lines": [line]}),
        )
        .await;
        assert_eq!(e.errors[0].code, code);
    }
}

#[tokio::test]
async fn a_typed_total_is_posted_exactly_and_the_rate_is_derived() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "T1", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [
            {"kind": "buy", "weight": "1326.667", "karat": 21, "amount_minor": "364364917020"}
        ]}),
    )
    .await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    let money = bal(&ctx, "ar", &base, Some(&a)).await + bal(&ctx, "ap", &base, Some(&a)).await;
    assert_eq!(money.abs(), 364_364_917_020);
    // a total and a rate that disagree: the total wins
    let b = party(&ctx, "T2", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": b, "lines": [
            {"kind": "sell", "weight": "10", "karat": 21, "rate_minor": "1", "amount_minor": "777"}
        ]}),
    )
    .await;
    let m = bal(&ctx, "ar", &base, Some(&b)).await + bal(&ctx, "ap", &base, Some(&b)).await;
    assert_eq!(m.abs(), 777);
}

#[tokio::test]
async fn voucher_list_shows_traded_weights_and_foreign_money_and_melted_profit_uses_base() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "L1", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [
            {"kind": "buy", "weight": "10", "karat": 24, "unit": "USD", "amount_minor": "1000", "base_minor": "150000"},
            {"kind": "sell", "weight": "4", "karat": 24, "rate_minor": "20000"}
        ]}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    let row = list["rows"]
        .as_array()
        .or_else(|| list.as_array())
        .and_then(|r| r.first())
        .expect("one voucher")
        .clone();
    assert_eq!(row["weight_in"], json!("10"));
    assert_eq!(row["weight_out"], json!("4"));
    let by = row["by_unit"].as_array().expect("by_unit");
    assert_eq!(by.len(), 1);
    assert_eq!(by[0]["unit"], json!("USD"));
    assert_eq!(by[0]["minor"], json!("-1000"));
    // sold 4 g at an average cost of 150000 / 10 g: cost 60000, not 4 * (1000 / 10)
    let mp = exec(&h, &h.admin, "sb_gold.report.melted_profit", json!({})).await;
    assert_eq!(mp["totals"]["cost"]["minor"], json!("60000"));
    assert_eq!(mp["totals"]["profit"]["minor"], json!("20000"));
}

#[tokio::test]
async fn voucher_posts_weight_money_transfer_and_voids() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "V1", "customer").await;
    let b = party(&ctx, "V2", "supplier").await;

    let saved = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [
            {"kind": "gold_in", "weight": "10", "karat": 18, "wage_minor": "0"},
            {"kind": "gold_out", "weight": "2", "karat": 18, "wage_minor": "500", "third_party_id": b},
            {"kind": "sell", "weight": "1", "karat": 18, "rate_minor": "80000"},
            {"kind": "buy", "weight": "4", "karat": 18, "rate_minor": "70000"},
            {"kind": "money_in", "amount_minor": "1000", "third_party_id": b},
            {"kind": "note", "note": "ring left for repair"}
        ]}),
    )
    .await;
    // metal: -7.5 g in, +1.5 g out through b; money: +500 wage, +80000 sold, -280000 bought, -1000
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, -6_000);
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&b)).await, -1_500);
    assert_eq!(
        bal(&ctx, "gold_stock", "XAU-MG", None).await,
        7_500 - 750 + 3_000
    );
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    let money = bal(&ctx, "ar", &base, Some(&a)).await + bal(&ctx, "ap", &base, Some(&a)).await;
    assert_eq!(money, -200_500);
    let mt = exec(&h, &h.admin, "sb_gold.report.made_turnover", json!({})).await;
    assert!(mt["totals"]["pieces"].is_string());
    assert!(mt["totals"]["in_stock"].is_string());
    let ms = exec(&h, &h.admin, "sb_gold.report.made_stones", json!({})).await;
    assert!(ms["totals"]["pieces"].is_string());
    let mp = exec(&h, &h.admin, "sb_gold.report.melted_profit", json!({})).await;
    assert_eq!(mp["totals"]["cost"]["minor"], json!("70000"));
    assert_eq!(mp["totals"]["profit"]["minor"], json!("10000"));
    let acc = exec(
        &h,
        &h.admin,
        "sb_gold.party.account",
        json!({"party_id": a}),
    )
    .await;
    assert_eq!(acc["money"]["minor"], json!("-200500"));

    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.void",
        json!({"reason": "wrong entry", "id": saved["id"]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, 0);
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 0);
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    assert_eq!(list[0]["void"], json!(true));

    let only_note = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [{"kind": "note", "note": "call tomorrow"}]}),
    )
    .await;
    assert!(only_note["number"].as_str().is_some());
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.describe",
        json!({"id": only_note["id"], "note": "called, comes Monday"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    let described = list
        .as_array()
        .expect("list")
        .iter()
        .find(|v| v["id"] == only_note["id"])
        .expect("the note voucher");
    assert_eq!(described["note"], json!("called, comes Monday"));

    let e = err(
        &h,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [{"kind": "money_in", "amount_minor": "5"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.voucher.account_required");
}

#[tokio::test]
async fn opening_gold_goes_to_opening_capital_not_cost_of_sales() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "O1", "customer").await;
    let b = party(&ctx, "O2", "supplier").await;
    let res = exec(
        &h,
        &h.admin,
        "sb_gold.opening.post",
        json!({"lines": [
            {"weight": "10", "karat": 18, "note": "melted"},
            {"weight": "2", "karat": 24, "party_id": a, "side": "owes_us"},
            {"weight": "1", "karat": 24, "party_id": b, "side": "we_owe"}
        ]}),
    )
    .await;
    assert!(res["number"].as_str().is_some());
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 7_500);
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, 2_000);
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&b)).await, -1_000);
    assert_eq!(bal(&ctx, "gold_opening", "XAU-MG", None).await, -8_500);

    // the balances report gives each side its own column; settled parties are left out
    let open = exec(&h, &h.admin, "sb_gold.report.party_balances", json!({})).await;
    let rows = open["rows"].as_array().cloned().unwrap_or_default();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().any(|r| r["gold_side"] == json!("owes_us")));
    assert!(rows.iter().any(|r| r["gold_side"] == json!("we_owe")));
    assert_eq!(rows[0]["money_side"], json!("settled"));

    // tags entered without a supplier are opening stock too
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [{"name": "Ring", "karat": 24, "weight": "1"}]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_opening", "XAU-MG", None).await, -9_500);
    assert_eq!(bal(&ctx, "gold_cost_of_sales", "XAU-MG", None).await, 0);

    let e = err(
        &h,
        "sb_gold.opening.post",
        json!({"lines": [{"weight": "0", "karat": 18}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.voucher.weight_positive");
}

#[tokio::test]
async fn weight_limit_stops_a_voucher_until_it_is_confirmed() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "W1", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.party.limit_set",
        json!({"party_id": a, "weight": "5"}),
    )
    .await;
    let read = exec(&h, &h.admin, "sb_gold.party.limit", json!({"party_id": a})).await;
    assert_eq!(read["weight"], json!("5"));

    let lines = json!([{"kind": "gold_out", "weight": "10", "karat": 21, "wage_minor": "0"}]);
    let e = err(
        &h,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": lines}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.party.over_weight_limit");
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": lines, "over_limit_ok": true}),
    )
    .await;

    // removing the limit lets the next document through
    exec(
        &h,
        &h.admin,
        "sb_gold.party.limit_set",
        json!({"party_id": a, "weight": null}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": lines}),
    )
    .await;
}

#[tokio::test]
async fn conditional_gold_settles_on_the_assayed_weight() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "AS1", "customer").await;
    let lab = exec(&h, &h.admin, "sb_gold.lab.save", json!({"name": "Lab one"})).await;
    let got = exec(
        &h,
        &h.admin,
        "sb_gold.assay.receive",
        json!({"party_id": a, "lab_id": lab["id"], "weight": "100", "claimed": "750"}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, -75_000);

    let e = err(
        &h,
        "sb_gold.assay.result",
        json!({"id": got["id"], "purity": "741.2", "weight_after": "101"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.assay.weight_after");
    let waiting = exec(&h, &h.admin, "sb_gold.report.conditional", json!({})).await;
    assert_eq!(waiting["rows"][0]["kind"], json!("assay_waiting"));
    assert_eq!(waiting["rows"][0]["lab"], json!("Lab one"));
    assert_eq!(waiting["rows"][0]["claimed"], json!("750.0"));
    assert_eq!(waiting["rows"][0]["claimed_fine"], json!("75"));
    assert_eq!(waiting["rows"][0]["fine"], json!(""));

    exec(
        &h,
        &h.admin,
        "sb_gold.assay.result",
        json!({"id": got["id"], "purity": "741.2", "weight_after": "99.5"}),
    )
    .await;
    // 99.5 g x 741.2 / 1000 = 73.749 g
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, -73_749);
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 73_749);
    let list = exec(&h, &h.admin, "sb_gold.assay.list", json!({})).await;
    assert_eq!(list[0]["state"], json!("assayed"));
    assert_eq!(list[0]["purity"], json!("741.2"));
    assert_eq!(list[0]["lab"], json!("Lab one"));
    let melted = exec(&h, &h.admin, "sb_gold.report.melted", json!({})).await;
    assert_eq!(melted["rows"][0]["kind"], json!("assayed"));
    assert_eq!(melted["rows"][0]["purity"], json!("741.2"));
    assert_eq!(melted["totals"]["weight"], json!("99.5"));
    assert_eq!(melted["totals"]["fine"], json!("73.749"));
    let graded = exec(&h, &h.admin, "sb_gold.report.conditional", json!({})).await;
    assert_eq!(graded["rows"][0]["kind"], json!("assayed"));
    assert_eq!(graded["rows"][0]["purity"], json!("741.2"));
    assert_eq!(graded["rows"][0]["fine"], json!("73.749"));
    assert_eq!(graded["rows"][0]["change"], json!("-1.251"));
    assert_eq!(graded["totals"]["claimed_fine"], json!("75"));
    assert_eq!(graded["totals"]["change"], json!("-1.251"));
    let again = err(
        &h,
        "sb_gold.assay.result",
        json!({"id": got["id"], "purity": "750"}),
    )
    .await;
    assert_eq!(again.errors[0].code, "gold.assay.not_waiting");

    exec(
        &h,
        &h.admin,
        "sb_gold.assay.void",
        json!({"reason": "wrong entry", "id": got["id"]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, 0);
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 0);
}

#[tokio::test]
async fn assay_lab_fee_is_paid_from_a_box_and_voided_with_the_assay() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let iqd = unit_id(&ctx, "IQD").await.expect("unit").expect("iqd");
    let acc = make(
        &ctx,
        "ledger",
        "account",
        json!({"code": "1297", "name": "Fee till", "type": "asset", "unit": iqd.to_string()}),
    )
    .await;
    let till = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "F9", "name": "Fee till", "kind": "cash",
               "unit": iqd.to_string(), "account": acc}),
    )
    .await;
    let a = party(&ctx, "AF1", "customer").await;
    let lab = exec(&h, &h.admin, "sb_gold.lab.save", json!({"name": "Lab fee"})).await;
    let got = exec(
        &h,
        &h.admin,
        "sb_gold.assay.receive",
        json!({"party_id": a, "lab_id": lab["id"], "weight": "100", "claimed": "750"}),
    )
    .await;
    let e = err(
        &h,
        "sb_gold.assay.result",
        json!({"id": got["id"], "purity": "741.2", "fee_minor": "5000"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.assay.fee_account");
    exec(
        &h,
        &h.admin,
        "sb_gold.assay.result",
        json!({"id": got["id"], "purity": "741.2", "fee_minor": "5000", "fee_account_id": till}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.assay.list", json!({})).await;
    assert_eq!(list[0]["fee_minor"], json!("5000"));
    let spent = balance(&ctx, acc.parse().expect("uuid"), iqd, None)
        .await
        .expect("balance");
    assert_eq!(spent, -5000);
    exec(
        &h,
        &h.admin,
        "sb_gold.assay.void",
        json!({"reason": "wrong entry", "id": got["id"]}),
    )
    .await;
    assert_eq!(
        balance(&ctx, acc.parse().expect("uuid"), iqd, None)
            .await
            .expect("balance"),
        0
    );
}

#[tokio::test]
async fn coins_are_counted_priced_and_held_for_customers() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    allow_negative_stock(&ctx, false).await;
    let a = party(&ctx, "CN1", "customer").await;
    let coin = exec(
        &h,
        &h.admin,
        "sb_gold.coin.save",
        json!({"name": "Emami", "weight": "8.133", "purity": "900", "buy_minor": "500", "sell_minor": "600"}),
    )
    .await;
    let id = coin["id"].clone();
    let e = err(
        &h,
        "sb_gold.coin.move",
        json!({"side": "sell", "coin_id": id, "qty": 1, "party_id": a, "price_minor": "600"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.coin.no_stock");
    allow_negative_stock(&ctx, true).await;

    exec(
        &h,
        &h.admin,
        "sb_gold.coin.move",
        json!({"side": "opening", "coin_id": id, "qty": 5}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.coin.move",
        json!({"side": "buy", "coin_id": id, "qty": 3, "party_id": a, "price_minor": "500"}),
    )
    .await;
    let sold = exec(
        &h,
        &h.admin,
        "sb_gold.coin.move",
        json!({"side": "sell", "coin_id": id, "qty": 2, "party_id": a, "price_minor": "600"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.coin.move",
        json!({"side": "receive", "coin_id": id, "qty": 4, "party_id": a}),
    )
    .await;

    let list = exec(&h, &h.admin, "sb_gold.coin.list", json!({})).await;
    assert_eq!(list[0]["stock"], json!(10));
    assert_eq!(
        list[0]["holders"][0]["count"],
        json!(-4),
        "we hold four for them"
    );
    assert_eq!(list[0]["purity"], json!("900.0"));
    // the coin report carries the count on hand (G-B A9)
    let rep = exec(&h, &h.admin, "sb_gold.report.coin_count", json!({})).await;
    assert_eq!(rep["rows"][0]["count"], json!(10), "{rep}");
    assert_eq!(rep["totals"]["count"], json!(10), "{rep}");
    // bought for 1500, sold for 1200: the party is owed 300 net
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    assert_eq!(
        bal(&ctx, "ar", &base, Some(&a)).await + bal(&ctx, "ap", &base, Some(&a)).await,
        -300
    );

    exec(
        &h,
        &h.admin,
        "sb_gold.coin.void",
        json!({"reason": "wrong entry", "id": sold["id"]}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.coin.list", json!({})).await;
    assert_eq!(list[0]["stock"], json!(12));
    let history = exec(&h, &h.admin, "sb_gold.coin.history", json!({})).await;
    assert_eq!(history.as_array().map(Vec::len), Some(4));
}

#[tokio::test]
async fn workshop_metal_goes_out_and_comes_back_with_a_charge() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "WS1", "supplier").await;
    let doc = |side: &str, weight: &str, wage: &str| json!({"side": side, "party_id": a, "weight": weight, "purity": "750", "wage_minor": wage});
    exec(
        &h,
        &h.admin,
        "sb_gold.workshop.move",
        doc("issue", "100", "9"),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.workshop.move",
        doc("receive", "90", "700"),
    )
    .await;
    let lost = exec(&h, &h.admin, "sb_gold.workshop.move", doc("loss", "2", "0")).await;
    let grp = make(
        &ctx,
        "gold",
        "work_group",
        json!({"code": "CAST", "name": "Casting"}),
    )
    .await;
    let knd = make(
        &ctx,
        "gold",
        "work_kind",
        json!({"code": "RING", "name": "Ring"}),
    )
    .await;
    let mut tagged = doc("filings", "1", "0");
    tagged["group_id"] = json!(grp);
    tagged["kind_id"] = json!(knd);
    exec(&h, &h.admin, "sb_gold.workshop.move", tagged).await;
    let mut bad = doc("filings", "1", "0");
    bad["group_id"] = json!("00000000-0000-7000-8000-000000000000");
    let e = err(&h, "sb_gold.workshop.move", bad).await;
    assert_eq!(e.errors[0].path.as_str(), "group_id");
    let named = exec(&h, &h.admin, "sb_gold.workshop.list", json!({})).await;
    let hit = named["documents"].as_array().and_then(|d| {
        d.iter()
            .find(|x| x["group"] == "Casting" && x["kind"] == "Ring")
    });
    assert!(hit.is_some(), "the group and work kind name the document");
    exec(
        &h,
        &h.admin,
        "sb_gold.workshop.move",
        doc("filings", "3", "0"),
    )
    .await;

    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    assert_eq!(
        bal(&ctx, "ap", &base, Some(&a)).await,
        -700,
        "only the received work is charged"
    );
    // 100 out, 90 + 3 + 1 back, 2 lost: 4 g of 750 still there
    assert_eq!(bal(&ctx, "gold_workshop", "XAU-MG", Some(&a)).await, 3000);
    let list = exec(&h, &h.admin, "sb_gold.workshop.list", json!({})).await;
    assert_eq!(list["documents"].as_array().map(Vec::len), Some(5));

    exec(
        &h,
        &h.admin,
        "sb_gold.workshop.void",
        json!({"reason": "wrong entry", "id": lost["id"]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_workshop", "XAU-MG", Some(&a)).await, 4500);
}

#[tokio::test]
async fn loose_stones_are_bought_used_and_sold_by_carat() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    allow_negative_stock(&ctx, false).await;
    let a = party(&ctx, "ST1", "customer").await;
    let stone = exec(
        &h,
        &h.admin,
        "sb_gold.stone.save",
        json!({"name": "Ruby", "cut": "oval", "buy_minor": "1000", "sell_minor": "1500"}),
    )
    .await;
    let id = stone["id"].clone();
    let e = err(
        &h,
        "sb_gold.stone.move",
        json!({"side": "use", "stone_id": id, "carats": "1"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.stone.no_stock");
    allow_negative_stock(&ctx, true).await;

    exec(
        &h,
        &h.admin,
        "sb_gold.stone.move",
        json!({"side": "buy", "stone_id": id, "carats": "2.500", "party_id": a, "price_minor": "1000"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.stone.move",
        json!({"side": "use", "stone_id": id, "carats": "0.750"}),
    )
    .await;
    let sale = exec(
        &h,
        &h.admin,
        "sb_gold.stone.move",
        json!({"side": "sell", "stone_id": id, "carats": "1.001", "party_id": a, "price_minor": "1500"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.stone.list", json!({})).await;
    assert_eq!(list[0]["stock"], "0.749");
    let docs = exec(&h, &h.admin, "sb_gold.stone.history", json!({})).await;
    let sold = docs
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["id"] == sale["id"])
        .unwrap();
    // 1.001 ct at 1500 per carat, rounded half up
    assert_eq!(sold["total"]["minor"], "1502");

    exec(
        &h,
        &h.admin,
        "sb_gold.stone.void",
        json!({"reason": "wrong entry", "id": sale["id"]}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.stone.list", json!({})).await;
    assert_eq!(list[0]["stock"], "1.75");
}

#[tokio::test]
async fn stones_are_set_in_a_piece_and_come_back_on_breakdown() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let stone = exec(
        &h,
        &h.admin,
        "sb_gold.stone.save",
        json!({"name": "Emerald", "buy_minor": "1000", "sell_minor": "1500"}),
    )
    .await;
    let sid = stone["id"].clone();
    exec(
        &h,
        &h.admin,
        "sb_gold.stone.move",
        json!({"side": "opening", "stone_id": sid, "carats": "2"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [{"name": "Ring", "category": "", "karat": 18, "weight": "4",
            "wage_mode": "fixed", "wage_minor": "0", "stone_minor": "0"}]}),
    )
    .await;
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let tid = tags[0]["id"].clone();
    let set = exec(
        &h,
        &h.admin,
        "sb_gold.stone.move",
        json!({"side": "set", "stone_id": sid, "carats": "0.5", "tag_id": tid}),
    )
    .await;
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert_eq!(tags[0]["stones"][0]["carats"], "0.5");

    exec(&h, &h.admin, "sb_gold.tag.breakdown", json!({"id": tid})).await;
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert_eq!(tags[0]["status"], "broken");
    assert_eq!(tags[0]["stones"], json!([]));
    let list = exec(&h, &h.admin, "sb_gold.stone.list", json!({})).await;
    assert_eq!(list[0]["stock"], "2");
    let e = err(
        &h,
        "sb_gold.stone.void",
        json!({"reason": "wrong entry", "id": set["id"]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.stone.final");
}

#[tokio::test]
async fn plating_is_billed_by_gram_and_paid_to_the_plater() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "PL1", "customer").await;
    let kind = exec(
        &h,
        &h.admin,
        "sb_gold.plating.save",
        json!({"name": "Rhodium", "basis": "gram", "price_minor": "1500", "cost_minor": "900"}),
    )
    .await;
    let id = kind["id"].clone();
    let sale = exec(
        &h,
        &h.admin,
        "sb_gold.plating.move",
        json!({"side": "sell", "plating_id": id, "qty": "2.001", "party_id": a}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.plating.move",
        json!({"side": "buy", "plating_id": id, "qty": "2", "party_id": a}),
    )
    .await;
    let docs = exec(&h, &h.admin, "sb_gold.plating.history", json!({})).await;
    let sold = docs
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["id"] == sale["id"])
        .unwrap();
    // 2.001 g at 1500, rounded half up
    assert_eq!(sold["total"]["minor"], "3002");
    exec(
        &h,
        &h.admin,
        "sb_gold.plating.void",
        json!({"reason": "wrong entry", "id": sale["id"]}),
    )
    .await;
    let docs = exec(&h, &h.admin, "sb_gold.plating.history", json!({})).await;
    assert!(
        docs.as_array()
            .unwrap()
            .iter()
            .any(|d| d["id"] == sale["id"] && d["void"] == true)
    );
}

#[tokio::test]
async fn a_jewel_pricing_sheet_prices_a_piece_and_is_put_on_a_tag() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 18, "buy_minor": "80000", "sell_minor": "86000"}]}),
    )
    .await;
    let stone = exec(
        &h,
        &h.admin,
        "sb_gold.price.save",
        json!({"group": "stone", "name": "Brilliant", "size": "0.10", "unit": "carat",
               "sell_minor": "100000"}),
    )
    .await;
    let pearl = exec(
        &h,
        &h.admin,
        "sb_gold.price.save",
        json!({"group": "pearl", "name": "Pearl", "size": "6 mm", "unit": "piece",
               "sell_minor": "2000"}),
    )
    .await;
    let input = json!({
        "code": "W-1", "name": "Ring", "karat": 18, "weight": "2",
        "lines": [
            {"item_id": stone["id"], "qty": "0.5", "count": 5},
            {"item_id": pearl["id"], "qty": "3", "count": 3}
        ],
        "other_minor": "1000", "making_mode": "per_gram", "making_minor": "10000",
        "profit_pct": "10", "gold_profit_pct": "2", "rounding_minor": "1000"
    });
    let sheet = exec(&h, &h.admin, "sb_gold.worksheet.save", input).await;
    let all = exec(&h, &h.admin, "sb_gold.worksheet.list", json!({})).await;
    let r = &all[0]["result"];
    assert_eq!(r["gold_minor"], "172000");
    assert_eq!(r["stones_minor"], "50000");
    assert_eq!(r["pearls_minor"], "6000");
    assert_eq!(r["profit_minor"], "7700");
    assert_eq!(r["gold_profit_minor"], "3440");
    assert_eq!(r["rounding_minor"], "860");
    assert_eq!(r["total_minor"], "261000");
    assert_eq!(r["stone_count"], 8);

    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [{"tag": "JW-1", "name": "Ring", "karat": 18, "weight": "2"}]}),
    )
    .await;
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let id = tags[0]["id"].clone();
    let done = exec(
        &h,
        &h.admin,
        "sb_gold.worksheet.apply",
        json!({"id": sheet["id"], "tag_ids": [id]}),
    )
    .await;
    assert_eq!(done["count"], 1);
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert_eq!(tags[0]["wage"]["minor"], "33000");
    assert_eq!(tags[0]["stone"]["minor"], "56000");
}

#[tokio::test]
async fn silver_and_platinum_post_in_their_own_units() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "S1", "customer").await;

    exec(
        &h,
        &h.admin,
        "sb_gold.opening.post",
        json!({"lines": [
            {"metal": "silver", "weight": "1000", "fineness": "925"},
            {"metal": "platinum", "weight": "10", "fineness": "950", "party_id": a, "side": "owes_us"},
            {"weight": "1", "karat": 24}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAG-MG", None).await, 925_000);
    assert_eq!(bal(&ctx, "gold_opening", "XAG-MG", None).await, -925_000);
    assert_eq!(bal(&ctx, "gold_party", "XPT-MG", Some(&a)).await, 9_500);
    assert_eq!(bal(&ctx, "gold_opening", "XAU-MG", None).await, -1_000);

    let saved = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [
            {"kind": "sell", "metal": "silver", "weight": "100", "fineness": "999.9", "rate_minor": "1000"},
            {"kind": "gold_in", "metal": "platinum", "weight": "2", "fineness": "950", "wage_minor": "0"}
        ]}),
    )
    .await;
    assert_eq!(
        bal(&ctx, "gold_stock", "XAG-MG", None).await,
        925_000 - 99_990
    );
    assert_eq!(bal(&ctx, "gold_party", "XPT-MG", Some(&a)).await, 7_600);
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, 0);
    let acc = exec(
        &h,
        &h.admin,
        "sb_gold.party.account",
        json!({"party_id": a}),
    )
    .await;
    assert_eq!(acc["platinum"], json!("7.6"));
    assert_eq!(acc["silver"], json!("0"));
    assert_eq!(acc["money"]["minor"], json!("100000"));
    let stock = exec(&h, &h.admin, "sb_gold.metal.stock", json!({})).await;
    assert_eq!(stock["silver"], json!("825.01"));
    assert_eq!(stock["platinum"], json!("1.9"));
    let melted = exec(&h, &h.admin, "sb_gold.report.melted", json!({})).await;
    assert!(
        melted["rows"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["kind"] == json!("other_metal")),
        "platinum taken in is listed as other metal"
    );
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    assert_eq!(list[0]["platinum"], json!("-1.9"));
    assert_eq!(list[0]["metal"], json!("0"));

    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.void",
        json!({"reason": "wrong entry", "id": saved["id"]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAG-MG", None).await, 925_000);

    let e = err(
        &h,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [{"kind": "gold_in", "metal": "silver", "weight": "1", "karat": 18}]}),
    )
    .await;
    assert_eq!(e.errors[0].path, "lines.0.fineness");
}

#[tokio::test]
async fn voucher_carries_claims_weight_differences_and_money_turned_into_weight() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    let p = party(&ctx, "p-bal", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({ "party_id": p, "lines": [
            { "kind": "claim", "weight": "10", "karat": 24 },
            { "kind": "debt", "weight": "2", "karat": 24 },
            { "kind": "weight_gain", "weight": "1", "karat": 24 },
            { "kind": "weight_loss", "weight": "0.5", "karat": 24 },
            { "kind": "claim_money", "amount_minor": "5000" },
            { "kind": "debt_money", "amount_minor": "1000" },
            { "kind": "to_weight", "weight": "2", "karat": 24, "rate_minor": "1000" },
        ] }),
    )
    .await;
    // 10 - 2 + 1 - 0.5 + 2 grams of fine gold, and 5000 - 1000 - 2000 money
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&p)).await, 10_500);
    assert_eq!(bal(&ctx, "ar", &base, Some(&p)).await, 3_000);
    assert_eq!(bal(&ctx, "ap", &base, Some(&p)).await, -1_000);
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 0);
    let e = err(
        &h,
        "sb_gold.voucher.save",
        json!({ "party_id": p, "lines": [
            { "kind": "to_weight", "weight": "3", "karat": 24, "rate_minor": "1000" },
        ] }),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.voucher.above_money");
}

#[tokio::test]
async fn money_left_in_dollars_is_not_turned_into_weight_as_base_money() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    if unit_id(&ctx, "USD").await.expect("unit").is_none() {
        make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await;
    }
    let p = party(&ctx, "p-usd", "customer").await;
    let third = party(&ctx, "p-usd-third", "customer").await;
    let lines = |settle: Value| {
        json!({ "party_id": p, "lines": [
            { "kind": "money_in", "amount_minor": "10000", "base_minor": "2000", "unit": "USD",
              "third_party_id": third, "settle_unit": settle },
            { "kind": "to_weight", "weight": "2", "karat": 24, "rate_minor": "1000" },
        ] })
    };
    // the dollars stay the party's dollar balance: there is no base money to turn into weight
    let e = err(&h, "sb_gold.voucher.save", lines(Value::Null)).await;
    assert_eq!(e.errors[0].code, "gold.voucher.above_money");
    // told to settle in the base currency, they are base money and the weight takes all of it
    exec(&h, &h.admin, "sb_gold.voucher.save", lines(json!(base))).await;
    let left = bal(&ctx, "ar", &base, Some(&p)).await + bal(&ctx, "ap", &base, Some(&p)).await;
    assert_eq!(left, 0);
    assert_eq!(bal(&ctx, "ar", "USD", Some(&p)).await, 0);
}

#[tokio::test]
async fn held_items_stay_open_until_settled_and_post_nothing() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "HD1", "customer").await;
    let e = err(
        &h,
        "sb_gold.custody.save",
        json!({"kind": "held", "party_id": a}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.custody.name_required");
    let saved = exec(
        &h,
        &h.admin,
        "sb_gold.custody.save",
        json!({"kind": "held", "party_id": a, "name": "Ring", "weight": "4.25", "qty": 2}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.custody.list", json!({})).await;
    assert_eq!(list[0]["weight"], "4.25");
    assert_eq!(list[0]["qty"], 2);
    assert!(list[0]["settled_date"].is_null());
    exec(
        &h,
        &h.admin,
        "sb_gold.custody.settle",
        json!({"id": saved["id"], "date": "2026-12-11"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.custody.list", json!({})).await;
    assert_eq!(list[0]["settled_date"], "2026-12-11");
    exec(
        &h,
        &h.admin,
        "sb_gold.custody.settle",
        json!({"id": saved["id"], "undo": true}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.custody.list", json!({})).await;
    assert!(list[0]["settled_date"].is_null());
}

#[tokio::test]
async fn commitment_keeps_decimal_rates_and_rejects_a_malformed_one() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let f = party(&ctx, "CMD", "supplier").await;
    let deal = |extra: Value| {
        let mut v = json!({"direction": "buy", "party_id": f, "weight": "10", "karat": 18, "rate_minor": "104000050", "due_date": "2027-04-01"});
        v.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        v
    };
    exec(
        &h,
        &h.admin,
        "sb_gold.commitment.save",
        deal(json!({"rate": "1040000.50", "date": "2027-03-01"})),
    )
    .await;
    // a decimal rate_minor is accepted: rounded for the amount, kept exact as typed
    exec(
        &h,
        &h.admin,
        "sb_gold.commitment.save",
        deal(json!({"rate_minor": "1234.5", "date": "2027-03-02"})),
    )
    .await;
    let e = err(
        &h,
        "sb_gold.commitment.save",
        deal(json!({"rate": "not-a-number", "date": "2027-03-03"})),
    )
    .await;
    assert_eq!(e.errors[0].path, "rate", "{e}");
    let e = err(
        &h,
        "sb_gold.commitment.save",
        deal(json!({"rate_minor": "12x", "date": "2027-03-03"})),
    )
    .await;
    assert_eq!(e.errors[0].path, "rate_minor", "{e}");
    let list = exec(
        &h,
        &h.admin,
        "sb_gold.commitment.list",
        json!({"as_of": "2027-03-10"}),
    )
    .await;
    let rates: Vec<_> = list
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["rate_decimal"].clone())
        .collect();
    assert!(rates.contains(&json!("1040000.50")), "{rates:?}");
    assert!(rates.contains(&json!("1234.5")), "{rates:?}");
    assert_eq!(
        list.as_array().unwrap().len(),
        2,
        "the malformed ones were not saved"
    );
}

#[tokio::test]
async fn forward_commitment_is_an_off_balance_register_with_due_date_and_settle() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let f = party(&ctx, "CM1", "supplier").await;
    let e = err(
        &h,
        "sb_gold.commitment.save",
        json!({"direction": "buy", "party_id": f, "weight": "30", "karat": 18, "rate_minor": "104000000"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.commitment.due_required");
    let e = err(
        &h,
        "sb_gold.commitment.save",
        json!({"direction": "buy", "party_id": f, "weight": "0", "karat": 18, "rate_minor": "1", "due_date": "2027-04-01"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.commitment.weight_positive");
    let a = exec(
        &h,
        &h.admin,
        "sb_gold.commitment.save",
        json!({"direction": "buy", "party_id": f, "weight": "30", "karat": 18, "rate_minor": "104000000", "date": "2027-03-23", "due_date": "2027-04-01"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.commitment.save",
        json!({"direction": "sell", "party_id": f, "weight": "10", "karat": 24, "rate_minor": "140000000", "due_date": "2027-05-01"}),
    )
    .await;
    // Nothing posts: the party has no metal or money balance from a promise.
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&f)).await, 0);
    let list = exec(
        &h,
        &h.admin,
        "sb_gold.commitment.list",
        json!({"as_of": "2027-04-05"}),
    )
    .await;
    assert_eq!(list[0]["due_date"], "2027-04-01");
    assert_eq!(list[0]["overdue"], true);
    assert_eq!(list[0]["days_to_due"], -4);
    assert_eq!(list[0]["amount"]["minor"], "3120000000");
    assert_eq!(list[1]["overdue"], false);
    let rep = exec(
        &h,
        &h.admin,
        "sb_gold.commitment.report",
        json!({"as_of": "2027-04-05"}),
    )
    .await;
    assert_eq!(rep["open"], 2);
    assert_eq!(rep["overdue"], 1);
    assert_eq!(rep["groups"][0]["direction"], "buy");
    assert_eq!(rep["groups"][0]["weight"], "30");
    exec(
        &h,
        &h.admin,
        "sb_gold.commitment.settle",
        json!({"id": a["id"], "date": "2027-04-02", "ref": "V-1"}),
    )
    .await;
    let e = err(&h, "sb_gold.commitment.settle", json!({"id": a["id"]})).await;
    assert_eq!(e.errors[0].code, "gold.commitment.settled");
    let e = err(
        &h,
        "sb_gold.commitment.save",
        json!({"id": a["id"], "direction": "buy", "party_id": f, "weight": "31", "karat": 18, "rate_minor": "1", "due_date": "2027-04-01"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.commitment.settled");
    let list = exec(
        &h,
        &h.admin,
        "sb_gold.commitment.list",
        json!({"as_of": "2027-04-05"}),
    )
    .await;
    assert_eq!(list[1]["settled_ref"], "V-1");
    let rep = exec(
        &h,
        &h.admin,
        "sb_gold.commitment.report",
        json!({"as_of": "2027-04-05"}),
    )
    .await;
    assert_eq!(rep["open"], 1);
    assert_eq!(rep["overdue"], 0);
    exec(
        &h,
        &h.admin,
        "sb_gold.commitment.settle",
        json!({"id": a["id"], "undo": true}),
    )
    .await;
    let rep = exec(
        &h,
        &h.admin,
        "sb_gold.commitment.report",
        json!({"as_of": "2027-04-05"}),
    )
    .await;
    assert_eq!(rep["open"], 2);
}

#[tokio::test]
async fn conversion_account_must_end_at_zero() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let e = err(&h, "sb_gold.conversion.post", json!({"kind": "close"})).await;
    assert_eq!(e.errors[0].code, "gold.conversion.already_zero");
    exec(
        &h,
        &h.admin,
        "sb_gold.conversion.post",
        json!({"kind": "out", "weight": "10", "purity": "750"}),
    )
    .await;
    let back = exec(
        &h,
        &h.admin,
        "sb_gold.conversion.post",
        json!({"kind": "in", "weight": "7.4", "purity": "999.9"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.conversion.list", json!({})).await;
    assert_eq!(list["balances"][0]["balance"], "0.101");
    let e = err(&h, "sb_gold.conversion.post", json!({"kind": "close"})).await;
    assert_eq!(e.errors[0].code, "gold.conversion.note_required");
    exec(
        &h,
        &h.admin,
        "sb_gold.conversion.post",
        json!({"kind": "close", "note": "Lab loss written off", "date": "2026-12-01"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.conversion.list", json!({})).await;
    assert_eq!(list["balances"][0]["balance"], "0");
    exec(
        &h,
        &h.admin,
        "sb_gold.conversion.void",
        json!({"id": back["id"], "reason": "entered twice"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.conversion.list", json!({})).await;
    assert_eq!(list["balances"][0]["balance"], "7.399");
}

async fn vat_profile(ctx: &Ctx, rate: &str) {
    let base = st::list(ctx, "ledger", "unit", Some(json!({"code": "IQD"})), &[], 1)
        .await
        .expect("units");
    let base = st::id_of(&base[0]).expect("unit id").to_string();
    make(
        ctx,
        "setup",
        "country_profile",
        json!({"code": "iran", "name": "Iran", "data": {"tax_rate_pct": rate}}),
    )
    .await;
    make(
        ctx,
        "setup",
        "company",
        json!({"name": "Shop", "country_profile": "iran", "base_unit": base, "allow_negative_stock": true}),
    )
    .await;
}

/// VAT on gold: the metal value is exempt, what is charged above it (wage, stones) is taxed.
#[tokio::test]
async fn gold_vat_is_charged_on_the_wage_only_and_reported() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    vat_profile(&ctx, "10").await;
    let smith = party(&ctx, "W1", "supplier").await;
    let buyer = party(&ctx, "C1", "customer").await;

    // 100 g of 18k received with 20,000 wage owed to the goldsmith: no tax on our purchases
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "100", "karat": 18,
               "wage_minor": "20000"}),
    )
    .await;
    // counter: 10 g at 100,000 = 1,000,000 metal + 50,000 wage; VAT 10% of 50,000
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "lines": [{"weight": "10", "karat": 21, "rate_minor": "100000", "wage_minor": "50000"}],
            "payments": [{"method": "cash", "amount_minor": "1055000"}]
        }),
    )
    .await;
    assert_eq!(bal(&ctx, "cash", "IQD", None).await, 1_055_000);
    assert_eq!(bal(&ctx, "tax_payable", "IQD", None).await, -5_000);
    assert_eq!(bal(&ctx, "gold_wage", "IQD", None).await, -50_000);

    // voucher: wage billed on metal handed out is taxed too; the party owes wage plus VAT
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": buyer, "over_limit_ok": true, "lines": [
            {"kind": "gold_out", "weight": "5", "karat": 18, "wage_minor": "30000"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", "IQD", Some(&buyer)).await, 33_000);
    // wholesale issue with a wage
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "issue", "weight": "1", "karat": 18,
               "wage_minor": "10000", "over_limit_ok": true}),
    )
    .await;
    assert_eq!(bal(&ctx, "tax_payable", "IQD", None).await, -9_000);

    // an exempted sale carries no VAT
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "tax_exempt": true,
            "lines": [{"weight": "1", "karat": 21, "rate_minor": "100000", "wage_minor": "5000"}],
            "payments": [{"method": "cash", "amount_minor": "105000"}]
        }),
    )
    .await;
    assert_eq!(bal(&ctx, "tax_payable", "IQD", None).await, -9_000);

    let vat = exec(
        &h,
        &h.admin,
        "sb_trade.report.vat",
        json!({"from": "2000-01-01", "to": "2100-01-01"}),
    )
    .await;
    assert_eq!(vat["totals"]["output_tax"]["minor"], json!("9000"), "{vat}");
    assert_eq!(vat["totals"]["payable"]["minor"], json!("9000"));
    assert_eq!(vat["rows"].as_array().map(Vec::len), Some(3));
    assert!(
        vat["rows"]
            .as_array()
            .is_some_and(|r| r.iter().any(|x| x["amount"]["minor"] == json!("1050000"))),
        "{vat}"
    );
}

/// The wage a supplier charges for a batch of new pieces is owed to them.
#[tokio::test]
async fn tag_intake_posts_the_suppliers_wage() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let smith = party(&ctx, "W1", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"party_id": smith, "supplier_wage_minor": "70000",
               "rows": [{"name": "Ring", "karat": 18, "weight": "10"}]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ap", "IQD", Some(&smith)).await, -70_000);
    assert_eq!(bal(&ctx, "gold_making_cost", "IQD", None).await, 70_000);

    let e = err(
        &h,
        "sb_gold.tag.intake",
        json!({"supplier_wage_minor": "70000",
               "rows": [{"name": "Ring", "karat": 18, "weight": "10"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.tag.wage_needs_supplier");
}

#[tokio::test]
async fn label_only_percent_wage_and_tag_delete() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"label_only": true, "rows": [{"tag": "L-1", "name": "Sample", "karat": 18, "weight": "2"}]}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [{"tag": "P-1", "name": "Ring", "karat": 18, "weight": "4", "wage_mode": "percent",
            "wage_percent": "7.5", "cost_minor": "900000", "stone_weight": "0.2", "base_code": "R10"}]}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let find = |code: &str| {
        list.as_array()
            .unwrap()
            .iter()
            .find(|t| t["tag"] == code)
            .unwrap()
            .clone()
    };
    let label = find("L-1");
    assert_eq!(label["status"], json!("label_only"));
    let ring = find("P-1");
    assert_eq!(ring["wage_mode"], json!("percent"));
    assert_eq!(ring["base_code"], json!("R10"));
    assert_eq!(ring["cost"]["minor"], json!("900000"));
    for id in [&label["id"], &ring["id"]] {
        exec(&h, &h.admin, "sb_gold.tag.delete", json!({"id": id})).await;
    }
    let list = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert!(list.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn tags_move_between_showcases_and_are_counted() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [
            {"tag": "M-1", "name": "Ring", "karat": 18, "weight": "4", "showcase": "A"},
            {"tag": "M-2", "name": "Chain", "karat": 18, "weight": "6", "showcase": "A"}
        ]}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let id = list
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["tag"] == "M-2")
        .unwrap()["id"]
        .clone();
    let e = err(&h, "sb_gold.tag.move", json!({"tag_ids": [id]})).await;
    assert_eq!(e.errors[0].path, "to");
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.move",
        json!({"tag_ids": [id], "to": "B", "person": "Sample"}),
    )
    .await;
    let moves = exec(&h, &h.admin, "sb_gold.tag.docs", json!({"kind": "move"})).await;
    assert_eq!(moves[0]["place"], json!("B"));
    assert_eq!(moves[0]["pieces"], json!(1));
    let batches = exec(&h, &h.admin, "sb_gold.tag.batches", json!({})).await;
    let first = &batches.as_array().unwrap()[0];
    assert_eq!(first["state"], json!("posted"));
    assert!(first["count"].as_i64().unwrap() >= 1);
    assert!(!first["tags"].as_array().unwrap().is_empty());
    let dry = exec(
        &h,
        &h.admin,
        "sb_gold.tag.bulk_update",
        json!({"field": "colour", "op": "set", "value": "Rose", "codes": ["M-1"], "dry_run": true}),
    )
    .await;
    assert_eq!(dry["changed"], json!(1));
    let done = exec(
        &h,
        &h.admin,
        "sb_gold.tag.bulk_update",
        json!({"field": "colour", "op": "set", "value": "Rose", "codes": ["M-1"]}),
    )
    .await;
    assert_eq!(done["changed"], json!(1));
    let list = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let m1 = list
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["tag"] == "M-1")
        .unwrap();
    assert_eq!(m1["colour"], json!("Rose"));
    let bad = err(
        &h,
        "sb_gold.tag.bulk_update",
        json!({"field": "weight", "value": "1"}),
    )
    .await;
    assert_eq!(bad.errors[0].path, "field");

    let res = exec(
        &h,
        &h.admin,
        "sb_gold.tag.count",
        json!({"showcase": "A", "codes": ["m-1", "M-2", "NOPE", "NOPE"]}),
    )
    .await;
    assert_eq!(res["expected"], json!(1));
    assert_eq!(res["found"], json!(1));
    assert_eq!(res["missing"], json!([]));
    assert_eq!(res["extra"].as_array().unwrap().len(), 2);
    let res = exec(&h, &h.admin, "sb_gold.tag.count", json!({"codes": ["M-1"]})).await;
    assert_eq!(res["missing"][0]["tag"], json!("M-2"));
}

#[tokio::test]
async fn a_piece_goes_to_repair_and_comes_back_with_its_new_weight() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [{"tag": "R-1", "name": "Ring", "karat": 18, "weight": "4"}]}),
    )
    .await;
    let find = |list: &Value| {
        list.as_array()
            .unwrap()
            .iter()
            .find(|t| t["tag"] == "R-1")
            .unwrap()
            .clone()
    };
    let list = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let id = find(&list)["id"].clone();
    let e = err(&h, "sb_gold.tag.repair_finish", json!({"id": id})).await;
    assert_eq!(e.errors[0].code, "gold.tag.not_in_repair");
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.repair_start",
        json!({"id": id, "note": "resize"}),
    )
    .await;
    let t = find(&exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await);
    assert_eq!(t["status"], json!("in_repair"));
    assert_eq!(t["repair_before"], json!("4"));
    let e = err(&h, "sb_gold.tag.repair_start", json!({"id": id})).await;
    assert_eq!(e.errors[0].code, "gold.tag.not_in_stock");
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.repair_finish",
        json!({"id": id, "weight": "3.8"}),
    )
    .await;
    let t = find(&exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await);
    assert_eq!(t["status"], json!("in_stock"));
    assert_eq!(t["weight"], json!("3.8"));
    assert_eq!(t["repair_before"], json!("4"));
}

#[tokio::test]
async fn force_count_option_makes_the_piece_count_compulsory() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let row = json!({"rows": [{"tag": "C-1", "name": "Ring", "karat": 18, "weight": "3"}]});
    exec(&h, &h.admin, "sb_gold.tag.intake", row.clone()).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.settings.save",
        json!({"karats": [18, 21], "made_goods": {"force_count": true}}),
    )
    .await;
    let e = err(
        &h,
        "sb_gold.tag.intake",
        json!({"rows": [{"tag": "C-2", "name": "Ring", "karat": 18, "weight": "3"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.tag.count_required");
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [{"tag": "C-3", "name": "Ring", "karat": 18, "weight": "3", "count": 4}]}),
    )
    .await;
}

/// Gold sales go to the tax portal like invoices: a tagged sale is a made-goods sale, a coin sale
/// its own kind; the payload and the quarterly counts follow the sales.
#[tokio::test]
async fn gold_sales_are_queued_for_the_tax_portal_by_kind() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let buyer = party(&ctx, "E1", "customer").await;
    let tag = make(
        &ctx,
        "gold",
        "tag",
        json!({"tag": "E-1", "name": "Ring", "karat": 21, "weight": "10", "status": "in_stock"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "party_id": buyer,
            "lines": [{"tag_id": tag, "rate_minor": "100000", "wage_minor": "50000"}],
            "payments": [{"method": "cash", "amount_minor": "1050000"}]
        }),
    )
    .await;
    let coin = exec(
        &h,
        &h.admin,
        "sb_gold.coin.save",
        json!({"name": "Emami", "weight": "8.133", "purity": "900", "buy_minor": "500", "sell_minor": "600"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.coin.move",
        json!({"side": "opening", "coin_id": coin["id"], "qty": 5}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.coin.move",
        json!({"side": "sell", "coin_id": coin["id"], "qty": 2, "party_id": buyer, "price_minor": "600"}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_gold.einvoice.list", json!({})).await;
    let waiting = list["waiting"].as_array().expect("waiting");
    assert_eq!(waiting.len(), 2);
    let kinds: Vec<&str> = waiting
        .iter()
        .map(|w| w["source_kind"].as_str().expect("kind"))
        .collect();
    assert!(kinds.contains(&"tag") && kinds.contains(&"coin"));

    // not an Iranian company yet
    let id = waiting[0]["id"].clone();
    let refused = err(&h, "sb_gold.einvoice.queue", json!({"id": id})).await;
    assert_eq!(refused.errors[0].code, "einvoice.profile");

    let rial = make(
        &ctx,
        "ledger",
        "unit",
        json!({"code": "IRR", "name": "Iranian rial", "kind": "currency", "scale": 0}),
    )
    .await;
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(json!({"base_unit": rial, "country_profile": "iran"})),
        &[],
    )
    .await
    .expect("iran company");
    exec(
        &h,
        &h.admin,
        "sb_trade.einvoice.set_settings",
        json!({"memory_id": "A1B2C3", "economic_code": "1234567890"}),
    )
    .await;
    let queued = exec(&h, &h.admin, "sb_gold.einvoice.queue", json!({"id": id})).await;
    assert_eq!(queued["status"], json!("queued"));
    assert_eq!(queued["tax_id"].as_str().map(str::len), Some(22));
    let again = err(&h, "sb_gold.einvoice.queue", json!({"id": id})).await;
    assert_eq!(again.errors[0].code, "einvoice.not_waiting");
    let file = exec(
        &h,
        &h.admin,
        "sb_gold.einvoice.payload",
        json!({"id": queued["id"]}),
    )
    .await;
    assert_eq!(file["data"]["header"]["taxid"], queued["tax_id"]);
    assert!(
        file["data"]["body"]
            .as_array()
            .is_some_and(|b| !b.is_empty())
    );
    // the trade list never shows a gold submission
    let trade = exec(&h, &h.admin, "sb_trade.einvoice.list", json!({})).await;
    assert!(trade["rows"].as_array().is_some_and(Vec::is_empty));
    exec(
        &h,
        &h.admin,
        "sb_trade.einvoice.set_status",
        json!({"id": queued["id"], "status": "sent"}),
    )
    .await;

    let q = exec(
        &h,
        &h.admin,
        "sb_gold.einvoice.quarterly",
        json!({"from": "2000-01-01", "to": "2999-12-31"}),
    )
    .await;
    let rows = q["rows"].as_array().expect("rows");
    let count: i64 = rows.iter().map(|r| r["count"].as_i64().unwrap_or(0)).sum();
    let sent: i64 = rows.iter().map(|r| r["sent"].as_i64().unwrap_or(0)).sum();
    let unsent: i64 = rows.iter().map(|r| r["unsent"].as_i64().unwrap_or(0)).sum();
    assert_eq!((count, sent, unsent), (2, 1, 1));
}

#[tokio::test]
async fn voucher_money_line_takes_a_foreign_box_at_the_rate_of_its_date() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let usd = match unit_id(&ctx, "USD").await.expect("unit") {
        Some(u) => u,
        None => make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await
        .parse()
        .expect("uuid"),
    };
    let acc = make(
        &ctx,
        "ledger",
        "account",
        json!({"code": "1295", "name": "Dollar till", "type": "asset", "unit": usd.to_string()}),
    )
    .await;
    let till = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D1", "name": "Dollar till", "kind": "cash",
               "unit": usd.to_string(), "account": acc}),
    )
    .await;
    let a = party(&ctx, "F1", "customer").await;
    let voucher = |date: &str, kind: &str, amount: &str| {
        json!({"party_id": a, "date": date, "lines": [
            {"kind": kind, "amount_minor": amount, "account_id": till}
        ]})
    };
    // no rate yet: refused
    let e = err(
        &h,
        "sb_gold.voucher.save",
        voucher("2026-03-05", "money_in", "10000"),
    )
    .await;
    assert_eq!(e.code, "rate_missing", "{e}");

    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).unwrap(),
        st::version_of(&company),
        &st::rec(
            json!({ "currency_rates": [{"code": "USD", "rate": "1300", "date": "2026-03-01"}] }),
        ),
        &[],
    )
    .await
    .expect("rates");

    // 100.00 USD in, then 50.00 USD out, at 1300: the party's dollar balance moves in dollars
    // (the leg is in the box unit), its base value rides on the same legs
    let saved = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        voucher("2026-03-05", "money_in", "10000"),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        voucher("2026-03-06", "money_out", "5000"),
    )
    .await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    let money = bal(&ctx, "ar", &base, Some(&a)).await + bal(&ctx, "ap", &base, Some(&a)).await;
    assert_eq!(money, 0, "no base-unit leg: the party owes in dollars");
    let dollars = bal(&ctx, "ar", "USD", Some(&a)).await + bal(&ctx, "ap", "USD", Some(&a)).await;
    assert_eq!(
        dollars,
        -10_000 + 5_000,
        "the dollar balance moves in dollars"
    );
    let box_base = sarbast_money::common::ledger_base_balance(&ctx, acc.parse().unwrap(), usd)
        .await
        .expect("box");
    assert_eq!(box_base, 65_000);
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    assert!(
        list.as_array()
            .expect("list")
            .iter()
            .any(|v| v["id"] == saved["id"])
    );
}

#[tokio::test]
async fn money_out_of_a_foreign_box_relieves_it_at_cost_and_books_the_fx_difference() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let usd = match unit_id(&ctx, "USD").await.expect("unit") {
        Some(u) => u,
        None => make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await
        .parse()
        .expect("uuid"),
    };
    let acc = make(
        &ctx,
        "ledger",
        "account",
        json!({"code": "1296", "name": "Dollar till", "type": "asset", "unit": usd.to_string()}),
    )
    .await;
    let till = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D2", "name": "Dollar till", "kind": "cash",
               "unit": usd.to_string(), "account": acc}),
    )
    .await;
    let a = party(&ctx, "F2", "customer").await;
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).unwrap(),
        st::version_of(&company),
        &st::rec(json!({ "currency_rates": [
            {"code": "USD", "rate": "1300", "date": "2026-03-01"},
            {"code": "USD", "rate": "1400", "date": "2026-03-10"}
        ] })),
        &[],
    )
    .await
    .expect("rates");
    let voucher = |date: &str, kind: &str, amount: &str| {
        json!({"party_id": a, "date": date, "lines": [
            {"kind": kind, "amount_minor": amount, "account_id": till}
        ]})
    };
    // 100.00 USD in at 1300 (cost 130,000), all of it out at 1400 (value 140,000)
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        voucher("2026-03-05", "money_in", "10000"),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        voucher("2026-03-12", "money_out", "10000"),
    )
    .await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    let dollars = sarbast_money::common::ledger_balance(&ctx, acc.parse().unwrap(), usd)
        .await
        .expect("box");
    assert_eq!(dollars, 0, "the dollar box is empty");
    let box_base = sarbast_money::common::ledger_base_balance(&ctx, acc.parse().unwrap(), usd)
        .await
        .expect("box");
    assert_eq!(box_base, 0, "the cost basis clears with the last dollar");
    // the 10,000 above cost is a realised gain (credit)
    assert_eq!(bal(&ctx, "fx_gain_loss", &base, None).await, -10_000);
}

#[tokio::test]
async fn counter_takes_a_payment_into_a_foreign_box_at_todays_rate() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let usd = match unit_id(&ctx, "USD").await.expect("unit") {
        Some(u) => u,
        None => make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await
        .parse()
        .expect("uuid"),
    };
    let acc = make(
        &ctx,
        "ledger",
        "account",
        json!({"code": "1296", "name": "Counter dollars", "type": "asset", "unit": usd.to_string()}),
    )
    .await;
    let till = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D2", "name": "Counter dollars", "kind": "cash",
               "unit": usd.to_string(), "account": acc}),
    )
    .await;
    let buyer = party(&ctx, "C9", "customer").await;
    let sale = |tag: String| {
        json!({
            "party_id": buyer,
            "lines": [{"tag_id": tag, "rate_minor": "1300000"}],
            "payments": [{"method": "cash", "amount_minor": "100000", "account_id": till}]
        })
    };
    let t1 = make(
        &ctx,
        "gold",
        "tag",
        json!({"tag": "FX-1", "name": "Ring", "karat": 24, "weight": "1", "status": "in_stock"}),
    )
    .await;
    // no rate: refused, nothing sold
    let e = err(&h, "sb_gold.counter.complete", sale(t1.clone())).await;
    assert_eq!(e.code, "rate_missing", "{e}");

    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).unwrap(),
        st::version_of(&company),
        &st::rec(json!({ "currency_rates": [{"code": "USD", "rate": "1300"}] })),
        &[],
    )
    .await
    .expect("rates");

    // 1,000.00 USD at 1300 pays the 1,300,000 sale in full
    exec(&h, &h.admin, "sb_gold.counter.complete", sale(t1)).await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    assert_eq!(bal(&ctx, "ar", &base, Some(&buyer)).await, 0);
    let box_base = sarbast_money::common::ledger_base_balance(&ctx, acc.parse().unwrap(), usd)
        .await
        .expect("box");
    assert_eq!(box_base, 1_300_000);
}

#[tokio::test]
async fn counter_charges_seller_profit_and_takes_an_invoice_discount_after_vat() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let smith = party(&ctx, "W1", "supplier").await;
    let buyer = party(&ctx, "C1", "customer").await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "100", "karat": 18}),
    )
    .await;
    let tag = make(
        &ctx,
        "gold",
        "tag",
        json!({"tag": "T-1", "name": "Ring", "karat": 21, "weight": "10", "status": "in_stock"}),
    )
    .await;

    // the discount may not be above the whole bill
    let e = err(
        &h,
        "sb_gold.counter.complete",
        json!({
            "party_id": buyer,
            "tax_exempt": true,
            "lines": [{"tag_id": tag, "rate_minor": "100000", "wage_minor": "50000", "profit_minor": "20000"}],
            "discount_minor": "1070001",
            "payments": []
        }),
    )
    .await;
    assert_eq!(e.errors[0].path, "discount_minor");

    // 1,000,000 metal + 50,000 wage + 20,000 profit, less 30,000 off the bill; 1,000,000 cash
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "party_id": buyer,
            "tax_exempt": true,
            "lines": [{"tag_id": tag, "rate_minor": "100000", "wage_minor": "50000", "profit_minor": "20000"}],
            "discount_minor": "30000",
            "payments": [{"method": "cash", "amount_minor": "1000000"}]
        }),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_sales", &base, None).await, -1_000_000);
    assert_eq!(bal(&ctx, "gold_wage", &base, None).await, -50_000);
    assert_eq!(bal(&ctx, "gold_profit", &base, None).await, -20_000);
    assert_eq!(bal(&ctx, "gold_sales_discount", &base, None).await, 30_000);
    assert_eq!(bal(&ctx, "ar", &base, Some(&buyer)).await, 40_000);
}

/// Exam row 54 (SB-40): a past date writes only that day's history row; a future date is refused.
#[tokio::test]
async fn dated_rate_set_writes_history_only_and_refuses_the_future() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 21, "buy_minor": "95000", "sell_minor": "100000"}]}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"date": "2020-01-02", "karats": [{"karat": 21, "buy_minor": "50000", "sell_minor": "55000"}]}),
    )
    .await;
    let today = exec(&h, &h.admin, "sb_gold.rate.today", json!({})).await;
    assert_eq!(
        today["karats"][0]["sell"]["minor"],
        json!("100000"),
        "live rate untouched"
    );
    let dash = exec(&h, &h.admin, "sb_gold.dashboard.get", json!({})).await;
    let old = dash["rate_history"]
        .as_array()
        .and_then(|a| a.iter().find(|r| r["date"] == json!("2020-01-02")))
        .expect("history row for the past date");
    assert_eq!(old["sell_21"]["minor"], json!("55000"));
    let e = err(
        &h,
        "sb_gold.rate.set",
        json!({"date": "2999-01-01", "karats": [{"karat": 21, "buy_minor": "1", "sell_minor": "2"}]}),
    )
    .await;
    assert_eq!(e.code.as_str(), "validation");
}

/// Exam rows 28 and 43/84: a party's gold opening shows in its gold statement, and loose gold
/// (stock without a tag) is told apart from tagged pieces.
#[tokio::test]
async fn gold_statement_lists_the_opening_and_loose_gold_is_counted() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "ST1", "customer").await;
    let empty = exec(
        &h,
        &h.admin,
        "sb_gold.party.statement",
        json!({"party_id": a}),
    )
    .await;
    assert_eq!(empty["lines"].as_array().map(Vec::len), Some(0));
    exec(
        &h,
        &h.admin,
        "sb_gold.opening.post",
        json!({"lines": [
            {"weight": "10", "karat": 18},
            {"weight": "2", "karat": 24, "party_id": a, "side": "owes_us"}
        ]}),
    )
    .await;
    let st = exec(
        &h,
        &h.admin,
        "sb_gold.party.statement",
        json!({"party_id": a}),
    )
    .await;
    let lines = st["lines"].as_array().cloned().unwrap_or_default();
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0]["kind"], json!("opening"), "{st}");
    let all = exec(&h, &h.admin, "sb_gold.party.balances", json!({})).await;
    assert!(
        all.to_string()
            .contains(st["balance"].as_str().unwrap_or("?"))
    );
    // 10 g of 18k loose = 7.5 g fine = 8.571 g of 21k; a tagged piece does not add to it
    let dash = exec(&h, &h.admin, "sb_gold.dashboard.get", json!({})).await;
    assert!(
        dash["bulk_21"]
            .as_str()
            .is_some_and(|v| v.starts_with("8.57")),
        "{dash}"
    );
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [{"name": "Ring", "karat": 24, "weight": "1"}]}),
    )
    .await;
    let after = exec(&h, &h.admin, "sb_gold.dashboard.get", json!({})).await;
    assert_eq!(after["bulk_21"], dash["bulk_21"]);
    let status = exec(&h, &h.admin, "sb_gold.box.status", json!({})).await;
    assert_eq!(status["bulk_21"], dash["bulk_21"]);
}
/// Exam rows 31 and 72: an opening count keeps its unit cost (off the ledger) and a coin sale can
/// be paid from two boxes.
#[tokio::test]
async fn coin_cost_is_averaged_and_a_sale_can_be_split_over_two_boxes() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let iqd = unit_id(&ctx, "IQD").await.expect("unit").expect("iqd");
    let mut boxes = Vec::new();
    for (code, name) in [("S1", "Till one"), ("S2", "Till two")] {
        let acc = make(
            &ctx,
            "ledger",
            "account",
            json!({"code": format!("13{code}"), "name": name, "type": "asset", "unit": iqd.to_string()}),
        )
        .await;
        boxes.push(
            make(
                &ctx,
                "money",
                "cash_account",
                json!({"code": code, "name": name, "kind": "cash",
                       "unit": iqd.to_string(), "account": acc}),
            )
            .await,
        );
    }
    let a = party(&ctx, "SP1", "customer").await;
    let coin = exec(
        &h,
        &h.admin,
        "sb_gold.coin.save",
        json!({"name": "Bar", "weight": "10", "purity": "999", "buy_minor": "500", "sell_minor": "700"}),
    )
    .await;
    let id = coin["id"].clone();
    for (side, qty, price) in [("opening", 4, "400"), ("buy", 4, "600")] {
        exec(
            &h,
            &h.admin,
            "sb_gold.coin.move",
            json!({"side": side, "coin_id": id, "qty": qty, "party_id": a, "price_minor": price}),
        )
        .await;
    }
    let list = exec(&h, &h.admin, "sb_gold.coin.list", json!({})).await;
    assert_eq!(list[0]["stock"], json!(8));
    assert!(list[0]["unit_cost"].to_string().contains("500"), "{list}");
    assert!(
        list[0]["stock_value"].to_string().contains("4000"),
        "{list}"
    );
    let e = err(
        &h,
        "sb_gold.coin.move",
        json!({"side": "sell", "coin_id": id, "qty": 2, "party_id": a, "price_minor": "700",
               "payments": [{"account_id": boxes[0], "amount_minor": "1000"},
                            {"account_id": boxes[1], "amount_minor": "500"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.coin.overpaid");
    exec(
        &h,
        &h.admin,
        "sb_gold.coin.move",
        json!({"side": "sell", "coin_id": id, "qty": 2, "party_id": a, "price_minor": "700",
               "payments": [{"account_id": boxes[0], "amount_minor": "900"},
                            {"account_id": boxes[1], "amount_minor": "300"}]}),
    )
    .await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    // bought 4 x 600 = 2400 owed to them; sold 1400, 1200 paid at once: net we owe 2200
    assert_eq!(
        bal(&ctx, "ar", &base, Some(&a)).await + bal(&ctx, "ap", &base, Some(&a)).await,
        -2_200
    );
}

/// Exam row 72: a coin sale may be paid partly by cheque; the cheque lands in the register and
/// settles the customer's debt like a receipt.
#[tokio::test]
async fn a_coin_sale_can_be_paid_partly_by_cheque() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let iqd = unit_id(&ctx, "IQD").await.expect("unit").expect("iqd");
    let acc = make(
        &ctx,
        "ledger",
        "account",
        json!({"code": "13Q1", "name": "Till", "type": "asset", "unit": iqd.to_string()}),
    )
    .await;
    let till = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "Q1", "name": "Till", "kind": "cash", "unit": iqd.to_string(), "account": acc}),
    )
    .await;
    let a = party(&ctx, "CQ1", "customer").await;
    let coin = exec(
        &h,
        &h.admin,
        "sb_gold.coin.save",
        json!({"name": "Bar Q", "weight": "10", "purity": "999", "buy_minor": "500", "sell_minor": "700"}),
    )
    .await;
    let id = coin["id"].clone();
    exec(
        &h,
        &h.admin,
        "sb_gold.coin.move",
        json!({"side": "opening", "coin_id": id, "qty": 3, "price_minor": "400"}),
    )
    .await;
    let e = err(
        &h,
        "sb_gold.coin.move",
        json!({"side": "sell", "coin_id": id, "qty": 2, "party_id": a, "price_minor": "700",
               "payments": [{"method": "cheque", "account_id": till, "amount_minor": "1500",
                             "cheque_number": "CH-77"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.coin.overpaid");
    exec(
        &h,
        &h.admin,
        "sb_gold.coin.move",
        json!({"side": "sell", "coin_id": id, "qty": 2, "party_id": a, "price_minor": "700",
               "payments": [{"account_id": till, "amount_minor": "400"},
                            {"method": "cheque", "account_id": till, "amount_minor": "1000",
                             "cheque_number": "CH-77", "cheque_bank": "Rafidain",
                             "cheque_due_date": "2099-01-01"}]}),
    )
    .await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    // 1400 sold, 400 cash and 1000 by cheque: nothing is left owed
    assert_eq!(bal(&ctx, "ar", &base, Some(&a)).await, 0);
    let cheques = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    let text = cheques.to_string();
    assert!(
        text.contains("CH-77") && text.contains("received") && text.contains("on_hand"),
        "{text}"
    );
}

/// Eqtesad F58/F73/F28 (D19): the voucher cheque line files a real cheque through the one money
/// cheque flow: listed with its bank and due date, held on the cheques account, no cash box needed,
/// and a bounce takes the money back like any other cheque.
#[tokio::test]
async fn a_voucher_cheque_line_files_a_real_cheque_that_can_bounce() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let iqd = unit_id(&ctx, "IQD").await.expect("unit").expect("iqd");
    let acc = make(
        &ctx,
        "ledger",
        "account",
        json!({"code": "13V1", "name": "Till", "type": "asset", "unit": iqd.to_string()}),
    )
    .await;
    make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "V1", "name": "Till", "kind": "cash", "unit": iqd.to_string(), "account": acc}),
    )
    .await;
    let a = party(&ctx, "VC1", "customer").await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    // a cheque with no cash box named: it is held, and the party's debt is settled at once
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "date": "2026-12-20", "lines": [
            {"kind": "cheque_in", "amount_minor": "400000000", "cheque_number": "300123",
             "cheque_bank": "Rafidain", "cheque_due_date": "2027-01-14"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", &base, Some(&a)).await, -400_000_000);
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    let c = list
        .as_array()
        .expect("rows")
        .iter()
        .find(|c| c["number"] == "300123")
        .expect("the voucher cheque is in the register")
        .clone();
    assert_eq!(c["bank"], "Rafidain");
    assert_eq!(c["due_date"], "2027-01-14");
    assert_eq!(c["status"], "on_hand");
    assert_eq!(c["direction"], "received");
    // it bounces: the money is taken back and the party owes again
    exec(
        &h,
        &h.admin,
        "sb_money.cheque.set_status",
        json!({"id": c["id"], "status": "deposited"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_money.cheque.set_status",
        json!({"id": c["id"], "status": "bounced"}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", &base, Some(&a)).await, 0);
    // an unrelated cheque stays as it was
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "date": "2026-12-20", "lines": [
            {"kind": "cheque_in", "amount_minor": "100", "cheque_number": "500777",
             "cheque_bank": "TBI", "cheque_due_date": "2027-02-01"}
        ]}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    let other = list
        .as_array()
        .expect("rows")
        .iter()
        .find(|c| c["number"] == "500777")
        .expect("second cheque")
        .clone();
    assert_eq!(other["status"], "on_hand");
    // a number is required
    let e = err(
        &h,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [{"kind": "cheque_in", "amount_minor": "5"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.voucher.cheque_number");
}

/// Voiding a voucher that filed a cheque hands the cheque back (returned) and reverses the money;
/// a `cheque_return` line moves an existing cheque the same way (deposited cheques bounce).
#[tokio::test]
async fn a_voucher_void_and_a_cheque_return_line_take_the_cheque_back() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let iqd = unit_id(&ctx, "IQD").await.expect("unit").expect("iqd");
    let acc = make(
        &ctx,
        "ledger",
        "account",
        json!({"code": "13V2", "name": "Till", "type": "asset", "unit": iqd.to_string()}),
    )
    .await;
    let till = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "V2", "name": "Till", "kind": "cash", "unit": iqd.to_string(), "account": acc}),
    )
    .await;
    let a = party(&ctx, "VC2", "customer").await;
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    let saved = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "date": "2026-12-20", "lines": [
            {"kind": "cheque_in", "amount_minor": "900", "cheque_number": "V-1",
             "cheque_bank": "Rafidain", "account_id": till},
            {"kind": "cheque_in", "amount_minor": "300", "cheque_number": "V-2"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", &base, Some(&a)).await, -1200);
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.void",
        json!({"reason": "wrong entry", "id": saved["id"]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", &base, Some(&a)).await, 0);
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    let rows = list.as_array().expect("rows");
    assert!(
        rows.iter()
            .filter(|c| c["number"] == "V-1" || c["number"] == "V-2")
            .all(|c| c["status"] == "returned"),
        "{list}"
    );
    // a cheque handed in, deposited, then reported bad on a voucher line
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "date": "2026-12-21", "lines": [
            {"kind": "cheque_in", "amount_minor": "700", "cheque_number": "V-3"}
        ]}),
    )
    .await;
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    let v3 = list
        .as_array()
        .expect("rows")
        .iter()
        .find(|c| c["number"] == "V-3")
        .expect("V-3")
        .clone();
    exec(
        &h,
        &h.admin,
        "sb_money.cheque.set_status",
        json!({"id": v3["id"], "status": "deposited"}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", &base, Some(&a)).await, -700);
    let ret = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "date": "2026-12-22", "lines": [
            {"kind": "cheque_return", "cheque_number": "V-3"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", &base, Some(&a)).await, 0);
    let list = exec(&h, &h.admin, "sb_money.cheque.list", json!({})).await;
    let v3 = list
        .as_array()
        .expect("rows")
        .iter()
        .find(|c| c["number"] == "V-3")
        .expect("V-3")
        .clone();
    assert_eq!(v3["status"], "bounced");
    // the return cannot be undone by voiding its voucher
    let e = err(
        &h,
        "sb_gold.voucher.void",
        json!({"reason": "wrong entry", "id": ret["id"]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.voucher.cheque_return_final");
}

#[tokio::test]
async fn a_lab_is_a_party_with_the_lab_tag() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "LB1", "customer").await;
    let lab = exec(
        &h,
        &h.admin,
        "sb_party.party.create",
        json!({"name": "Aria Lab", "kind": "supplier", "roles": ["lab"]}),
    )
    .await;
    let first = exec(
        &h,
        &h.admin,
        "sb_gold.assay.receive",
        json!({"party_id": a, "lab_party_id": lab["id"], "weight": "100", "claimed": "750"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.assay.receive",
        json!({"party_id": a, "lab_party_id": lab["id"], "weight": "50", "claimed": "750"}),
    )
    .await;
    let labs = exec(&h, &h.admin, "sb_gold.lab.list", json!({})).await;
    assert_eq!(labs.as_array().map(Vec::len), Some(1));
    assert_eq!(labs[0]["name"], json!("Aria Lab"));
    assert_eq!(labs[0]["party_id"], lab["id"]);
    let list = exec(&h, &h.admin, "sb_gold.assay.list", json!({})).await;
    assert_eq!(list[0]["lab"], json!("Aria Lab"));
    assert!(first["id"].is_string());

    let plain = exec(
        &h,
        &h.admin,
        "sb_party.party.create",
        json!({"name": "Not A Lab", "kind": "supplier"}),
    )
    .await;
    let e = err(
        &h,
        "sb_gold.assay.receive",
        json!({"party_id": a, "lab_party_id": plain["id"], "weight": "10", "claimed": "750"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.lab.not_a_lab");
}

/// A fresh tenant has the setup series only (sale, journal ...): a counter sale must not need
/// any other series, and takes its number from `sale` (exam row 151).
#[tokio::test]
async fn counter_sale_numbers_from_the_sale_series_a_fresh_tenant_has() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let buyer = party(&ctx, "C7", "customer").await;
    let tag = make(
        &ctx,
        "gold",
        "tag",
        json!({"tag": "N-1", "name": "Ring", "karat": 21, "weight": "10", "status": "in_stock"}),
    )
    .await;
    let res = exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({
            "party_id": buyer,
            "tax_exempt": true,
            "lines": [{"tag_id": tag, "rate_minor": "100000"}],
            "payments": [{"method": "cash", "amount_minor": "1000000"}]
        }),
    )
    .await;
    assert!(
        res["number"].as_str().unwrap_or("").starts_with("S-"),
        "{res}"
    );
}

/// A hawale on a foreign-unit party moves both parties' balances in that unit (exam row 154).
#[tokio::test]
async fn voucher_hawale_moves_the_foreign_unit_balance_of_both_parties() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let usd = match unit_id(&ctx, "USD").await.expect("unit") {
        Some(u) => u,
        None => make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await
        .parse()
        .expect("uuid"),
    };
    let alfa = party(&ctx, "HA", "supplier").await;
    let parsezar = party(&ctx, "HP", "supplier").await;
    // Alfa's $4,000.00 is paid to Parsezar: Alfa is owed less, Parsezar is owed more, in USD
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": alfa, "lines": [
            {"kind": "money_in", "amount_minor": "400000", "third_party_id": parsezar,
             "unit_id": usd.to_string(), "base_minor": "5200000"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", "USD", Some(&alfa)).await, -400_000);
    assert_eq!(bal(&ctx, "ar", "USD", Some(&parsezar)).await, 400_000);
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    assert_eq!(bal(&ctx, "ar", &base, Some(&alfa)).await, 0);
}

/// A3: a dollar return into a dollar box settles the party's dollar balance (the party leg is in
/// the box unit), nothing is left open in dollars and nothing is booked in base for the party.
#[tokio::test]
async fn dollar_cash_return_settles_the_partys_dollar_balance() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let usd = match unit_id(&ctx, "USD").await.expect("unit") {
        Some(u) => u,
        None => make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await
        .parse()
        .expect("uuid"),
    };
    let acc = make(
        &ctx,
        "ledger",
        "account",
        json!({"code": "1297", "name": "Return dollars", "type": "asset", "unit": usd.to_string()}),
    )
    .await;
    let till = make(
        &ctx,
        "money",
        "cash_account",
        json!({"code": "D3", "name": "Return dollars", "kind": "cash",
               "unit": usd.to_string(), "account": acc}),
    )
    .await;
    let borhan = party(&ctx, "RB", "supplier").await;
    let negin = party(&ctx, "RN", "supplier").await;
    // Borhan's $5,500.00 is paid to Negin by hawale: Negin is owed 550,000 in dollars
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": borhan, "lines": [
            {"kind": "money_in", "amount_minor": "550000", "third_party_id": negin,
             "unit_id": usd.to_string(), "base_minor": "1500000000"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", "USD", Some(&negin)).await, 550_000);
    // Negin hands back her dollars in two cash returns: nothing stays open
    for amount in ["397600", "152400"] {
        exec(
            &h,
            &h.admin,
            "sb_gold.voucher.save",
            json!({"party_id": negin, "lines": [
                {"kind": "money_in", "amount_minor": amount, "account_id": till,
                 "base_minor": "1000000"}
            ]}),
        )
        .await;
    }
    let usd_open =
        bal(&ctx, "ar", "USD", Some(&negin)).await + bal(&ctx, "ap", "USD", Some(&negin)).await;
    assert_eq!(usd_open, 0, "her dollars are settled in dollars");
    let base = sarbast_gold::common::base_code(&ctx).await.expect("base");
    assert_eq!(
        bal(&ctx, "ar", &base, Some(&negin)).await + bal(&ctx, "ap", &base, Some(&negin)).await,
        0,
        "no base-unit leg for her"
    );
}

/// Exam row 133: the chart of a gold company carries a default discount account that a manual
/// journal can pick (G-4004, expense).
#[tokio::test]
async fn gold_chart_has_a_default_discount_account() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let alfa = party(&ctx, "DA", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": alfa, "lines": [{"kind": "note", "note": "open the books"}]}),
    )
    .await;
    let chart = exec(&h, &h.admin, "sb_ledger.account.list", json!({})).await;
    let rows = chart["accounts"]
        .as_array()
        .or(chart.as_array())
        .expect("chart rows");
    let found = rows
        .iter()
        .find(|r| r["code"] == "G-4004")
        .expect("the discount account is in the chart");
    assert_eq!(found["type"], "expense");
}

/// The screens name the unit by its code: a hawale told in `unit: "USD"` moves the same balances.
#[tokio::test]
async fn voucher_hawale_takes_the_unit_by_code() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    if unit_id(&ctx, "USD").await.expect("unit").is_none() {
        make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await;
    }
    let alfa = party(&ctx, "UA", "supplier").await;
    let parsezar = party(&ctx, "UP", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": alfa, "lines": [
            {"kind": "money_in", "amount_minor": "250000", "third_party_id": parsezar,
             "unit": "USD", "base_minor": "3250000"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "ar", "USD", Some(&alfa)).await, -250_000);
    assert_eq!(bal(&ctx, "ar", "USD", Some(&parsezar)).await, 250_000);
}

/// A packet taken in for the lab with no party leaves no party balance to clear: the melted
/// gold handed to someone else later only moves stock and that party (exam row 156).
#[tokio::test]
async fn conditional_gold_without_a_party_leaves_no_party_balance() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let payee = party(&ctx, "AF", "supplier").await;
    let got = exec(
        &h,
        &h.admin,
        "sb_gold.assay.receive",
        json!({"weight": "10", "claimed": "750", "date": "2026-03-01"}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 7_500);
    exec(
        &h,
        &h.admin,
        "sb_gold.assay.result",
        json!({"id": got["id"], "purity": "720", "weight_after": "10", "date": "2026-03-02"}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 7_200);
    // the melted gold is handed to a party: stock out, their balance moves, nobody else does
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": payee, "lines": [
            {"kind": "gold_out", "weight": "10", "karat": 24, "fineness": "720", "wage_minor": "0"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 0);
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&payee)).await, 7_200);
}

#[tokio::test]
async fn gold_items_are_one_master_for_untagged_tagged_coin_and_ingot() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.item.save",
        json!({"code": "BR-M", "name": "Machine bangle", "form": "untagged", "karat": 21,
            "unit": "gram", "wage_mode": "per_gram", "wage_minor": "3000", "group": "Bangles"}),
    )
    .await;
    let ring = exec(
        &h,
        &h.admin,
        "sb_gold.item.save",
        json!({"code": "R-18", "name": "Plain ring", "form": "tagged", "karat": 18, "weight": "4",
            "wage_mode": "per_gram", "wage_minor": "5000", "group": "Rings", "barcode": "123"}),
    )
    .await;

    let e = err(
        &h,
        "sb_gold.item.save",
        json!({"code": "BR-M", "name": "Again", "form": "untagged", "karat": 21}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.item.code_duplicate");
    let e = err(
        &h,
        "sb_gold.item.save",
        json!({"code": "X-1", "name": "Dup barcode", "form": "tagged", "karat": 18, "barcode": "123"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.item.barcode_duplicate");
    let e = err(
        &h,
        "sb_gold.item.save",
        json!({"id": ring["id"], "code": "R-19", "name": "Plain ring", "form": "tagged", "karat": 18}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.item.code_locked");

    exec(
        &h,
        &h.admin,
        "sb_gold.item.save",
        json!({"code": "ING-10", "name": "10 g ingot", "form": "ingot", "karat": 24, "weight": "10"}),
    )
    .await;
    let coins = exec(&h, &h.admin, "sb_gold.coin.list", json!({})).await;
    assert!(
        coins
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["item_code"] == json!("ING-10")),
        "ingot item made a coin"
    );

    let res = exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [{"item_code": "R-18"}, {"item_code": "R-18", "weight": "5"}]}),
    )
    .await;
    assert_eq!(res["tags"].as_array().unwrap().len(), 2);
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let tags = tags.as_array().unwrap();
    assert!(tags.iter().all(|t| t["item_code"] == json!("R-18")));
    let e = err(
        &h,
        "sb_gold.tag.intake",
        json!({"rows": [{"item_code": "BR-M"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.item.not_taggable");
    let e = err(
        &h,
        "sb_gold.tag.intake",
        json!({"rows": [{"item_code": "NOPE", "name": "x", "karat": 18, "weight": "1"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.item.unknown");

    exec(
        &h,
        &h.admin,
        "sb_gold.item.set_active",
        json!({"id": ring["id"], "active": false}),
    )
    .await;
    let e = err(
        &h,
        "sb_gold.tag.intake",
        json!({"rows": [{"item_code": "R-18"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.item.unknown");
    let list = exec(&h, &h.admin, "sb_gold.item.list", json!({})).await;
    let r18 = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["code"] == "R-18")
        .unwrap();
    assert_eq!(r18["active"], json!(false));
    assert_eq!(r18["on_hand"], json!(2));
}

#[tokio::test]
async fn gold_item_migrate_links_existing_tags_and_coins_once() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"rows": [
            {"name": "Ring", "karat": 18, "weight": "4", "base_code": "R10"},
            {"name": "Ring", "karat": 18, "weight": "4", "base_code": "R10"},
            {"name": "Chain", "karat": 21, "weight": "9"}
        ]}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.tag.intake",
        json!({"label_only": true, "rows": [{"tag": "L-1", "name": "Sample", "karat": 18, "weight": "2"}]}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.coin.save",
        json!({"name": "Emami", "weight": "8.133", "purity": "900"}),
    )
    .await;
    let before = exec(&h, &h.admin, "sb_gold.item.list", json!({})).await;
    assert_eq!(before["unlinked"]["tags"], json!(4));
    assert_eq!(before["unlinked"]["coins"], json!(1));

    let done = exec(&h, &h.admin, "sb_gold.item.migrate", json!({})).await;
    assert_eq!(done["tags"], json!(4));
    assert_eq!(done["coins"], json!(1));
    let after = exec(&h, &h.admin, "sb_gold.item.list", json!({})).await;
    assert_eq!(after["unlinked"]["tags"], json!(0));
    assert_eq!(after["unlinked"]["coins"], json!(0));
    let n = after["items"].as_array().unwrap().len();
    assert!(n >= 3);

    let again = exec(&h, &h.admin, "sb_gold.item.migrate", json!({})).await;
    assert_eq!(again["tags"], json!(0));
    assert_eq!(again["items"], json!(0));
    let list = exec(&h, &h.admin, "sb_gold.item.list", json!({})).await;
    assert_eq!(list["items"].as_array().unwrap().len(), n);

    exec(
        &h,
        &h.admin,
        "sb_gold.item.save",
        json!({"code": "S-1", "name": "Sample ring", "form": "tagged", "karat": 18, "weight": "2"}),
    )
    .await;
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let l1 = tags
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["tag"] == "L-1")
        .unwrap()
        .clone();
    exec(
        &h,
        &h.admin,
        "sb_gold.item.link_tags",
        json!({"item_code": "S-1", "tag_ids": [l1["id"]]}),
    )
    .await;
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    let l1 = tags
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["tag"] == "L-1")
        .unwrap();
    assert_eq!(l1["item_code"], json!("S-1"));
    assert_eq!(l1["status"], json!("label_only"));
}

#[tokio::test]
async fn voucher_line_links_a_made_goods_item_and_drafts_are_kept_then_posted_or_dropped() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "D1", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.item.save",
        json!({"code": "MG-1", "name": "Made bangle", "form": "untagged", "karat": 21}),
    )
    .await;

    // the item code must exist and is kept on the row
    let e = err(
        &h,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [
            {"kind": "gold_in", "weight": "2", "karat": 21, "wage_minor": "0", "item_code": "NOPE"}]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.item.unknown");

    // a draft posts nothing and does not show in the voucher list
    let kept = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save_draft",
        json!({"party_id": a, "lines": [
            {"kind": "gold_in", "weight": "2", "karat": 21, "wage_minor": "0", "item_code": "MG-1"}]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, 0);
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    assert_eq!(list.as_array().map_or(9, Vec::len), 0);
    let drafts = exec(&h, &h.admin, "sb_gold.voucher.drafts", json!({})).await;
    assert_eq!(drafts.as_array().map_or(9, Vec::len), 1);

    // posting the draft books it and it leaves the drafts
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.post_draft",
        json!({"id": kept["id"]}),
    )
    .await;
    assert_ne!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, 0);
    let drafts = exec(&h, &h.admin, "sb_gold.voucher.drafts", json!({})).await;
    assert_eq!(drafts.as_array().map_or(9, Vec::len), 0);
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    assert_eq!(list.as_array().map_or(9, Vec::len), 1);
    let e = err(&h, "sb_gold.voucher.post_draft", json!({"id": kept["id"]})).await;
    assert_eq!(e.errors[0].code, "gold.voucher.not_draft");

    // a dropped draft books nothing and stays out of both lists
    let second = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save_draft",
        json!({"party_id": a, "lines": [{"kind": "note", "note": "later"}]}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.discard_draft",
        json!({"id": second["id"]}),
    )
    .await;
    let drafts = exec(&h, &h.admin, "sb_gold.voucher.drafts", json!({})).await;
    assert_eq!(drafts.as_array().map_or(9, Vec::len), 0);
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    assert_eq!(list.as_array().map_or(9, Vec::len), 1);
}

#[tokio::test]
async fn claimed_purity_rounds_half_up_not_down() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "AR1", "customer").await;
    let b = party(&ctx, "AR2", "customer").await;
    let lab = exec(
        &h,
        &h.admin,
        "sb_gold.lab.save",
        json!({"name": "Lab round"}),
    )
    .await;
    // 100 g claimed at 916.67 per mille: 91.667 g fine -> 9167 bp -> 91.670 g (was 9166 -> 91.660)
    exec(
        &h,
        &h.admin,
        "sb_gold.assay.receive",
        json!({"party_id": a, "lab_id": lab["id"], "weight": "100", "claimed": "916.67"}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await, -91_670);
    // 100 g claimed at 741.25 per mille -> 7413 bp (was 7412)
    let got = exec(
        &h,
        &h.admin,
        "sb_gold.assay.receive",
        json!({"party_id": b, "lab_id": lab["id"], "weight": "100", "claimed": "741.25"}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&b)).await, -74_130);
    // the lab result is rounded the same way: 99.5 g at 741.25 -> 7413 bp -> 73.759 g
    exec(
        &h,
        &h.admin,
        "sb_gold.assay.result",
        json!({"id": got["id"], "purity": "741.25", "weight_after": "99.5"}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&b)).await, -73_759);
}

#[tokio::test]
async fn tag_profit_net_is_revenue_minus_the_full_piece_cost() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 21, "buy_minor": "85000", "sell_minor": "90000"}]}),
    )
    .await;
    // the piece cost the shop 1,000,000 in all; sold for metal 900,000 + wage 150,000
    let tag = make(
        &ctx,
        "gold",
        "tag",
        json!({"tag": "TP-1", "name": "Ring", "karat": 21, "weight": "10",
               "status": "in_stock", "cost_minor": "1000000"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({"lines": [{"tag_id": tag, "rate_minor": "90000", "wage_minor": "150000"}],
               "payments": [{"method": "cash", "amount_minor": "1050000"}]}),
    )
    .await;
    let p = exec(&h, &h.admin, "sb_gold.report.tag_profit", json!({})).await;
    assert_eq!(p["rows"][0]["metal"]["minor"], json!("900000"));
    assert_eq!(p["rows"][0]["cost"]["minor"], json!("1000000"));
    // 1,050,000 taken - 1,000,000 cost = +50,000 (was wage - cost = -850,000)
    assert_eq!(p["rows"][0]["net"]["minor"], json!("50000"));
    assert_eq!(p["totals"]["net"]["minor"], json!("50000"));
}

/// A party that gave 120 g of 18k (90,000 mg fine) and already fixed 52.3 g at 735 (A6: exactly
/// 38,440.5 mg, half-even 38,440), so 51,560 mg of fine metal stays open.
async fn a6_party(h: &Harness, ctx: &Ctx, code: &str) -> String {
    let smith = party(ctx, code, "supplier").await;
    exec(
        h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "120", "karat": 18,
               "wage_minor": "0"}),
    )
    .await;
    exec(
        h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "weight": "52.3", "fineness": "735", "rate_minor": "100000"}),
    )
    .await;
    assert_eq!(
        bal(ctx, "gold_party", "XAU-MG", Some(&smith)).await,
        -90_000 + 38_440
    );
    smith
}

/// FAM-5 (G2, A5): a fixing of the whole balance told in weight closes it to exactly zero when the
/// weight is within 1 mg, whichever way the last digit was typed.
#[tokio::test]
async fn fixing_the_whole_balance_leaves_no_milligram() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    for (i, w) in ["68.746", "68.747"].iter().enumerate() {
        let smith = a6_party(&h, &ctx, &format!("A6{i}")).await;
        exec(
            &h,
            &h.admin,
            "sb_gold.fixing.create",
            json!({"party_id": smith, "weight": w, "karat": 18, "rate_minor": "100000"}),
        )
        .await;
        assert_eq!(
            bal(&ctx, "gold_party", "XAU-MG", Some(&smith)).await,
            0,
            "{w}"
        );
    }
    // 1 mg short: posts its own fine weight and leaves 1 mg
    let smith = a6_party(&h, &ctx, "A62").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "weight": "68.745", "karat": 18, "rate_minor": "100000"}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&smith)).await, -1);
    // above the balance beyond the tolerance stays refused
    let smith = a6_party(&h, &ctx, "A63").await;
    let e = err(
        &h,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "weight": "68.8", "karat": 18, "rate_minor": "100000"}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.fixing.above_balance");
}

/// `close_all` closes the balance without a weight; the entered purity is stored and shown (F32).
#[tokio::test]
async fn close_all_closes_the_balance_and_keeps_the_entered_purity() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let smith = a6_party(&h, &ctx, "CA1").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "close_all": true, "fineness": "995",
               "rate_minor": "100000"}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_party", "XAU-MG", Some(&smith)).await, 0);
    let recs = st::list(&ctx, "gold", "fixing", None, &[], 10)
        .await
        .expect("list");
    let last = recs
        .iter()
        .find(|r| r.get("close_all") == Some(&json!(true)))
        .expect("close_all fixing");
    assert_eq!(last["purity_bp"], json!("9950"));
    // the legacy field name still works and means the same weight
    let other = party(&ctx, "CA2", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": other, "direction": "receive", "weight": "10", "karat": 21,
               "wage_minor": "0"}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": other, "grams_21": "4", "rate_minor": "1000"}),
    )
    .await;
}

/// FAM-13 (F45): voiding a fixing reverses its entry, brings the party's metal back and is safe to repeat.
#[tokio::test]
async fn voiding_a_fixing_restores_the_open_metal() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let smith = a6_party(&h, &ctx, "FV1").await;
    let before = bal(&ctx, "gold_party", "XAU-MG", Some(&smith)).await;
    let made = exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "weight": "10", "karat": 18, "rate_minor": "100000"}),
    )
    .await;
    assert!(
        made["number"].is_string(),
        "the fixing returns its document number"
    );
    assert_ne!(
        bal(&ctx, "gold_party", "XAU-MG", Some(&smith)).await,
        before
    );
    let id = made["id"].as_str().expect("id").to_string();
    for _ in 0..2 {
        exec(
            &h,
            &h.admin,
            "sb_gold.fixing.void",
            json!({"id": id, "reason": "typed twice"}),
        )
        .await;
        assert_eq!(
            bal(&ctx, "gold_party", "XAU-MG", Some(&smith)).await,
            before
        );
    }
    let rec = st::get(&ctx, "gold", "fixing", id.parse().expect("uuid"))
        .await
        .expect("get");
    assert_eq!(rec["state"], json!("void"));
}

/// FAM-5 purity (F25, F6, A4): an opening line may be told by fineness, and `stock_by_purity` tells
/// the fine stock at each asked purity at milligram precision.
#[tokio::test]
async fn stock_by_purity_tells_the_fine_stock_at_each_purity() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    // 4000 g of pure gold in stock, told once by karat and once by fineness
    exec(
        &h,
        &h.admin,
        "sb_gold.opening.post",
        json!({"lines": [
            {"weight": "2000", "karat": 24},
            {"weight": "2000", "fineness": "1000"}
        ]}),
    )
    .await;
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 4_000_000);
    let rep = exec(
        &h,
        &h.admin,
        "sb_gold.report.stock_by_purity",
        json!({"purities": [750, 995, "21k"]}),
    )
    .await;
    let rows = rep["rows"].as_array().cloned().unwrap_or_default();
    let on = |item: &str| {
        rows.iter()
            .find(|r| r["item"] == json!(item))
            .map(|r| r["on_hand"].as_str().unwrap_or("").to_string())
    };
    assert_eq!(on("750").as_deref(), Some("5333.333"));
    assert_eq!(on("995").as_deref(), Some("4020.101"));
    assert_eq!(on("21k").as_deref(), Some("4571.429"));
    assert_eq!(rep["ref_karat"], json!(21));
}

/// Eqtesad FAM-9 (D8): the gold accounts take the books' own names from the setup language, and a
/// key without a name keeps its English default.
#[tokio::test]
async fn gold_accounts_take_the_names_the_setup_language_sent() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let company = st::list(&ctx, "setup", "company", None, &[], 1)
        .await
        .expect("company")
        .remove(0);
    st::update(
        &ctx,
        "setup",
        "company",
        st::id_of(&company).expect("id"),
        st::version_of(&company),
        &st::rec(json!({ "system_names": { "gold_stock": "موجودی طلا" } })),
        &[],
    )
    .await
    .expect("system_names");
    let a = party(&ctx, "SN1", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [
            {"kind": "buy", "weight": "10", "karat": 18, "amount_minor": "1000"}
        ]}),
    )
    .await;
    let name_of = |key: &'static str| {
        let ctx = &ctx;
        async move {
            st::find_one(ctx, "ledger", "account", json!({ "system_key": key }))
                .await
                .expect("account")
                .and_then(|r| st::str_of(&r, "name").map(str::to_string))
        }
    };
    assert_eq!(name_of("gold_stock").await.as_deref(), Some("موجودی طلا"));
    assert_eq!(
        name_of("gold_purchases").await.as_deref(),
        Some("Gold purchases"),
        "a key the shop did not name keeps its default"
    );
}

/// Eqtesad FAM-4: a gold line may carry the books' own valuation in another currency; the position
/// report uses it, and a receipt with no value at all is held at the running average.
#[tokio::test]
async fn position_cost_uses_the_valuation_a_line_carries_and_holds_unpriced_at_average() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    if unit_id(&ctx, "USD").await.expect("unit").is_none() {
        make(
            &ctx,
            "ledger",
            "unit",
            json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
        )
        .await;
    }
    let a = party(&ctx, "PC1", "supplier").await;
    let buy = |cost: Option<&str>| {
        let mut l = json!({"kind": "buy", "weight": "10", "karat": 18, "amount_minor": "5000000"});
        if let Some(c) = cost {
            l["cost_unit"] = json!("USD");
            l["cost_minor"] = json!(c);
        }
        json!({"party_id": a, "lines": [l]})
    };
    // 7.5 g fine for 1,000.00 USD, then 7.5 g fine for 1,200.00 USD: 2,200.00 over 15 g fine
    exec(&h, &h.admin, "sb_gold.voucher.save", buy(Some("100000"))).await;
    exec(&h, &h.admin, "sb_gold.voucher.save", buy(Some("120000"))).await;
    let r = exec(
        &h,
        &h.admin,
        "sb_gold.report.position_cost",
        json!({"unit": "USD"}),
    )
    .await;
    let row = &r["rows"][0];
    assert_eq!(row["on_hand"], json!("20"));
    assert_eq!(row["cost"], json!("2200.00"));
    assert_eq!(row["avg_cost"], json!("110"));
    assert_eq!(r["unpriced_receipts"], json!(0));
    // no valuation and no rate table: held at the average, which stays put
    exec(&h, &h.admin, "sb_gold.voucher.save", buy(None)).await;
    let r = exec(
        &h,
        &h.admin,
        "sb_gold.report.position_cost",
        json!({"unit": "USD"}),
    )
    .await;
    assert_eq!(r["unpriced_receipts"], json!(1));
    assert_eq!(r["rows"][0]["avg_cost"], json!("110"));
    assert_eq!(r["rows"][0]["cost"], json!("3300.00"));
}

/// Eqtesad FAM-4 (D16): gold on hand at moving-average cost is an asset in the trial balance and
/// the balance sheet, and the balance sheet total equals the trial balance total.
#[tokio::test]
async fn gold_inventory_is_an_asset_and_the_balance_sheet_agrees_with_the_trial_balance() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "INV1", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [
            {"kind": "buy", "weight": "10", "karat": 18, "amount_minor": "5000000"}]}),
    )
    .await;
    let tb = exec(
        &h,
        &h.admin,
        "sb_ledger.report.trial_balance",
        json!({"from":"2000-01-01","to":"2099-12-31"}),
    )
    .await;
    let rows = tb["rows"].as_array().expect("rows");
    let inv = rows
        .iter()
        .find(|r| r["name"] == "Gold inventory (at cost)")
        .expect("inventory row in the trial balance");
    assert_eq!(inv["debit"]["minor"], json!("5000000"));
    assert_eq!(
        tb["totals"]["debit"]["minor"],
        tb["totals"]["credit"]["minor"]
    );
    let bs = exec(
        &h,
        &h.admin,
        "sb_ledger.report.balance_sheet",
        json!({"from":"2000-01-01","to":"2099-12-31"}),
    )
    .await;
    assert_eq!(
        bs["total_assets"]["minor"],
        bs["total_liabilities_equity"]["minor"]
    );
    assert!(
        bs["rows"]
            .as_array()
            .expect("rows")
            .iter()
            .any(|r| r["section"] == "assets" && r["name"] == "Gold inventory (at cost)")
    );
}

/// F37 / F76: stock bought and not yet sold is inventory, not a loss: the box status profit is 0.
#[tokio::test]
async fn box_status_profit_is_zero_when_gold_is_only_bought() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "INV2", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": a, "lines": [
            {"kind": "buy", "weight": "10", "karat": 18, "amount_minor": "5000000"}]}),
    )
    .await;
    let b = exec(&h, &h.admin, "sb_gold.box.status", json!({})).await;
    assert_eq!(b["money_profit"]["minor"], json!("0"), "{b}");
}

/// The balance sheet of the whole period, checked against the trial balance: the amount of `name`
/// (0 when the row is missing).
async fn metal_row(h: &Harness, name: &str) -> i128 {
    let period = json!({"from": "2000-01-01", "to": "2099-12-31"});
    let tb = exec(
        h,
        &h.admin,
        "sb_ledger.report.trial_balance",
        period.clone(),
    )
    .await;
    assert_eq!(
        tb["totals"]["debit"]["minor"],
        tb["totals"]["credit"]["minor"]
    );
    let bs = exec(h, &h.admin, "sb_ledger.report.balance_sheet", period).await;
    assert_eq!(
        bs["total_assets"]["minor"], bs["total_liabilities_equity"]["minor"],
        "{bs}"
    );
    bs["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .find(|r| r["name"] == name)
        .map_or(0, |r| {
            r["amount"]["minor"]
                .as_str()
                .expect("minor")
                .parse()
                .expect("number")
        })
}

async fn money_profit(h: &Harness) -> Value {
    exec(h, &h.admin, "sb_gold.box.status", json!({})).await["money_profit"]["minor"].clone()
}

async fn set_rate_21(h: &Harness, rate: &str) {
    exec(
        h,
        &h.admin,
        "sb_gold.rate.set",
        json!({"karats": [{"karat": 21, "buy_minor": rate, "sell_minor": rate}]}),
    )
    .await;
}

const ON_HAND: &str = "Gold inventory (at cost)";
const DUE_FROM: &str = "Gold owed by parties";
const DUE_TO: &str = "Gold owed to parties";
const CAPITAL: &str = "Gold opening capital (at value)";

/// Metal taken on account is stock and a debt of the same value, never a profit; the fixing then
/// shows only the difference between the fixed price and the value it was booked at.
#[tokio::test]
async fn metal_on_account_is_a_debt_and_only_the_fixing_difference_is_a_result() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    set_rate_21(&h, "100000").await;
    let smith = party(&ctx, "VAL1", "supplier").await;
    // 8.75 g of 24k = 10 g of 21k: 1,000,000 at the rate of the day
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": smith, "lines": [
            {"kind": "gold_in", "weight": "8.75", "karat": 24, "wage_minor": "0"}]}),
    )
    .await;
    assert_eq!(metal_row(&h, ON_HAND).await, 1_000_000);
    assert_eq!(metal_row(&h, DUE_TO).await, 1_000_000);
    assert_eq!(money_profit(&h).await, json!("0"));

    // fixed at 90,000 a gram: the debt of 1,000,000 is settled for 900,000
    exec(
        &h,
        &h.admin,
        "sb_gold.fixing.create",
        json!({"party_id": smith, "grams_21": "10", "rate_minor": "90000"}),
    )
    .await;
    assert_eq!(metal_row(&h, ON_HAND).await, 1_000_000);
    assert_eq!(metal_row(&h, DUE_TO).await, 0);
    assert_eq!(money_profit(&h).await, json!("100000"));
}

/// Wholesale metal: what is given out on account leaves at its cost and is owed at that cost.
#[tokio::test]
async fn wholesale_metal_given_on_account_is_owed_at_its_cost() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    set_rate_21(&h, "100000").await;
    let from = party(&ctx, "VAL2", "supplier").await;
    let to = party(&ctx, "VAL3", "customer").await;
    for (p, dir, weight) in [(&from, "receive", "20"), (&to, "issue", "5")] {
        exec(
            &h,
            &h.admin,
            "sb_gold.wholesale.tx",
            json!({"party_id": p, "direction": dir, "weight": weight, "karat": 21,
                   "wage_minor": "0"}),
        )
        .await;
    }
    assert_eq!(metal_row(&h, ON_HAND).await, 1_500_000);
    assert_eq!(metal_row(&h, DUE_FROM).await, 500_000);
    assert_eq!(metal_row(&h, DUE_TO).await, 2_000_000);
    assert_eq!(money_profit(&h).await, json!("0"));
}

/// Opening metal is capital and a tag intake from a supplier is a debt: neither is a profit.
#[tokio::test]
async fn opening_metal_is_capital_and_a_tag_intake_is_a_debt() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    set_rate_21(&h, "100000").await;
    let owes = party(&ctx, "VAL4", "customer").await;
    let owed = party(&ctx, "VAL5", "supplier").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.opening.post",
        json!({"lines": [
            {"weight": "10", "karat": 21},
            {"weight": "2", "karat": 21, "party_id": owes, "side": "owes_us"},
            {"weight": "1", "karat": 21, "party_id": owed, "side": "we_owe"}
        ]}),
    )
    .await;
    assert_eq!(metal_row(&h, ON_HAND).await, 1_000_000);
    assert_eq!(metal_row(&h, DUE_FROM).await, 200_000);
    assert_eq!(metal_row(&h, DUE_TO).await, 100_000);
    assert_eq!(metal_row(&h, CAPITAL).await, 1_100_000);
    assert_eq!(money_profit(&h).await, json!("0"));

    // from a supplier: a debt; without one: opening stock
    for (p, weight) in [(Some(&owed), "4"), (None, "3")] {
        exec(
            &h,
            &h.admin,
            "sb_gold.tag.intake",
            json!({"party_id": p, "rows": [{"name": "Ring", "karat": 21, "weight": weight}]}),
        )
        .await;
    }
    assert_eq!(metal_row(&h, ON_HAND).await, 1_700_000);
    assert_eq!(metal_row(&h, DUE_TO).await, 500_000);
    assert_eq!(metal_row(&h, CAPITAL).await, 1_400_000);
    assert_eq!(money_profit(&h).await, json!("0"));
}

/// Eqtesad Phase 2: counter sale and wholesale refuse a header key the server does not read.
#[tokio::test]
async fn counter_and_wholesale_refuse_unknown_fields() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let smith = party(&ctx, "W-STRICT", "supplier").await;
    let e = err(
        &h,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "receive", "weight": "1", "karat": 24,
               "typo_field": 1}),
    )
    .await;
    assert_eq!(e.code, "validation", "{e}");
    assert_eq!(e.errors[0].path, "typo_field");
    let e = err(
        &h,
        "sb_gold.counter.complete",
        json!({"lines": [{"weight": "1", "karat": 18, "rate_minor": "1", "wage_minor": "0"}],
               "typo_field": 1}),
    )
    .await;
    assert_eq!(e.errors[0].path, "typo_field");
}

/// F77 / G-B16: the profile reports on about 2k vouchers. Opt in with `SARBAST_BENCH=1` (seeding
/// takes a while); prints the timings and a digest of each report so a change can be compared with
/// the previous output byte for byte.
#[tokio::test]
async fn profile_reports_on_two_thousand_vouchers_are_fast_and_stable() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let n: usize = if std::env::var("SARBAST_BENCH").is_ok() {
        2000
    } else {
        40
    };
    let a = party(&ctx, "B1", "customer").await;
    for i in 0..n {
        let date = format!("2026-{:02}-{:02}", 1 + i % 12, 1 + i % 27);
        let lines = if i % 2 == 0 {
            json!([{"kind": "buy", "weight": "3", "karat": 18, "rate_minor": "70000"}])
        } else {
            json!([
                {"kind": "gold_in", "weight": "2", "karat": 21, "wage_minor": "0"},
                {"kind": "sell", "weight": "1", "karat": 18, "rate_minor": "80000"}
            ])
        };
        exec(
            &h,
            &h.admin,
            "sb_gold.voucher.save",
            json!({"party_id": a, "date": date, "lines": lines}),
        )
        .await;
    }
    for (cap, input) in [
        ("sb_gold.report.melted", json!({})),
        ("sb_gold.report.melted_profit", json!({})),
        (
            "sb_gold.report.melted_profit",
            json!({"from": "2026-03-01", "to": "2026-06-30"}),
        ),
        ("sb_gold.report.made_turnover", json!({})),
        ("sb_gold.report.made_stones", json!({})),
        ("sb_gold.report.tag_profit", json!({})),
        ("sb_gold.report.party_balances", json!({})),
        ("sb_gold.report.position_cost", json!({})),
        ("sb_gold.report.coin_count", json!({})),
        ("sb_gold.report.stock_by_karat", json!({})),
        ("sb_gold.report.conditional", json!({})),
    ] {
        let t = std::time::Instant::now();
        let out = exec(&h, &h.admin, cap, input).await;
        let s = out.to_string();
        let digest = s.bytes().fold(0u64, |d, b| {
            d.wrapping_mul(1_099_511_628_211) ^ u64::from(b)
        });
        println!(
            "BENCH {cap} n={n} {:?} len={} digest={digest:x}",
            t.elapsed(),
            s.len()
        );
    }
}

/// RD-6: `voucher.save` returns the saved document in the `voucher.list` row shape, so a screen can
/// show it at once; a replay of the same key returns the same document.
#[tokio::test]
async fn voucher_save_returns_the_saved_document_like_the_list_row() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let p = party(&ctx, "RD6", "customer").await;
    let saved = exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": p, "date": "2026-03-05", "note": "rd6",
               "lines": [{"kind": "sell", "weight": "2", "karat": 18, "rate_minor": "80000"}]}),
    )
    .await;
    let doc = &saved["voucher"];
    assert_eq!(doc["id"], saved["id"]);
    assert_eq!(doc["number"], saved["number"]);
    assert_eq!(doc["date"], json!("2026-03-05"));
    assert_eq!(doc["note"], json!("rd6"));
    assert_eq!(doc["lines"], json!(1));
    assert_eq!(doc["void"], json!(false));
    assert_eq!(doc["party"], json!("Party RD6"));
    // the list shows exactly the same row
    let list = exec(&h, &h.admin, "sb_gold.voucher.list", json!({})).await;
    assert_eq!(list.as_array().map(Vec::len), Some(1));
    assert_eq!(&list[0], doc);
}

/// Everything the gold screens send is kept and comes back (the strict schemas used to refuse it).
#[tokio::test]
async fn details_typed_on_the_gold_screens_are_kept() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let run = async |cap: &str, input: Value| exec(&h, &h.admin, cap, input).await;

    let conversion = json!({"kind": "out", "weight": "10", "purity": "750", "doc_number": "77",
        "doc_type": "misc_to_made", "item_name": "Scrap", "qty": "3", "packet_no": "P-9",
        "to_weight": "8.5", "to_purity": "875", "to_name": "Ring", "to_qty": "2", "fee_minor": "4000"});
    let made = run("sb_gold.conversion.post", conversion.clone()).await;
    assert_eq!(made["number"], "77");
    let e = err(&h, "sb_gold.conversion.post", conversion).await;
    assert_eq!(e.errors[0].code, "gold.error.conversion.number_taken");
    let line = run("sb_gold.conversion.list", json!({})).await["lines"][0].clone();
    for (k, v) in [
        ("doc_type", "misc_to_made"),
        ("item_name", "Scrap"),
        ("qty", "3"),
        ("packet_no", "P-9"),
        ("to_weight", "8.5"),
        ("to_purity", "875.0"),
        ("to_name", "Ring"),
        ("to_qty", "2"),
        ("fee_minor", "4000"),
    ] {
        assert_eq!(line[k], v, "{k}");
    }

    let coin = json!({"name": "Half", "weight": "4.066", "purity": "900", "buy_minor": "1",
        "sell_minor": "2", "metal": "silver", "kind": "bar", "coin_type": "half", "hide_in_split": true});
    let id = run("sb_gold.coin.save", coin).await["id"].clone();
    // the price screen sends the prices only: the rest stays
    let prices = json!({"id": id, "name": "Half", "weight": "4.066", "purity": "900",
        "buy_minor": "5", "sell_minor": "6"});
    run("sb_gold.coin.save", prices).await;
    let coin = run("sb_gold.coin.list", json!({})).await[0].clone();
    assert_eq!(
        (&coin["metal"], &coin["kind"], &coin["coin_type"]),
        (&json!("silver"), &json!("bar"), &json!("half"))
    );
    assert_eq!(coin["hide_in_split"], true);

    let stone = json!({"name": "Ruby", "currency": "USD", "buy_minor": "1", "sell_minor": "2"});
    let id = run("sb_gold.stone.save", stone).await["id"].clone();
    let stones = run("sb_gold.stone.list", json!({})).await;
    assert_eq!(stones[0]["currency"], "USD");
    let doc = json!({"side": "opening", "stone_id": id, "carats": "2", "count": 4, "size": "2mm",
        "color": "red", "cut": "oval", "weight_effect": "counts", "setting_fee_minor": "500"});
    run("sb_gold.stone.move", doc).await;
    let doc = run("sb_gold.stone.history", json!({})).await[0].clone();
    assert_eq!(doc["count"], 4);
    for (k, v) in [
        ("size", "2mm"),
        ("color", "red"),
        ("cut", "oval"),
        ("weight_effect", "counts"),
        ("setting_fee_minor", "500"),
    ] {
        assert_eq!(doc[k], v, "{k}");
    }
}

#[tokio::test]
async fn platers_have_one_fee_per_colour_and_alloy_sheets_are_numbered() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let run = async |cap: &str, input: Value| exec(&h, &h.admin, cap, input).await;
    let plater = party(&ctx, "PL1", "supplier").await;
    let fee =
        |minor: &str| json!({"plater_party_id": plater, "color": "white", "fee_minor": minor});
    let first = run("sb_gold.plater_fee.save", fee("100")).await;
    let second = run("sb_gold.plater_fee.save", fee("120")).await;
    assert_eq!(first["id"], second["id"]);
    let fees = run("sb_gold.plater_fee.list", json!({})).await;
    assert_eq!(fees.as_array().unwrap().len(), 1);
    assert_eq!(fees[0]["fee"]["minor"], "120");
    let mut gone = fee("120");
    gone["hidden"] = json!(true);
    run("sb_gold.plater_fee.save", gone).await;
    assert_eq!(run("sb_gold.plater_fee.list", json!({})).await, json!([]));

    let sheet = json!({"lines": [{"weight": "10", "purity": "740"}, {"weight": "5.5", "purity": "760"}],
        "base": "750", "ingot": "999.9", "silver_share": "50"});
    assert_eq!(
        run("sb_gold.alloy.save", sheet.clone()).await["number"],
        "AL-0001"
    );
    assert_eq!(run("sb_gold.alloy.save", sheet).await["number"], "AL-0002");
    let sheets = run("sb_gold.alloy.list", json!({})).await;
    assert_eq!(sheets[0]["total_weight"], "15.5");
    assert_eq!(sheets[0]["lines"][1]["purity"], "760");
    let empty = json!({"lines": [], "base": "750", "ingot": "999.9", "silver_share": "50"});
    let e = err(&h, "sb_gold.alloy.save", empty).await;
    assert_eq!(e.errors[0].code, "gold.error.alloy.no_lines");
}

#[tokio::test]
async fn one_lab_result_can_grade_the_whole_batch() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let a = party(&ctx, "AS9", "customer").await;
    let lab = exec(&h, &h.admin, "sb_gold.lab.save", json!({"name": "Lab"})).await;
    let mut ids = Vec::new();
    for lab_ref in ["B-1", "B-1", "B-2"] {
        let got = json!({"party_id": a, "lab_id": lab["id"], "weight": "100", "claimed": "750", "lab_ref": lab_ref});
        ids.push(exec(&h, &h.admin, "sb_gold.assay.receive", got).await["id"].clone());
    }
    let done = json!({"id": ids[0], "purity": "740", "apply_similar": true});
    let done = exec(&h, &h.admin, "sb_gold.assay.result", done).await;
    assert_eq!(done["applied"], 1);
    // two graded at 740, the other batch still at the claimed 750
    let owed = bal(&ctx, "gold_party", "XAU-MG", Some(&a)).await;
    assert_eq!(owed, -(74_000 * 2 + 75_000));
}

/// Gold bought by voucher and sold at the counter leaves the inventory at its cost, old gold taken
/// in part payment enters it at its value, and voiding the sale undoes both and frees the piece.
#[tokio::test]
async fn counter_sale_moves_the_inventory_cost_and_its_void_frees_the_piece() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let smith = party(&ctx, "W9", "supplier").await;
    let buyer = party(&ctx, "C9", "customer").await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": smith, "lines": [
            {"kind": "buy", "weight": "100", "karat": 18, "amount_minor": "100000000"}
        ]}),
    )
    .await;
    let cost = || async {
        let r = exec(&h, &h.admin, "sb_gold.report.position_cost", json!({})).await;
        r["totals"]["cost_base"].clone()
    };
    assert_eq!(cost().await, json!("100000000"));
    let tag = make(
        &ctx,
        "gold",
        "tag",
        json!({"tag": "T-900", "name": "Ring", "karat": 18, "weight": "40", "status": "in_stock"}),
    )
    .await;
    let sale = json!({
        "party_id": buyer,
        "lines": [{"tag_id": tag, "rate_minor": "1100000", "wage_minor": "0", "stone_minor": "0",
                   "profit_minor": "0", "discount_minor": "0"}],
        "trade_ins": [{"weight": "10", "karat": 18, "value_minor": "9000000"}],
        "payments": [{"method": "cash", "amount_minor": "35000000"}]
    });
    let sold = exec(&h, &h.admin, "sb_gold.counter.complete", sale.clone()).await;
    // 100m less 40 of 100 g, plus 9m of old gold
    assert_eq!(cost().await, json!("69000000"));
    exec(
        &h,
        &h.admin,
        "sb_gold.sale.void",
        json!({"reason": "wrong entry", "id": sold["id"]}),
    )
    .await;
    assert_eq!(cost().await, json!("100000000"));
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert_eq!(tags[0]["status"], json!("in_stock"));
    // the same piece can be sold again
    exec(&h, &h.admin, "sb_gold.counter.complete", sale).await;
}

/// A voided intake takes its pieces away with the metal; once a piece is sold it is refused.
#[tokio::test]
async fn intake_void_removes_its_pieces_and_is_refused_after_a_sale() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    let buyer = party(&ctx, "C8", "customer").await;
    let intake =
        |tag: &str| json!({"rows": [{"tag": tag, "name": "Ring", "karat": 18, "weight": "5"}]});
    let first = exec(&h, &h.admin, "sb_gold.tag.intake", intake("T-801")).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.intake.void",
        json!({"reason": "wrong entry", "id": first["id"]}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.intake.void",
        json!({"reason": "wrong entry", "id": first["id"]}),
    )
    .await;
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    assert_eq!(tags.as_array().expect("tags").len(), 0);
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, 0);

    let second = exec(&h, &h.admin, "sb_gold.tag.intake", intake("T-802")).await;
    let tags = exec(&h, &h.admin, "sb_gold.tag.list", json!({})).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({"party_id": buyer,
               "lines": [{"tag_id": tags[0]["id"], "rate_minor": "100000", "wage_minor": "0",
                          "stone_minor": "0", "profit_minor": "0", "discount_minor": "0"}],
               "payments": [{"method": "cash", "amount_minor": "500000"}]}),
    )
    .await;
    let before = bal(&ctx, "gold_stock", "XAU-MG", None).await;
    let e = err(
        &h,
        "sb_gold.intake.void",
        json!({"reason": "wrong entry", "id": second["id"]}),
    )
    .await;
    assert_eq!(e.errors[0].code, "gold.tag.not_in_stock");
    assert_eq!(bal(&ctx, "gold_stock", "XAU-MG", None).await, before);
}

/// A tax that cannot be computed (the amount overflows) is refused by every gold caller, never
/// booked as 0 (A2-CORE-6); a normal amount is taxed as before.
#[tokio::test]
async fn gold_tax_overflow_is_refused_not_booked_as_zero() {
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    vat_profile(&ctx, "10").await;
    let smith = party(&ctx, "W1", "supplier").await;
    let buyer = party(&ctx, "C1", "customer").await;
    // the largest amount the store accepts (28 digits): times the 10 percent rate it no longer fits a decimal
    let huge = "9999999999999999999999999999";
    let cases = [
        (
            "sb_gold.wholesale.tx",
            json!({"party_id": smith, "direction": "issue", "weight": "1", "karat": 18,
                   "wage_minor": huge, "over_limit_ok": true}),
        ),
        (
            "sb_gold.counter.complete",
            json!({"lines": [{"weight": "10", "karat": 21, "rate_minor": "100000",
                              "wage_minor": huge}],
                   "payments": [{"method": "cash", "amount_minor": "1"}]}),
        ),
        (
            "sb_gold.voucher.save",
            json!({"party_id": buyer, "over_limit_ok": true, "lines": [
                {"kind": "gold_out", "weight": "5", "karat": 18, "wage_minor": huge}
            ]}),
        ),
    ];
    for (cap, input) in cases {
        let e = err(&h, cap, input).await;
        let text = format!("{e:?} {:?}", e.errors);
        assert!(text.contains("tax.overflow"), "{cap}: {text}");
        assert_ne!(e.code.as_str(), "internal", "{cap}");
    }
    assert_eq!(bal(&ctx, "tax_payable", "IQD", None).await, 0);
    assert_eq!(bal(&ctx, "gold_wage", "IQD", None).await, 0);
    // a normal wage is taxed as before
    exec(
        &h,
        &h.admin,
        "sb_gold.wholesale.tx",
        json!({"party_id": smith, "direction": "issue", "weight": "1", "karat": 18,
               "wage_minor": "10000", "over_limit_ok": true}),
    )
    .await;
    assert_eq!(bal(&ctx, "tax_payable", "IQD", None).await, -1_000);
}

/// A new gold document stores the id of the formula set in force, and a legacy row with no id still
/// loads (formula versioning).
#[tokio::test]
async fn gold_documents_snapshot_the_formula_version() {
    use sarbast_gold::formula;
    let Some(h) = harness!() else { return };
    let ctx = h.ctx(&h.admin);
    gold_on(&ctx).await;
    vat_profile(&ctx, "10").await;
    let smith = party(&ctx, "W1", "supplier").await;
    let buyer = party(&ctx, "C1", "customer").await;
    let wholesale = json!({"party_id": smith, "direction": "issue", "weight": "1", "karat": 18,
                           "wage_minor": "10000", "over_limit_ok": true});
    exec(&h, &h.admin, "sb_gold.wholesale.tx", wholesale.clone()).await;
    exec(
        &h,
        &h.admin,
        "sb_gold.counter.complete",
        json!({"party_id": buyer, "over_limit_ok": true,
               "lines": [{"weight": "10", "karat": 21, "rate_minor": "100000",
                          "wage_minor": "5000"}],
               "payments": [{"method": "cash", "amount_minor": "1"}]}),
    )
    .await;
    exec(
        &h,
        &h.admin,
        "sb_gold.voucher.save",
        json!({"party_id": buyer, "over_limit_ok": true, "lines": [
            {"kind": "gold_out", "weight": "5", "karat": 18, "wage_minor": "1000"}
        ]}),
    )
    .await;
    let models = ["wholesale_tx", "sale", "voucher"];
    let v1 = formula::FORMULA_VERSION;
    let mut before = Vec::new();
    for m in models {
        let rows = st::list_all(&ctx, "gold", m, None, &[])
            .await
            .expect("rows");
        assert_eq!(rows.len(), 1, "{m}");
        assert_eq!(st::str_of(&rows[0], "formula_version"), Some(v1), "{m}");
        before.push(rows[0].clone());
    }
    // a later document leaves the old ones as they were
    exec(&h, &h.admin, "sb_gold.wholesale.tx", wholesale).await;
    for (m, old) in models.iter().zip(&before) {
        let now = st::get(&ctx, "gold", m, st::uuid_of(old, "id").expect("id"))
            .await
            .expect("old row");
        assert_eq!(&now, old, "{m}: an existing document must not change");
    }
    // a legacy row (saved before versioning) has no id and still loads
    let legacy = make(
        &ctx,
        "gold",
        "voucher",
        json!({"date": "2026-01-01", "party": buyer, "number": "GV-OLD"}),
    )
    .await;
    let row = st::get(&ctx, "gold", "voucher", legacy.parse().expect("uuid"))
        .await
        .expect("legacy row loads");
    assert!(row.get("formula_version").is_none_or(Value::is_null));
}
