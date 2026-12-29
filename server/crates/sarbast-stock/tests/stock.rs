//! Database tests of the stock area: items, receive and issue (moving-average cost), the moves
//! list, the stock count with its journal entry, item import and the role rules.

use rust_decimal::Decimal;
use sarbast_posting::st;
use sarbast_stock::item::on_hand;
use sarbast_stock::moves::{Move, issue, negative_allowed, receive, reverse_move};
use sarbast_testkit::{fixtures::basic_books, harness};
use serde_json::{Value, json};
use uuid::Uuid;

fn field(body: &Value) -> (&str, &str) {
    (
        body["errors"][0]["path"].as_str().unwrap_or(""),
        body["errors"][0]["code"].as_str().unwrap_or(""),
    )
}

fn mv<'a>(item: Uuid, qty: i64, cost: i128, source_id: &'a str) -> Move<'a> {
    Move {
        date: "2026-03-01",
        item,
        qty: Decimal::from(qty),
        unit_cost_minor: cost,
        source_kind: "test.doc",
        source_id,
        doc_no: "T-1",
        warehouse: None,
    }
}

fn id_of(v: &Value) -> Uuid {
    v["id"].as_str().expect("id").parse().expect("uuid")
}

#[tokio::test]
async fn items_get_codes_and_refuse_a_taken_code() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let it = h
        .call(
            a,
            "sb_stock.item.create",
            json!({"name": "Ring 18k", "unit": "gram", "price_minor": "90000",
                   "reorder_level": "5", "category": "Rings"}),
        )
        .await
        .expect("create");
    assert_eq!(it["code"], json!("IT-001"));
    assert_eq!(it["unit"], json!("gram"));
    assert_eq!(it["price"]["minor"], json!("90000"));
    assert_eq!(it["on_hand"], json!("0"));
    assert_eq!(it["reorder_level"], json!("5"));
    h.call(
        a,
        "sb_stock.item.create",
        json!({"name": "Chain", "code": "CH-1"}),
    )
    .await
    .expect("create with code");
    let dup = h
        .call(
            a,
            "sb_stock.item.create",
            json!({"name": "Other", "code": "CH-1"}),
        )
        .await
        .expect_err("taken code");
    assert_eq!(field(&dup.body), ("code", "item.code_taken"));
    let none = h
        .call(a, "sb_stock.item.create", json!({"name": ""}))
        .await
        .expect_err("no name");
    assert_eq!(field(&none.body), ("name", "item.name_required"));
    let list = h
        .call(a, "sb_stock.item.list", json!({}))
        .await
        .expect("list");
    let codes: Vec<&str> = list
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|i| i["code"].as_str())
        .collect();
    assert_eq!(codes, vec!["CH-1", "IT-001"]);
}

#[tokio::test]
async fn receive_and_issue_keep_stock_and_average_cost() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let item = id_of(
        &h.call(a, "sb_stock.item.create", json!({"name": "Bracelet"}))
            .await
            .expect("create"),
    );
    let r1 = receive(&ctx, &mv(item, 10, 100, "p1:1"))
        .await
        .expect("receive 1");
    assert_eq!(r1.value_minor, 1000);
    receive(&ctx, &mv(item, 10, 200, "p2:1"))
        .await
        .expect("receive 2");
    // the same source again changes nothing
    let again = receive(&ctx, &mv(item, 10, 200, "p2:1"))
        .await
        .expect("receive again");
    assert!(again.record.is_some());
    assert_eq!(on_hand(&ctx, item).await.unwrap(), Decimal::from(20));
    let rec = st::get(&ctx, "stock", "item", item).await.unwrap();
    assert_eq!(st::minor_of(&rec, "cost_minor"), 150);

    let out = issue(&ctx, &mv(item, 5, 0, "s1:1")).await.expect("issue");
    assert_eq!(out.value_minor, 750);
    assert_eq!(on_hand(&ctx, item).await.unwrap(), Decimal::from(15));

    let err = issue(&ctx, &mv(item, 50, 0, "s2:1"))
        .await
        .expect_err("too much");
    assert_eq!(err.code, "insufficient_stock");

    // undo the sale: the stock comes back at the cost it left with
    let sale = out.record.expect("move");
    reverse_move(&ctx, &sale, "test.void", "2026-03-02")
        .await
        .expect("reverse");
    assert_eq!(on_hand(&ctx, item).await.unwrap(), Decimal::from(20));

    let list = h
        .call(a, "sb_stock.item.list", json!({}))
        .await
        .expect("list");
    assert_eq!(list[0]["on_hand"], json!("20"));
    assert_eq!(list[0]["cost"]["minor"], json!("150"));

    let moves = h
        .call(a, "sb_stock.stock.moves", json!({}))
        .await
        .expect("moves");
    let moves = moves.as_array().unwrap();
    assert_eq!(moves.len(), 4);
    assert_eq!(moves[0]["date"], json!("2026-03-02"));
    assert_eq!(moves[0]["kind"], json!("in"));
    assert_eq!(moves[0]["item_name"], json!("Bracelet"));
    assert!(moves.iter().any(|m| m["kind"] == json!("out")));
}

#[tokio::test]
async fn count_post_books_the_difference() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    let item = id_of(
        &h.call(a, "sb_stock.item.create", json!({"name": "Coin"}))
            .await
            .expect("create"),
    );
    receive(&ctx, &mv(item, 10, 100, "p1:1"))
        .await
        .expect("receive");

    let c = h
        .call(a, "sb_stock.count.get", json!({}))
        .await
        .expect("get");
    assert_eq!(c["id"], json!("new"));
    assert_eq!(c["lines"][0]["expected"], json!("10"));
    assert_eq!(c["lines"][0]["counted"], Value::Null);

    let bad = h
        .call(
            a,
            "sb_stock.count.save",
            json!({"lines": [{"item_id": Uuid::new_v4().to_string(), "counted": "1"}]}),
        )
        .await
        .expect_err("unknown item");
    assert_eq!(field(&bad.body).0, "lines.0.item_id");

    h.call(
        a,
        "sb_stock.count.save",
        json!({"lines": [{"item_id": item.to_string(), "counted": "8"}], "post": false,
               "date": "2026-03-05"}),
    )
    .await
    .expect("save");
    let c = h
        .call(a, "sb_stock.count.get", json!({}))
        .await
        .expect("get saved");
    assert_ne!(c["id"], json!("new"));
    assert_eq!(c["date"], json!("2026-03-05"));
    assert_eq!(c["lines"][0]["counted"], json!("8"));

    let done = h
        .call(a, "sb_stock.count.save", json!({"lines": [], "post": true}))
        .await
        .expect("post");
    assert_eq!(done, json!({"ok": true}));
    assert_eq!(on_hand(&ctx, item).await.unwrap(), Decimal::from(8));

    let entries = st::list_all(
        &ctx,
        "ledger",
        "journal_entry",
        Some(json!({"source_kind": "stock.count"})),
        &[],
    )
    .await
    .unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(st::str_of(&entries[0], "date"), Some("2026-03-05"));

    let moves = h
        .call(a, "sb_stock.stock.moves", json!({}))
        .await
        .expect("moves");
    assert_eq!(moves[0]["kind"], json!("adjust"));
    assert_eq!(moves[0]["qty"], json!("-2"));
    assert_eq!(moves[0]["doc_no"], json!("SC-2026-03-05"));

    let next = h
        .call(a, "sb_stock.count.get", json!({}))
        .await
        .expect("next count");
    assert_eq!(next["id"], json!("new"));
    assert_eq!(next["lines"][0]["expected"], json!("8"));
}

#[tokio::test]
async fn count_without_value_change_needs_no_books() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    // cost 0: the difference has no value, so nothing is posted to the ledger
    let item = id_of(
        &h.call(a, "sb_stock.item.create", json!({"name": "Box"}))
            .await
            .expect("create"),
    );
    h.call(
        a,
        "sb_stock.count.save",
        json!({"lines": [{"item_id": item.to_string(), "counted": "3"}], "post": true}),
    )
    .await
    .expect("post");
    assert_eq!(on_hand(&ctx, item).await.unwrap(), Decimal::from(3));
}

#[tokio::test]
async fn import_items() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    h.call(
        a,
        "sb_stock.item.create",
        json!({"name": "Old", "code": "OLD"}),
    )
    .await
    .expect("create");
    let text = "name,code,price\nRing,R-1,1500\n,R-2,10\nChain,old,12.5\nPin,,300";
    let pre = h
        .call(a, "sb_stock.import.preview", json!({"text": text}))
        .await
        .expect("preview");
    assert_eq!(pre["target"], json!("items"));
    assert_eq!(pre["issues"].as_array().map(Vec::len), Some(3));
    let done = h
        .call(a, "sb_stock.import.commit", json!({"text": text}))
        .await
        .expect("commit");
    assert_eq!(done["imported"], json!(2));
    let list = h
        .call(a, "sb_stock.item.list", json!({}))
        .await
        .expect("list");
    assert_eq!(list.as_array().map(Vec::len), Some(3));
}

#[tokio::test]
async fn roles_and_raw_moves() {
    let Some(h) = harness!() else { return };
    let viewer = h.as_role("stock.viewer").await;
    h.call(&viewer, "sb_stock.item.list", json!({}))
        .await
        .expect("viewer lists");
    h.call(&viewer, "sb_stock.count.get", json!({}))
        .await
        .expect("viewer reads the count");
    let err = h
        .call(&viewer, "sb_stock.item.create", json!({"name": "Nope"}))
        .await
        .expect_err("viewer create");
    assert_eq!(err.status.as_u16(), 403, "{err}");

    let manager = h.as_role("stock.manager").await;
    let it = h
        .call(&manager, "sb_stock.item.create", json!({"name": "Ok"}))
        .await
        .expect("manager creates");
    // a raw move over the record API stays a draft: state is read-only, the stock level ignores it,
    // and the move cannot be changed afterwards
    let raw = h
        .create(
            &manager,
            "stock",
            "stock_move",
            json!({"date": "2026-03-01", "item": it["id"], "direction": "in", "qty": "5",
                   "state": "posted"}),
        )
        .await;
    let ctx = h.ctx(&manager);
    let item = id_of(&it);
    if let Ok(m) = raw {
        assert_eq!(m["state"], json!("draft"));
        let patched = h
            .patch(
                &manager,
                "stock",
                "stock_move",
                m["id"].as_str().expect("id"),
                m["version"].as_i64().unwrap_or(1),
                json!({"state": "posted"}),
            )
            .await
            .expect_err("raw update");
        assert_eq!(patched.status.as_u16(), 403, "{patched}");
    }
    assert_eq!(on_hand(&ctx, item).await.unwrap(), Decimal::ZERO);
}

#[tokio::test]
async fn items_are_edited_and_the_unit_locks_after_a_move() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let it = h
        .call(
            a,
            "sb_stock.item.create",
            json!({"name": "Pin", "code": "P-1", "cost_minor": "40"}),
        )
        .await
        .expect("create");
    h.call(
        a,
        "sb_stock.item.create",
        json!({"name": "Clip", "code": "C-1"}),
    )
    .await
    .expect("second");
    let edit = |code: &str, unit: &str| {
        json!({"id": it["id"], "name": "Pin 2", "code": code, "unit": unit,
               "price_minor": "150", "reorder_level": "3", "category": "Small", "active": false})
    };
    let out = h
        .call(a, "sb_stock.item.update", edit("P-1", "gram"))
        .await
        .expect("edit");
    assert_eq!(out["name"], json!("Pin 2"));
    assert_eq!(out["unit"], json!("gram"));
    assert_eq!(out["price"]["minor"], json!("150"));
    assert_eq!(out["cost"]["minor"], json!("40"));
    assert_eq!(out["active"], json!(false));
    // a counted item's cost is what the books say; a service's is the shop's own default
    let mut buy = edit("P-1", "gram");
    buy["buy_price_minor"] = json!("77");
    let out = h
        .call(a, "sb_stock.item.update", buy.clone())
        .await
        .expect("edit");
    assert_eq!(out["cost"]["minor"], json!("40"));
    buy["service"] = json!(true);
    let out = h
        .call(a, "sb_stock.item.update", buy.clone())
        .await
        .expect("service");
    assert_eq!(out["cost"]["minor"], json!("77"));
    buy["service"] = json!(false);
    buy["tracked"] = json!(true);
    h.call(a, "sb_stock.item.update", buy).await.expect("back");
    let dup = h
        .call(a, "sb_stock.item.update", edit("C-1", "gram"))
        .await
        .expect_err("taken code");
    assert_eq!(field(&dup.body), ("code", "item.code_taken"));
    receive(&h.ctx(a), &mv(id_of(&it), 1, 100, "e1:1"))
        .await
        .expect("stock in");
    let locked = h
        .call(a, "sb_stock.item.update", edit("P-1", "box"))
        .await
        .expect_err("unit locked");
    assert_eq!(field(&locked.body), ("unit", "item.unit_locked"));
    let viewer = h.as_role("stock.viewer").await;
    let err = h
        .call(&viewer, "sb_stock.item.update", edit("P-1", "gram"))
        .await
        .expect_err("viewer edit");
    assert_eq!(err.status.as_u16(), 403, "{err}");
}

#[tokio::test]
async fn stock_may_go_below_zero_only_when_the_company_allows_it() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    let item = id_of(
        &h.call(a, "sb_stock.item.create", json!({"name": "Ring"}))
            .await
            .expect("create"),
    );
    receive(&ctx, &mv(item, 2, 100, "p1:1"))
        .await
        .expect("receive");
    let err = issue(&ctx, &mv(item, 5, 0, "s1:1"))
        .await
        .expect_err("blocked by default");
    assert_eq!(err.code, "insufficient_stock");

    let company = st::create(
        &ctx,
        "setup",
        "company",
        &st::rec(json!({"name": "Shop", "allow_negative_stock": true})),
        &[],
    )
    .await
    .expect("company");
    assert!(negative_allowed(&ctx).await.unwrap());
    issue(&ctx, &mv(item, 5, 0, "s2:1"))
        .await
        .expect("allowed below zero");
    assert_eq!(on_hand(&ctx, item).await.unwrap(), Decimal::from(-3));
    let _ = company;
}

#[tokio::test]
async fn barcodes_are_unique_per_tenant() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let first = h
        .call(
            a,
            "sb_stock.item.create",
            json!({"name": "Scale item", "unit": "kg", "barcode": "2100001"}),
        )
        .await
        .expect("create");
    assert_eq!(first["barcode"], json!("2100001"));
    let dup = h
        .call(
            a,
            "sb_stock.item.create",
            json!({"name": "Twin", "barcode": "2100001"}),
        )
        .await
        .expect_err("taken barcode");
    assert_eq!(field(&dup.body), ("barcode", "item.barcode_taken"));
    // two items without a barcode are fine
    for n in ["No code A", "No code B"] {
        h.call(a, "sb_stock.item.create", json!({"name": n, "barcode": ""}))
            .await
            .expect("empty barcode");
    }
    let second = h
        .call(
            a,
            "sb_stock.item.create",
            json!({"name": "Other", "barcode": "2100002"}),
        )
        .await
        .expect("create other");
    let mut edit = json!({"id": second["id"], "name": "Other", "code": second["code"],
                          "unit": "piece", "barcode": "2100001"});
    let clash = h
        .call(a, "sb_stock.item.update", edit.clone())
        .await
        .expect_err("update clash");
    assert_eq!(field(&clash.body), ("barcode", "item.barcode_taken"));
    // an item may keep its own barcode on edit
    edit["barcode"] = json!("2100002");
    h.call(a, "sb_stock.item.update", edit)
        .await
        .expect("keep own");
}

/// Two warehouses: goods go in, move, are counted while a sale happens, and one item is corrected.
/// Stock and books agree at every step.
#[tokio::test]
async fn warehouses_transfer_and_count_apart() {
    let Some(h) = harness!() else { return };
    let a = &h.admin;
    let ctx = h.ctx(a);
    basic_books(&ctx).await;
    // the count screen with its stock snapshot is the Sales & Inventory one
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
        &st::rec(json!({ "edition_profile": "inventory" })),
        &[],
    )
    .await
    .expect("edition");
    let shop = h
        .call(a, "sb_stock.warehouse.list", json!({}))
        .await
        .expect("list");
    let shop = id_of(&shop[0]);
    let store = h
        .call(a, "sb_stock.warehouse.save", json!({"name": "Store"}))
        .await
        .expect("save");
    let store = id_of(&store);
    // 10 in stock at 100 from the start: inventory 1000 against the opening balance
    let item = h
        .call(
            a,
            "sb_stock.item.create",
            json!({"name": "Tea", "cost_minor": "100", "opening_qty": "10", "pack_size": "12",
                   "pack_label": "Carton", "pack_barcode": "P1", "tax_rate": "9"}),
        )
        .await
        .expect("create");
    assert_eq!(item["on_hand"], json!("10"));
    assert_eq!(item["pack"]["size"], json!("12"));
    assert_eq!(item["tax_rate"], json!("9"));
    let item = id_of(&item);
    let ids = json!({"from_id": shop.to_string(), "to_id": store.to_string(), "idem_key": "k1",
                     "lines": [{"item_id": item.to_string(), "qty": "4"}]});
    let t = h
        .call(a, "sb_stock.transfer.save", ids.clone())
        .await
        .expect("transfer");
    let again = h
        .call(a, "sb_stock.transfer.save", ids)
        .await
        .expect("again");
    assert_eq!(t, again);
    let at = async |w: Uuid| {
        sarbast_stock::item::on_hand_in(&ctx, item, w)
            .await
            .unwrap()
            .to_string()
            .parse::<f64>()
            .unwrap()
    };
    assert_eq!((at(shop).await, at(store).await), (6.0, 4.0));
    let short = h
        .call(
            a,
            "sb_stock.transfer.save",
            json!({"from_id": shop.to_string(), "to_id": store.to_string(),
                   "lines": [{"item_id": item.to_string(), "qty": "7"}]}),
        )
        .await
        .expect_err("only 6 there");
    assert_eq!(short.body["code"], json!("insufficient_stock"), "{short}");
    // a warehouse with goods cannot be switched off
    let full = h
        .call(
            a,
            "sb_stock.warehouse.save",
            json!({"id": store.to_string(), "name": "Store", "active": false}),
        )
        .await
        .expect_err("not empty");
    assert_eq!(field(&full.body).1, "warehouse.has_stock");

    // the shop compares a count with the stock at the moment it was typed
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
        &st::rec(json!({ "edition_profile": "inventory" })),
        &[],
    )
    .await
    .expect("edition");
    // counted 5 of 6 in the shop, then 2 are sold there before the count is posted: 3 are left
    let count = json!({"warehouse_id": shop.to_string(),
                       "lines": [{"item_id": item.to_string(), "counted": "5"}]});
    h.call(a, "sb_stock.count.save", count).await.expect("save");
    issue(&ctx, &mv(item, 2, 0, "s1:1")).await.expect("sale");
    let post = json!({"warehouse_id": shop.to_string(), "post": true, "lines": []});
    h.call(a, "sb_stock.count.save", post).await.expect("post");
    assert_eq!((at(shop).await, at(store).await), (3.0, 4.0));

    h.call(
        a,
        "sb_stock.count.quick",
        json!({"item_id": item.to_string(), "warehouse_id": store.to_string(), "change": "-1",
               "reason": "broken"}),
    )
    .await
    .expect("quick");
    assert_eq!(at(store).await, 3.0);
    let moves = json!({"item_id": item.to_string(), "kind": "adjust"});
    let moves = h
        .call(a, "sb_stock.stock.journal", moves)
        .await
        .expect("journal");
    assert!(
        moves["rows"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["note"] == json!("broken")),
        "{moves}"
    );
    let undo = json!({"id": t["id"], "reason": "wrong shelf"});
    let e = h
        .call(a, "sb_stock.transfer.void", undo)
        .await
        .expect_err("only 3 of the 4 are still there");
    assert_eq!(e.code, "insufficient_stock", "{e}");

    let card = json!({"item_id": item.to_string(), "warehouse_id": store.to_string()});
    let card = h.call(a, "sb_stock.stock.moves", card).await.expect("card");
    let sum: f64 = card
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["qty"].as_str().unwrap().parse::<f64>().unwrap())
        .sum();
    assert_eq!(sum, 3.0);
    // opening 1000, two corrections of 100 each
    let entries = st::list_all(&ctx, "ledger", "journal_entry", None, &[])
        .await
        .unwrap();
    assert_eq!(entries.len(), 3);
}

/// Ten counted as eight, five more received before the count is posted: the shop books the two that
/// were missing when it counted, the other editions make the shelf say eight.
#[tokio::test]
async fn an_open_count_keeps_its_stock_snapshot_in_the_shop_edition_only() {
    for (edition, expected, left) in [("gold", "15", 8), ("inventory", "10", 13)] {
        let Some(h) = harness!() else { return };
        let a = &h.admin;
        let ctx = h.ctx(a);
        basic_books(&ctx).await;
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
            &st::rec(json!({ "edition_profile": edition })),
            &[],
        )
        .await
        .expect("edition");
        let item = id_of(
            &h.call(a, "sb_stock.item.create", json!({"name": "Coin"}))
                .await
                .expect("create"),
        );
        receive(&ctx, &mv(item, 10, 100, "p1:1"))
            .await
            .expect("receive");
        let counted =
            json!({"lines": [{"item_id": item.to_string(), "counted": "8"}], "post": false});
        h.call(a, "sb_stock.count.save", counted)
            .await
            .expect("save");
        receive(&ctx, &mv(item, 5, 100, "p2:1"))
            .await
            .expect("receive");
        let c = h
            .call(a, "sb_stock.count.get", json!({}))
            .await
            .expect("get");
        assert_eq!(c["lines"][0]["expected"], json!(expected), "{edition}");
        h.call(a, "sb_stock.count.save", json!({"lines": [], "post": true}))
            .await
            .expect("post");
        assert_eq!(
            on_hand(&ctx, item).await.unwrap(),
            Decimal::from(left),
            "{edition}"
        );
    }
}
