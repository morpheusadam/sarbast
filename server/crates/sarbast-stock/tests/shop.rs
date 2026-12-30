//! What a shop does with its goods: find them, follow each movement, price them, delete what was
//! a mistake, and know what to order and what does not sell.

use sarbast_testkit::{Harness, fixtures::basic_books, harness};
use serde_json::{Value, json};

async fn call(h: &Harness, id: &str, input: Value) -> Value {
    h.call(&h.admin, id, input)
        .await
        .unwrap_or_else(|e| panic!("{id}: {e:?}"))
}

/// The error code of a refused call.
async fn refused(h: &Harness, id: &str, input: Value) -> String {
    let e = h.call(&h.admin, id, input).await.expect_err(id);
    e.body["errors"][0]["code"]
        .as_str()
        .unwrap_or("")
        .to_string()
}

async fn item(h: &Harness, input: Value) -> String {
    call(h, "sb_stock.item.create", input).await["id"]
        .as_str()
        .expect("id")
        .to_string()
}

async fn party(h: &Harness, name: &str, kind: &str) -> String {
    call(
        h,
        "sb_party.party.create",
        json!({"name": name, "kind": kind}),
    )
    .await["id"]
        .as_str()
        .expect("id")
        .to_string()
}

async fn trade(
    h: &Harness,
    kind: &str,
    party: &str,
    date: &str,
    item: &str,
    qty: &str,
    price: &str,
) {
    call(
        h,
        "sb_trade.invoice.save",
        json!({"kind": kind, "party_id": party, "date": date, "due_date": date, "post": true,
               "notes": "", "lines": [{"item_id": item, "qty": qty, "unit_price_minor": price}]}),
    )
    .await;
}

#[tokio::test]
async fn the_list_searches_and_pages_and_the_card_tells_who_bought() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let cup = item(
        &h,
        json!({"name": "لیوان کوچک", "category": "Glass", "price_minor": "1000"}),
    )
    .await;
    item(
        &h,
        json!({"name": "Plate", "price_minor": "2000", "reorder_level": "3"}),
    )
    .await;
    let supplier = party(&h, "Supplier", "supplier").await;
    let buyer = party(&h, "Buyer", "customer").await;
    trade(&h, "purchase", &supplier, "2026-03-01", &cup, "10", "600").await;
    trade(&h, "sale", &buyer, "2026-03-02", &cup, "4", "900").await;

    // Arabic letters typed on a phone find the Persian name
    let found = call(&h, "sb_stock.item.query", json!({"search": "ليوان كوچک"})).await;
    assert_eq!(found["total"], 1);
    assert_eq!(found["rows"][0]["on_hand"], "6");
    assert_eq!(found["low"], 1);
    assert_eq!(found["categories"], json!(["Glass"]));
    // the search box asks for rows only: the same rows and stock, without the catalogue figures
    let light = call(
        &h,
        "sb_stock.item.query",
        json!({"search": "ليوان كوچک", "rows_only": true}),
    )
    .await;
    assert_eq!(light["rows"], found["rows"]);
    assert_eq!(light["total"], 1);
    assert_eq!(light["categories"], json!([]));
    // Pages count from 1: the goods page asks for page 1 first.
    let first = json!({"page_size": 1, "page": 1, "sort": "code"});
    let first = call(&h, "sb_stock.item.query", first).await;
    let second = json!({"page_size": 1, "page": 2, "sort": "code"});
    let second = call(&h, "sb_stock.item.query", second).await;
    assert_eq!(second["total"], 2);
    assert_ne!(first["rows"][0]["name"], "Plate");
    assert_eq!(second["rows"][0]["name"], "Plate");

    let card = call(&h, "sb_stock.item.get", json!({"id": cup})).await;
    assert_eq!(card["last_buy"]["price"]["minor"], "600");
    assert_eq!(card["last_sale"]["price"]["minor"], "900");
    assert_eq!(card["buyers"][0]["name"], "Buyer");
    assert_eq!(card["buyers"][0]["qty"], "4");
    assert_eq!(card["stock"][0]["on_hand"], "6");

    let moves = call(
        &h,
        "sb_stock.stock.journal",
        json!({"item_id": cup, "kind": "out"}),
    )
    .await;
    assert_eq!(moves["total"], 1);
    let out = &moves["rows"][0];
    assert_eq!(out["balance"], "6");
    assert_eq!(out["unit_cost"]["minor"], "600");
    assert_eq!(out["invoice_kind"], "sale");
    assert_ne!(out["user"], "");
    let viewer = h.as_role("stock.viewer").await;
    let seen = h
        .call(
            &viewer,
            "sb_stock.stock.journal",
            json!({"from": "2026-03-02"}),
        )
        .await
        .expect("viewer");
    assert_eq!(seen["total"], 1);
    assert_eq!(seen["rows"][0]["unit_cost"], Value::Null);

    let goods = call(
        &h,
        "sb_stock.warehouse.goods",
        json!({"id": out["warehouse_id"]}),
    )
    .await;
    assert_eq!(goods["total"], 1);
    assert_eq!(goods["value"]["minor"], "3600");
}

#[tokio::test]
async fn goods_received_by_hand_keep_their_date_and_price() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let cup = item(&h, json!({"name": "Cup"})).await;
    let quick = |change: &str, cost: &str, date: &str| json!({"item_id": cup, "change": change, "unit_cost_minor": cost, "date": date, "reason": "found"});
    call(&h, "sb_stock.count.quick", quick("10", "500", "2026-02-01")).await;
    call(&h, "sb_stock.count.quick", quick("10", "700", "2026-02-02")).await;
    // an issue always takes the average cost
    call(&h, "sb_stock.count.quick", quick("-5", "1", "2026-02-03")).await;
    let moves = call(&h, "sb_stock.stock.journal", json!({"item_id": cup})).await;
    let rows = moves["rows"].as_array().expect("rows");
    assert_eq!(rows[0]["date"], "2026-02-03");
    assert_eq!(rows[0]["qty"], "5");
    assert_eq!(rows[0]["kind"], "out");
    assert_eq!(rows[0]["unit_cost"]["minor"], "600");
    assert_eq!(rows[0]["balance"], "15");
}

#[tokio::test]
async fn only_what_was_never_used_can_be_deleted() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let spare = item(
        &h,
        json!({"name": "Typo", "code": "T-1", "price_minor": "10"}),
    )
    .await;
    let used = item(&h, json!({"name": "Used", "opening_qty": "1"})).await;
    let room = call(&h, "sb_stock.warehouse.save", json!({"name": "Spare room"})).await;
    let main = call(&h, "sb_stock.warehouse.list", json!({})).await[0]["id"].clone();
    assert_eq!(
        refused(&h, "sb_stock.item.delete", json!({"id": used})).await,
        "item.used"
    );
    assert_eq!(
        refused(&h, "sb_stock.warehouse.delete", json!({"id": main})).await,
        "warehouse.default"
    );
    call(&h, "sb_stock.item.delete", json!({"id": spare})).await;
    call(&h, "sb_stock.warehouse.delete", json!({"id": room["id"]})).await;
    // the code is free again
    item(&h, json!({"name": "Right", "code": "T-1"})).await;
    let left = call(&h, "sb_stock.item.query", json!({})).await;
    assert_eq!(left["total"], 2);
}

#[tokio::test]
async fn many_prices_change_at_once_and_go_back() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let a = item(
        &h,
        json!({"name": "A", "price_minor": "1000", "category": "K"}),
    )
    .await;
    let b = item(
        &h,
        json!({"name": "B", "price_minor": "3000", "category": "K"}),
    )
    .await;
    item(&h, json!({"name": "C", "price_minor": "5000"})).await;
    let up = json!({"list": "retail", "category": "K", "mode": "percent", "value": "12.5", "round": "250"});
    let preview = call(&h, "sb_stock.price.bulk", up.clone()).await;
    assert_eq!(preview["changed"], 2);
    assert_eq!(preview["rows"][0]["new"]["minor"], "1250");
    assert_eq!(
        call(&h, "sb_stock.item.get", json!({"id": a})).await["price"]["minor"],
        "1000"
    );
    let mut apply = up;
    apply["apply"] = json!(true);
    let done = call(&h, "sb_stock.price.bulk", apply).await;
    assert_eq!(
        call(&h, "sb_stock.item.get", json!({"id": b})).await["price"]["minor"],
        "3500"
    );
    // a price edited since is left alone
    call(
        &h,
        "sb_stock.item.update",
        json!({"id": b, "name": "B", "code": "IT-002", "price_minor": "9000"}),
    )
    .await;
    let back = call(&h, "sb_stock.price.undo", json!({"batch": done["batch"]})).await;
    assert_eq!(back, json!({"restored": 1, "kept": 1}));
    let card = call(&h, "sb_stock.item.get", json!({"id": a})).await;
    assert_eq!(card["price"]["minor"], "1000");
    assert_eq!(card["price_history"].as_array().map(Vec::len), Some(1));

    // a second price made from the first, and the customer who pays it
    call(&h, "sb_stock.price.bulk", json!({"list": "wholesale", "from": "retail", "mode": "percent", "value": "-10", "apply": true})).await;
    let buyer = party(&h, "Trader", "customer").await;
    call(
        &h,
        "sb_stock.price.level_set",
        json!({"party_id": buyer, "level": "wholesale"}),
    )
    .await;
    let shown = call(
        &h,
        "sb_stock.item.query",
        json!({"search": "A", "party_id": buyer}),
    )
    .await;
    assert_eq!(shown["rows"][0]["party_price"]["minor"], "900");
}

#[tokio::test]
async fn barcodes_of_its_own_for_goods_that_have_none() {
    let Some(h) = harness!() else { return };
    let a = item(&h, json!({"name": "A"})).await;
    let b = item(&h, json!({"name": "B", "barcode": "123"})).await;
    let c = item(&h, json!({"name": "C"})).await;
    let done = call(&h, "sb_stock.barcode.assign", json!({"ids": [a, b, c]})).await;
    assert_eq!(done["assigned"], 2);
    let code = call(&h, "sb_stock.item.get", json!({"id": c})).await["barcode"].clone();
    assert_eq!(code.as_str().map(str::len), Some(13));
    assert!(code.as_str().is_some_and(|c| c.starts_with("200000000002")));
}

#[tokio::test]
async fn what_to_order_and_what_does_not_sell() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let supplier = party(&h, "Supplier", "supplier").await;
    let buyer = party(&h, "Buyer", "customer").await;
    let fast = item(&h, json!({"name": "Fast", "reorder_level": "5"})).await;
    let slow = item(&h, json!({"name": "Slow"})).await;
    let before = party(&h, "Supplier before", "supplier").await;
    trade(&h, "purchase", &supplier, "2026-01-02", &fast, "2", "100").await;
    trade(&h, "purchase", &before, "2026-01-01", &fast, "2", "100").await;
    trade(&h, "purchase", &supplier, "2026-01-01", &slow, "7", "200").await;
    trade(&h, "sale", &buyer, "2026-01-03", &fast, "1", "150").await;
    let order = call(&h, "sb_stock.reorder.suggest", json!({})).await;
    let rows = order["rows"].as_array().expect("rows");
    assert_eq!(rows.len(), 1, "{order}");
    assert_eq!(rows[0]["on_hand"], "3");
    assert_eq!(rows[0]["suggested"], "7");
    assert_eq!(rows[0]["by_sales"], false);
    assert_eq!(rows[0]["supplier_name"], "Supplier");

    let idle = call(&h, "sb_stock.reorder.idle", json!({})).await;
    assert_eq!(idle["rows"][0]["name"], "Slow", "{idle}");
    // both last moved months ago: 7 x 200 of the one never sold, 3 x 100 of the other
    assert_eq!(idle["total"]["minor"], "1700");

    let report = call(
        &h,
        "sb_stock.report.stock_movement",
        json!({"from": "2026-01-03", "to": "2026-01-31"}),
    )
    .await;
    assert_eq!(report["rows"][0]["opening"], "4");
    assert_eq!(report["rows"][0]["out"], "1");
    assert_eq!(report["rows"][0]["closing"], "3");
}

#[tokio::test]
async fn bought_by_the_carton_sold_by_the_piece() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let supplier = party(&h, "Supplier", "supplier").await;
    let buyer = party(&h, "Buyer", "customer").await;
    let cup = item(&h, json!({"name": "Cup", "barcode": "1", "pack_label": "carton", "pack_size": "12", "pack_barcode": "12"})).await;
    let buy = json!({"kind": "purchase", "party_id": supplier, "date": "2026-03-01", "due_date": "2026-03-01", "post": true,
                     "notes": "", "lines": [{"item_id": cup, "qty": "2", "pack": true, "unit_price_minor": "12000"}]});
    call(&h, "sb_trade.invoice.save", buy).await;
    trade(&h, "sale", &buyer, "2026-03-02", &cup, "5", "1500").await;
    let card = call(&h, "sb_stock.item.get", json!({"id": cup})).await;
    assert_eq!(card["on_hand"], "19");
    assert_eq!(card["cost"]["minor"], "1000");
    assert_eq!(card["last_buy"]["price"]["minor"], "1000");
    assert_eq!(card["pack"]["barcode"], "12");
}

#[tokio::test]
async fn only_an_item_with_a_minimum_runs_low_and_picked_ones_come_alone() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    item(&h, json!({"name": "No minimum"})).await;
    let plate = item(&h, json!({"name": "Plate", "reorder_level": "3"})).await;

    let low = call(&h, "sb_stock.item.query", json!({"stock": "low"})).await;
    assert_eq!(low["total"], 1);
    assert_eq!(low["low"], 1);
    assert_eq!(low["rows"][0]["name"], "Plate");

    let picked = call(&h, "sb_stock.item.query", json!({"ids": [plate]})).await;
    assert_eq!(picked["total"], 1);
    assert_eq!(picked["rows"][0]["id"], json!(plate));
}

#[tokio::test]
async fn a_rounding_step_in_the_shops_money_leaves_foreign_prices_exact() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let cheap = item(
        &h,
        json!({"name": "A", "price_minor": "100", "price_unit": "USD"}),
    )
    .await;
    item(
        &h,
        json!({"name": "B", "price_minor": "1200", "price_unit": "USD"}),
    )
    .await;
    item(&h, json!({"name": "C", "price_minor": "1100"})).await;

    let done = call(
        &h,
        "sb_stock.price.bulk",
        json!({"list": "retail", "mode": "percent", "value": "10", "round": "250", "apply": true}),
    )
    .await;
    assert_eq!(done["changed"], 3);
    assert_eq!(done["rows"][0]["new"]["minor"], "110");
    assert_eq!(done["rows"][1]["new"]["minor"], "1320");
    assert_eq!(done["rows"][2]["new"]["minor"], "1250");
    let card = call(&h, "sb_stock.item.get", json!({"id": cheap})).await;
    assert_eq!(card["price"]["minor"], "110");
}

#[tokio::test]
async fn a_quick_correction_names_its_movement() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let cup = item(&h, json!({"name": "Cup"})).await;
    let made = call(
        &h,
        "sb_stock.count.quick",
        json!({"item_id": cup, "change": "10", "unit_cost_minor": "500", "date": "2026-02-01",
               "reason": "found"}),
    )
    .await;
    assert_eq!(made["number"], "SC-2026-02-01", "{made}");
    let one = call(&h, "sb_stock.stock.move_get", json!({"id": made["id"]})).await;
    assert_eq!(one["id"], made["id"]);
    assert_eq!(one["item_id"], cup.as_str());
    assert_eq!(one["qty"], "10");
    assert_eq!(one["note"], "found");
    assert_eq!(
        (&one["kind"], &one["counted"]),
        (&json!("in"), &json!(null))
    );
    let quick = |k: &str, v: &str| json!({"item_id": cup, k: v, "date": "2026-02-01"});
    for (key, value, kind, qty, counted) in [
        ("change", "-2", "out", "2", json!(null)),
        ("counted", "7", "adjust", "-1", json!("7")),
        ("change", "3", "in", "3", json!(null)),
    ] {
        let made = call(&h, "sb_stock.count.quick", quick(key, value)).await;
        let one = call(&h, "sb_stock.stock.move_get", json!({"id": made["id"]})).await;
        assert_eq!(one["kind"], kind, "{one}");
        assert_eq!(one["qty"], qty, "{one}");
        assert_eq!(one["counted"], counted, "{one}");
    }
    assert_ne!(one["item_code"], "");

    let buyer = party(&h, "Buyer", "customer").await;
    trade(&h, "sale", &buyer, "2026-02-02", &cup, "4", "900").await;
    let sold = call(
        &h,
        "sb_stock.stock.journal",
        json!({"item_id": cup, "kind": "out"}),
    )
    .await;
    let sold = &sold["rows"][0];
    let one = call(&h, "sb_stock.stock.move_get", json!({"id": sold["id"]})).await;
    assert_ne!(one["invoice_number"], "", "{one}");
    assert_eq!(one["invoice_number"], sold["invoice_number"]);

    let e = h
        .call(&h.admin, "sb_stock.stock.move_get", json!({"id": cup}))
        .await
        .expect_err("not a movement");
    assert_eq!(e.status.as_u16(), 404, "{e}");
    let e = h
        .call(&h.admin, "sb_stock.item.get", json!({"id": made["id"]}))
        .await
        .expect_err("not an item");
    assert_eq!(e.status.as_u16(), 404, "{e}");
}

#[tokio::test]
async fn the_newest_goods_come_first_when_asked() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    for name in ["B", "C", "A"] {
        item(&h, json!({"name": name})).await;
    }
    let found = call(&h, "sb_stock.item.query", json!({"sort": "newest"})).await;
    assert_eq!(found["rows"][0]["name"], "A");
    assert_eq!(found["rows"][2]["name"], "B");
}

#[tokio::test]
async fn a_previewed_number_is_the_one_the_record_gets() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let next = async |kind: &str| {
        call(&h, "sb_setup.number.next", json!({"kind": kind})).await["number"]
            .as_str()
            .expect("number")
            .to_string()
    };
    let code = next("item").await;
    assert_eq!(next("item").await, code, "nothing is taken");
    let cup = item(&h, json!({"name": "Cup"})).await;
    let saved = call(&h, "sb_stock.item.get", json!({"id": cup})).await;
    assert_eq!(saved["code"], code.as_str(), "{saved}");
    call(
        &h,
        "sb_stock.count.quick",
        json!({"item_id": cup, "change": "5", "unit_cost_minor": "500", "date": "2026-03-01"}),
    )
    .await;

    let buyer = party(&h, "Buyer", "customer").await;
    let number = next("sale").await;
    trade(&h, "sale", &buyer, "2026-03-02", &cup, "1", "900").await;
    let moves = call(&h, "sb_stock.stock.journal", json!({"item_id": cup})).await;
    assert_eq!(moves["rows"][0]["invoice_number"], number.as_str());
    assert_ne!(next("sale").await, number);

    for kind in [
        "warehouse",
        "purchase",
        "receipt",
        "payment",
        "expense",
        "move",
        "bank",
        "journal",
    ] {
        assert_ne!(next(kind).await, "", "{kind}");
    }
    assert!(
        h.call(&h.admin, "sb_setup.number.next", json!({"kind": "gift"}))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn the_short_profit_page_agrees_with_the_books() {
    let Some(h) = harness!() else { return };
    basic_books(&h.ctx(&h.admin)).await;
    let cup = item(&h, json!({"name": "Cup"})).await;
    let supplier = party(&h, "Supplier", "supplier").await;
    let buyer = party(&h, "Buyer", "customer").await;
    trade(&h, "purchase", &supplier, "2026-03-01", &cup, "10", "600").await;
    trade(&h, "sale", &buyer, "2026-03-02", &cup, "4", "900").await;
    let range = json!({"from": "2026-03-01", "to": "2026-03-31"});
    let page = call(&h, "sb_ledger.profit.simple", range).await;
    let of = |key: &str| {
        let rows = page["rows"].as_array().expect("rows");
        let row = rows.iter().find(|r| r["key"] == key).expect("row");
        row["amounts"][0]["minor"].clone()
    };
    assert_eq!(of("sales"), "3600", "{page}");
    assert_eq!(of("purchases_in"), "6000", "{page}");
    assert_eq!(of("cogs"), "2400", "{page}");
    assert_eq!(of("net"), "1200", "{page}");
    assert_eq!(page["missing_cost"], false);
    let bad = json!({"from": "soon", "to": "2026-03-31"});
    assert!(
        h.call(&h.admin, "sb_ledger.profit.simple", bad)
            .await
            .is_err()
    );
}
