//! Rights of the Sales & Inventory edition that no screen can be trusted with: who sees what goods
//! cost, who moves or takes back money through a document, and the "may not void" limit.

use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};
use sotun_types::Door;
use uuid::Uuid;

/// The buy price and the value of five on the shelf: nothing a seller or a store keeper reads may
/// carry either.
const COST: &str = "\"7919\"";
const VALUE: &str = "\"39595\"";

struct Shop {
    item: String,
    supplier: String,
    customer: String,
    bank: String,
}

async fn call(h: &Harness, who: &Actor, cap: &str, input: Value) -> Value {
    h.call(who, cap, input)
        .await
        .unwrap_or_else(|e| panic!("{cap}: {e} {}", e.body))
}

async fn status(h: &Harness, who: &Actor, cap: &str, input: Value) -> u16 {
    match h.call(who, cap, input).await {
        Ok(_) => 200,
        Err(e) => e.status.as_u16(),
    }
}

async fn make(h: &Harness, app: &str, model: &str, v: Value) -> String {
    let r = st::create(&h.ctx(&h.admin), app, model, &st::rec(v), &[])
        .await
        .unwrap_or_else(|e| panic!("{app}.{model}: {e}"));
    st::id_of(&r).expect("id").to_string()
}

async fn set_company(h: &Harness, patch: Value) {
    let ctx = h.ctx(&h.admin);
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
        &st::rec(patch),
        &[],
    )
    .await
    .expect("company saved");
}

async fn shop(h: &Harness) -> Shop {
    let books = basic_books(&h.ctx(&h.admin)).await;
    set_company(h, json!({ "edition_profile": "inventory" })).await;
    let bank = make(
        h,
        "money",
        "cash_account",
        json!({"code": "B1", "name": "Bank", "kind": "bank", "unit": books.iqd.to_string(),
               "account": books.account("bank").to_string()}),
    )
    .await;
    let supplier = make(
        h,
        "party",
        "party",
        json!({"code": "S-1", "name": "Supplier", "kind": "supplier", "active": true}),
    )
    .await;
    let customer = make(
        h,
        "party",
        "party",
        json!({"code": "C-1", "name": "Customer", "kind": "customer", "active": true}),
    )
    .await;
    let item = call(
        h,
        &h.admin,
        "sb_stock.item.create",
        json!({"name": "Cup", "cost_minor": "7919", "price_minor": "9000", "opening_qty": "5"}),
    )
    .await;
    Shop {
        item: item["id"].as_str().expect("item").to_string(),
        supplier,
        customer,
        bank,
    }
}

fn invoice(s: &Shop, kind: &str, paid: Option<&str>) -> Value {
    let party = if kind == "purchase" {
        &s.supplier
    } else {
        &s.customer
    };
    let mut v = json!({
        "kind": kind, "party_id": party, "post": true,
        "lines": [{"item_id": s.item, "qty": "1", "unit_price_minor": "9000"}],
    });
    if let Some(amount) = paid {
        v["payments"] = json!([{"account_id": s.bank, "amount_minor": amount}]);
    }
    v
}

#[tokio::test]
async fn a_seller_and_a_keeper_read_no_cost_anywhere() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let seller = h.as_role("shop.seller").await;
    let keeper = h.as_role("shop.keeper").await;
    call(
        &h,
        &seller,
        "sb_trade.invoice.save",
        invoice(&s, "sale", None),
    )
    .await;
    // goods bought and paid for: the supplier's figures are cost too
    let mut bought = invoice(&s, "purchase", Some("7919"));
    bought["lines"][0]["unit_price_minor"] = json!("7919");
    call(&h, &h.admin, "sb_trade.invoice.save", bought).await;
    let supplier = json!({"id": s.supplier});
    let statement = "sb_party.party.statement";
    assert_eq!(status(&h, &seller, statement, supplier.clone()).await, 403);
    call(&h, &seller, statement, json!({"id": s.customer})).await;
    for input in [json!({}), json!({"party_id": s.supplier})] {
        let cap = "sb_money.payment.list";
        let paid = call(&h, &seller, cap, input).await;
        assert_eq!(paid, json!([]), "{cap}");
    }
    let paid = call(&h, &h.admin, "sb_money.payment.list", json!({})).await;
    assert!(paid.to_string().contains("7919"), "{paid}");
    call(&h, &h.admin, statement, supplier).await;

    let both = [
        "sb_stock.item.list",
        "sb_stock.stock.levels",
        "sb_stock.warehouse.list",
        "sb_stock.item.query",
        "sb_setup.home.desk",
        "sb_setup.dashboard.shop",
        "sb_setup.system.hello",
    ];
    let keeper_only = [
        "sb_stock.stock.moves",
        "sb_stock.transfer.list",
        "sb_stock.count.list",
        "sb_stock.count.get",
    ];
    let seller_only = ["sb_trade.invoice.list", "sb_trade.invoice.page"];
    for (who, caps) in [
        (&seller, [&both[..], &seller_only[..]].concat()),
        (&keeper, [&both[..], &keeper_only[..]].concat()),
    ] {
        for cap in caps {
            let out = call(&h, who, cap, json!({})).await;
            let text = out.to_string();
            assert!(
                !text.contains(COST) && !text.contains(VALUE),
                "{cap}: {text}"
            );
        }
        let hello = call(&h, who, "sb_setup.system.hello", json!({})).await;
        assert_eq!(hello["sees_cost"], false);
        // the item's own card is part of both jobs, without what it cost
        let card = call(&h, who, "sb_stock.item.get", json!({"id": s.item})).await;
        let text = card.to_string();
        assert!(!text.contains(COST) && !text.contains(VALUE), "{text}");
        for cap in [
            "sb_stock.price.batches",
            "sb_stock.reorder.suggest",
            "sb_stock.reorder.idle",
            "sb_stock.report.stock_valuation",
            "sb_trade.report.sales_by_item",
            "sb_ledger.report.profit_loss",
            "sb_setup.dashboard.get",
            "sb_setup.assistant.ask",
            "sb_excel.export.run",
        ] {
            assert_eq!(status(&h, who, cap, json!({})).await, 403, "{cap}");
        }
    }

    // a read-only stock role follows the same rule: no buy price in the list, no value report
    let viewer = h.as_role("stock.viewer").await;
    let items = call(&h, &viewer, "sb_stock.item.list", json!({})).await;
    assert!(!items.to_string().contains(COST), "{items}");
    let range = json!({"from": "2026-01-01", "to": "2030-01-01"});
    let report = "sb_stock.report.stock_valuation";
    assert_eq!(status(&h, &viewer, report, range.clone()).await, 403);

    // the owner still sees all of it
    let items = call(&h, &h.admin, "sb_stock.item.list", json!({})).await;
    assert!(items.to_string().contains(COST), "{items}");
    call(&h, &h.admin, report, range).await;
    let hello = call(&h, &h.admin, "sb_setup.system.hello", json!({})).await;
    assert_eq!(hello["sees_cost"], true);
}

#[tokio::test]
async fn the_desk_shows_figures_only_to_who_may_read_them() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    call(
        &h,
        &h.admin,
        "sb_trade.invoice.save",
        invoice(&s, "sale", Some("9000")),
    )
    .await;
    let owner = call(&h, &h.admin, "sb_setup.home.desk", json!({})).await;
    assert_eq!(owner["sales_today"]["minor"], "9000", "{owner}");
    assert_eq!(owner["cash_on_hand"]["minor"], "9000", "{owner}");
    assert!(!owner["recent"].as_array().expect("recent").is_empty());

    for role in ["stock.manager", "stock.viewer", "member"] {
        let who = h.as_role(role).await;
        let desk = call(&h, &who, "sb_setup.home.desk", json!({})).await;
        for key in ["sales_today", "cash_on_hand", "receivables_due"] {
            assert_eq!(desk[key]["minor"], "0", "{role} {key}: {desk}");
        }
        assert_eq!(desk["sales_today_count"], "0", "{role}");
        assert_eq!(desk["recent"], json!([]), "{role}");
        assert_eq!(desk["tasks"], json!([]), "{role}");
    }

    // the home dashboard follows the one cost rule
    let readonly = [
        "trade.viewer",
        "stock.viewer",
        "money.viewer",
        "party.viewer",
        "ledger.clerk",
        "setup.viewer",
    ];
    let readonly = h.member(&h.admin, "readonly", &readonly).await;
    let dash = "sb_setup.dashboard.shop";
    let seen = call(&h, &readonly, dash, json!({})).await;
    assert_eq!(seen["can"]["cost"], false, "{seen}");
    assert!(seen.get("profit").is_none(), "{seen}");
    assert!(!seen.to_string().contains(VALUE), "{seen}");
    let manager = h.as_role("stock.manager").await;
    let seen = call(&h, &manager, dash, json!({})).await;
    assert!(seen["stock"]["total"].is_object(), "{seen}");
    assert!(seen.get("profit").is_none(), "{seen}");
    let seen = call(&h, &h.admin, dash, json!({})).await;
    assert!(seen.get("profit").is_some(), "{seen}");
}

#[tokio::test]
async fn a_document_moves_money_only_for_who_may_move_it() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let cashier = h
        .member(&h.admin, "cashier", &["trade.manager", "money.viewer"])
        .await;
    let save = "sb_trade.invoice.save";
    // taking money at the till is part of selling
    let sold = call(&h, &cashier, save, invoice(&s, "sale", Some("9000"))).await;
    // paying a supplier or a customer back is not
    for kind in ["purchase", "sale_return"] {
        let input = invoice(&s, kind, Some("9000"));
        assert_eq!(status(&h, &cashier, save, input).await, 403, "{kind}");
    }
    let void = json!({"id": sold["id"], "with_payments": true, "reason": "mistake"});
    let cap = "sb_trade.invoice.void";
    assert_eq!(status(&h, &cashier, cap, void.clone()).await, 403);
    // nothing of the refused requests stayed
    let paid = call(&h, &h.admin, "sb_money.payment.list", json!({})).await;
    assert_eq!(paid.to_string().matches("\"void\"").count(), 0, "{paid}");
    call(&h, &h.admin, cap, void).await;
    call(&h, &h.admin, save, invoice(&s, "purchase", Some("9000"))).await;
}

#[tokio::test]
async fn a_user_who_may_not_void_takes_nothing_back() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let who = h
        .member(
            &h.admin,
            "novoid",
            &["money.manager", "stock.manager", "ledger.accountant"],
        )
        .await;
    let id = Uuid::now_v7().to_string();
    let cases = [
        ("sb_money.payment.void", json!({ "id": id, "reason": "r" })),
        ("sb_money.transfer.void", json!({ "id": id, "reason": "r" })),
        (
            "sb_money.transfer_read.void",
            json!({ "id": id, "reason": "r" }),
        ),
        ("sb_stock.transfer.void", json!({ "id": id, "reason": "r" })),
        (
            "sb_ledger.journal.reverse",
            json!({ "entry_id": id, "date": "2026-03-01" }),
        ),
        (
            "sb_money.cheque.set_status",
            json!({ "id": id, "status": "bounced" }),
        ),
        (
            "sb_money.cheque.set_status",
            json!({ "id": id, "status": "returned" }),
        ),
        (
            "sb_money.payment.record",
            json!({ "kind": "receipt", "account_id": id, "amount_minor": "1", "replaces": id }),
        ),
        (
            "sb_money.expense.save",
            json!({ "kind": "expense", "reason": "rent", "account_id": s.bank,
                    "amount_minor": "1", "date": "2026-03-01", "replaces": id }),
        ),
    ];
    // without the limit the role reaches the (missing) document
    for (cap, input) in &cases {
        assert_ne!(status(&h, &who, cap, input.clone()).await, 403, "{cap}");
    }
    let mut limits = serde_json::Map::new();
    limits.insert(who.user_id.to_string(), json!({ "no_void": true }));
    set_company(&h, json!({ "user_limits": limits })).await;
    for (cap, input) in &cases {
        assert_eq!(status(&h, &who, cap, input.clone()).await, 403, "{cap}");
    }
}

/// The roles of a shop, as the owner hands them out.
const ROLES: [(&str, &[&str]); 5] = [
    ("cashier", &["trade.manager", "money.viewer"]),
    ("seller", &["shop.seller"]),
    ("keeper", &["shop.keeper"]),
    (
        "accountant",
        &[
            "ledger.accountant",
            "money.manager",
            "party.manager",
            "trade.manager",
            "stock.viewer",
            "setup.viewer",
        ],
    ),
    (
        "viewer",
        &[
            "trade.viewer",
            "stock.viewer",
            "money.viewer",
            "party.viewer",
            "ledger.clerk",
            "setup.viewer",
        ],
    ),
];

/// `shop_matrix.txt` holds one line for every capability of the edition: its id and the roles the
/// real policy lets call it. A new capability fails here until somebody decides who may use it.
#[tokio::test]
async fn every_capability_has_a_decision_per_role() {
    let Some(h) = harness!() else { return };
    let mut ctx = h.ctx(&h.admin);
    ctx.door = Door::Http;
    let mut actual = Vec::new();
    for cap in ctx.kernel().capabilities_snapshot(Door::Http) {
        let id = cap.id.to_string();
        if !id.starts_with("sb_") || id.starts_with("sb_gold.") {
            continue;
        }
        let mut line = id.clone();
        for (name, roles) in ROLES {
            let mut who = ctx.clone();
            who.principal.roles = roles.iter().map(|r| r.to_string()).collect();
            if who.kernel().check_access(&who, &id).is_ok() {
                line.push(' ');
                line.push_str(name);
            }
        }
        actual.push(line);
    }
    actual.sort();
    let decided: Vec<&str> = include_str!("shop_matrix.txt").lines().collect();
    let unexpected: Vec<&String> = actual
        .iter()
        .filter(|l| !decided.contains(&l.as_str()))
        .collect();
    let gone: Vec<&&str> = decided
        .iter()
        .filter(|l| !actual.iter().any(|a| a == *l))
        .collect();
    assert!(
        unexpected.is_empty() && gone.is_empty(),
        "shop_matrix.txt differs.\nreal: {unexpected:#?}\nlisted: {gone:#?}"
    );
}

/// The search box asks for goods with a supplier in hand: no buy price and nothing bought comes back.
#[tokio::test]
async fn a_search_for_goods_shows_a_shop_role_no_cost() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    call(
        &h,
        &h.admin,
        "sb_trade.invoice.save",
        invoice(&s, "purchase", None),
    )
    .await;
    for role in ["shop.seller", "shop.keeper"] {
        let who = h.as_role(role).await;
        let input = json!({"search": "Cup", "party_id": s.supplier, "rows_only": true});
        let found = call(&h, &who, "sb_stock.item.query", input).await;
        assert_eq!(found["total"], 1, "{role}: {found}");
        let text = found.to_string();
        assert!(!text.contains(COST), "{role}: {text}");
        assert!(found["rows"][0]["buy"].is_null(), "{role}: {text}");
    }
}

#[tokio::test]
async fn a_seller_is_told_about_a_repeated_slip_and_reads_a_customers_papers() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let both = make(
        &h,
        "party",
        "party",
        json!({"code": "B-1", "name": "Both", "kind": "both", "active": true}),
    )
    .await;
    let trader = Shop {
        supplier: both.clone(),
        customer: both.clone(),
        item: s.item.clone(),
        bank: s.bank.clone(),
    };
    call(
        &h,
        &h.admin,
        "sb_trade.invoice.save",
        invoice(&trader, "purchase", Some("1000")),
    )
    .await;
    call(
        &h,
        &h.admin,
        "sb_trade.invoice.save",
        invoice(&trader, "sale", None),
    )
    .await;
    let seller = h.as_role("shop.seller").await;
    let slip = |kind: &str, party: &str, reference: &str| {
        json!({"kind": kind, "party_id": party, "account_id": s.bank, "amount_minor": "500",
               "method": "transfer", "reference": reference})
    };
    call(
        &h,
        &h.admin,
        "sb_money.payment.save",
        slip("receipt", &s.customer, "1234-5678"),
    )
    .await;
    call(
        &h,
        &h.admin,
        "sb_money.payment.save",
        slip("payment", &s.supplier, "9999 0000"),
    )
    .await;

    let find = "sb_money.payment.by_reference";
    let hit = call(&h, &seller, find, json!({"reference": "12345678"})).await;
    assert_eq!(hit.as_array().map(Vec::len), Some(1), "{hit}");
    assert_eq!(hit[0]["reference"], "1234-5678");
    // money paid out is not the seller's to hear about
    let paid = json!({"reference": "99990000"});
    assert_eq!(call(&h, &seller, find, paid.clone()).await, json!([]));
    let owner = call(&h, &h.admin, find, paid).await;
    assert_eq!(owner.as_array().map(Vec::len), Some(1), "{owner}");

    let papers = "sb_party.party.documents";
    let seen = call(&h, &seller, papers, json!({"id": both})).await;
    assert_eq!(seen["total"], 1, "{seen}");
    assert_eq!(seen["rows"][0]["type"], "sale");
    let all = call(&h, &h.admin, papers, json!({"id": both})).await;
    assert_eq!(all["total"], 3, "{all}");
    assert_eq!(
        status(&h, &seller, papers, json!({"id": s.supplier})).await,
        403
    );
}

/// The owner reads what a sale made; a seller is not even sent the figure, and a guess is never shown.
#[tokio::test]
async fn one_sale_says_what_it_made_only_to_who_may_see_cost() {
    let Some(h) = harness!() else { return };
    let s = shop(&h).await;
    let seller = h.as_role("shop.seller").await;
    let save = "sb_trade.invoice.save";
    let get = async |who: &Actor, doc: &Value| {
        call(&h, who, "sb_trade.invoice.get", json!({"id": doc["id"]})).await
    };
    let made = async |doc: &Value| get(&h.admin, doc).await["profit"]["minor"].clone();

    // 2 × 9000 less 500, 10% tax on top, 2 × 7919 of cost
    let mut input = invoice(&s, "sale", None);
    input["lines"][0] = json!({"item_id": s.item, "qty": "2", "unit_price_minor": "9000",
        "discount_minor": "500", "tax_rate": "10"});
    let sale = call(&h, &h.admin, save, input.clone()).await;
    assert_eq!(made(&sale).await, json!("1662"));
    let theirs = get(&seller, &sale).await;
    assert!(theirs.get("profit").is_none(), "{theirs}");

    // one of the two comes back at the full 9000: that much leaves the takings, its cost comes back
    let mut back = invoice(&s, "sale_return", None);
    back["return_of"] = sale["id"].clone();
    back["lines"][0]["tax_rate"] = json!("10");
    let back = call(&h, &h.admin, save, back).await;
    assert_eq!(made(&sale).await, json!("581"));
    assert!(made(&back).await.is_null());

    // a draft made nothing yet, and a voided sale made nothing
    input["post"] = json!(false);
    let draft = call(&h, &h.admin, save, input.clone()).await;
    assert!(made(&draft).await.is_null());
    let one = call(&h, &h.admin, save, invoice(&s, "sale", None)).await;
    assert_eq!(made(&one).await, json!("1081"));

    // an edit that gives out the last pieces again is not a short sale
    let mut all = invoice(&s, "sale", None);
    all["lines"][0]["qty"] = json!("3");
    let last = call(&h, &h.admin, save, all.clone()).await;
    all["replaces"] = last["id"].clone();
    let edited = call(&h, &h.admin, save, all).await;
    assert_eq!(made(&edited).await, json!("3243"));
    call(
        &h,
        &h.admin,
        "sb_trade.invoice.void",
        json!({"id": one["id"], "reason": "test"}),
    )
    .await;
    assert!(made(&one).await.is_null());

    // a line typed by hand has no known cost
    let mut typed = invoice(&s, "sale", None);
    typed["lines"] = json!([{"description": "Gift wrap", "qty": "1", "unit_price_minor": "100"}]);
    let typed = call(&h, &h.admin, save, typed).await;
    assert!(made(&typed).await.is_null());

    // sold before it came in: the cost was a stand-in
    set_company(&h, json!({ "allow_negative_stock": true })).await;
    let mut over = invoice(&s, "sale", None);
    over["lines"][0]["qty"] = json!("9");
    let over = call(&h, &h.admin, save, over).await;
    assert!(made(&over).await.is_null());
}
