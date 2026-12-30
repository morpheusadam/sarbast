//! What the Sales & Inventory edition adds to the stock area, and how it is registered.

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Registrar, Tier, handler};

use crate::{prices, query, remove, reorder};

/// An input schema of optional fields, strict.
fn schema(required: &[&str], props: Value) -> Value {
    json!({ "type": "object", "required": required, "additionalProperties": false, "properties": props })
}

macro_rules! query {
    ($r:ident, $id:literal, $title:literal, $schema:expr, $f:path) => {
        sarbast_posting::strict::capability(
            $r,
            CapabilityDescriptor::query($id, $title, $schema).describe($title),
            handler(|ctx: Ctx, input: Value| async move { $f(&ctx, input).await }),
        );
    };
}

macro_rules! command {
    ($r:ident, $id:literal, $title:literal, $tier:ident, $schema:expr, $f:path) => {
        sarbast_posting::strict::capability(
            $r,
            CapabilityDescriptor::command($id, $title, Tier::$tier, $schema).describe($title),
            handler(|ctx: Ctx, input: Value| async move {
                sotun_engine::unit(&ctx, Box::pin($f(&ctx, input))).await
            }),
        );
    };
}

pub(crate) fn register(r: &mut Registrar) {
    let text = || json!({ "type": ["string", "null"] });
    let int = || json!({ "type": "integer" });
    let id = || schema(&["id"], json!({ "id": { "type": "string" } }));
    let none = || schema(&[], json!({}));

    query!(
        r,
        "sb_stock.item.query",
        "Find items, a page at a time",
        schema(
            &[],
            json!({ "search": text(), "category": text(), "stock": text(), "visibility": text(),
                    "sort": text(), "page": int(), "page_size": int(), "party_id": text(),
                    "rows_only": { "type": "boolean" },
                    "ids": { "type": ["array", "null"], "items": { "type": "string" } } })
        ),
        query::items
    );
    query!(
        r,
        "sb_stock.item.get",
        "One item with its stock, prices and trade",
        id(),
        query::item
    );
    query!(
        r,
        "sb_stock.item.picture",
        "The picture of one item",
        id(),
        query::picture
    );
    query!(
        r,
        "sb_stock.stock.journal",
        "Stock movements, a page at a time",
        schema(
            &[],
            json!({ "item_id": text(), "warehouse_id": text(), "from": text(), "to": text(),
                    "kind": text(), "page": int(), "page_size": int() })
        ),
        query::journal
    );
    query!(
        r,
        "sb_stock.stock.move_get",
        "One stock movement",
        id(),
        query::move_get
    );
    query!(
        r,
        "sb_stock.warehouse.goods",
        "The goods of one warehouse",
        schema(
            &["id"],
            json!({ "id": { "type": "string" }, "search": text(), "page": int(), "page_size": int() })
        ),
        query::warehouse_goods
    );
    command!(
        r,
        "sb_stock.item.delete",
        "Delete an item that was never used",
        Draft,
        id(),
        remove::item
    );
    command!(
        r,
        "sb_stock.warehouse.delete",
        "Delete a warehouse that was never used",
        Draft,
        id(),
        remove::warehouse
    );
    command!(
        r,
        "sb_stock.barcode.assign",
        "Give items without a barcode one of the shop's own",
        Draft,
        schema(
            &["ids"],
            json!({ "ids": { "type": "array", "items": { "type": "string" } } })
        ),
        prices::assign_barcodes
    );
    query!(
        r,
        "sb_stock.price.settings_get",
        "Price list names and order days",
        none(),
        prices::settings
    );
    command!(
        r,
        "sb_stock.price.settings_save",
        "Save price list names and order days",
        Draft,
        schema(
            &[],
            json!({ "second_name": text(), "third_name": text(), "delivery_days": int(), "cover_days": int() })
        ),
        prices::save_settings
    );
    query!(
        r,
        "sb_stock.price.levels",
        "Which customer pays which price",
        none(),
        prices::levels
    );
    command!(
        r,
        "sb_stock.price.level_set",
        "Set the price list of a customer",
        Draft,
        schema(
            &["party_id", "level"],
            json!({ "party_id": { "type": "string" }, "level": { "type": "string" } })
        ),
        prices::set_level
    );
    command!(
        r,
        "sb_stock.price.bulk",
        "Change many prices at once, or preview it",
        Draft,
        schema(
            &["list", "mode", "value"],
            json!({ "search": text(), "category": text(), "list": { "type": "string" }, "from": text(),
                    "mode": { "type": "string" }, "value": { "type": "string" }, "round": text(),
                    "apply": { "type": "boolean" } })
        ),
        prices::bulk
    );
    query!(
        r,
        "sb_stock.price.batches",
        "Recent price changes of many items",
        none(),
        prices::batches
    );
    command!(
        r,
        "sb_stock.price.undo",
        "Take a price change back",
        Draft,
        schema(&["batch"], json!({ "batch": { "type": "string" } })),
        prices::undo
    );
    query!(
        r,
        "sb_stock.reorder.suggest",
        "What to order",
        none(),
        reorder::suggest
    );
    query!(
        r,
        "sb_stock.reorder.idle",
        "Goods that do not sell",
        schema(&[], json!({ "days": int() })),
        reorder::idle
    );
    query!(
        r,
        "sb_stock.report.stock_movement",
        "Report stock_movement",
        crate::reports::schema(),
        reorder::movement
    );
}
