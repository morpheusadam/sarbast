//! `sb_stock`: the stock area of Sarbast.
//!
//! Items with stock on hand, the recent moves, the stock count and spreadsheet import of items.
//! Capabilities answer in the UI contract shapes (`ui/packages/client-core/src/draft/core.ts`),
//! so the TypeScript adapters pass them through. [`moves`] is the posting API the trade area
//! calls to receive and issue stock (moving-average cost, idempotent per source line).

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::Result;

pub mod count;
mod import;
pub mod item;
pub mod moves;
mod prices;
mod query;
mod remove;
mod reorder;
pub mod reports;
mod shop;
pub mod transfer;
pub mod warehouse;

/// The area key used in output of `health.ping`.
pub const AREA: &str = "stock";
/// The plugin id; every capability of this crate starts with `sb_stock.`.
pub const ID: &str = "sb_stock";
/// Policy rules for this crate's `sb_stock.*` capabilities (`policies.yaml` next to `Cargo.toml`),
/// merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// The kernel plugin of this area. Registered by `sarbast-server`.
pub struct Plugin;

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast stock".into(),
            // the YAML app of the same name provides the models
            depends_on: vec![AREA.into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.health.ping",
                "Area health ping",
                json!({ "type": "object", "additionalProperties": false }),
            )
            .describe(
                "Answers when the stock area is loaded; used by tests and the glue smoke checks.",
            ),
            handler(|ctx: Ctx, _input: Value| async move {
                Ok(json!({ "ok": true, "area": AREA, "tenant_id": ctx.principal.tenant_id }))
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.item.list",
                "List items",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("All items by code with price, cost and stock on hand."),
            handler(|ctx: Ctx, input: Value| async move { item::list(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_stock.item.create",
                "Create an item",
                Tier::Draft,
                json!({
                    "type": "object",
                    "required": ["name"],
                    "additionalProperties": false,
                    "properties": {
                        "name": { "type": "string" },
                        "code": { "type": ["string", "null"] },
                        "category": { "type": ["string", "null"] },
                        "unit": { "type": "string" },
                        "price_minor": { "type": ["string", "integer"] },
                        "cost_minor": { "type": ["string", "integer"] },
                        "price_unit": { "type": ["string", "null"] },
                        "cost_rate": { "type": ["string", "number", "null"] },
                        "cost_unit": { "type": ["string", "null"] },
                        "reorder_level": { "type": ["string", "number"] },
                        "barcode": { "type": ["string", "null"] },
                        "opening_qty": { "type": ["string", "number", "null"] },
                        "warehouse_id": { "type": ["string", "null"] },
                        "description": { "type": ["string", "null"] },
                        "tax_rate": { "type": ["string", "number", "null"] },
                        "unit_label": { "type": ["string", "null"] },
                        "wholesale_price_minor": { "type": ["string", "integer", "null"] },
                        "colleague_price_minor": { "type": ["string", "integer", "null"] },
                        "picture": { "type": ["string", "null"] },
                        "pack_label": { "type": ["string", "null"] },
                        "pack_size": { "type": ["string", "number", "null"] },
                        "pack_price_minor": { "type": ["string", "integer", "null"] },
                        "pack_barcode": { "type": ["string", "null"] },
                        "service": { "type": "boolean" },
                        "tracked": { "type": "boolean" }
                    }
                }),
            )
            .describe("Create a stocked item; an empty code gets the next IT-nnn."),
            handler(|ctx: Ctx, input: Value| async move { item::create(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_stock.item.update",
                "Edit an item",
                Tier::Draft,
                json!({
                    "type": "object",
                    "required": ["id", "name", "code"],
                    "additionalProperties": false,
                    "properties": {
                        "id": { "type": "string" },
                        "name": { "type": "string" },
                        "code": { "type": ["string", "null"] },
                        "category": { "type": ["string", "null"] },
                        "unit": { "type": "string" },
                        "price_minor": { "type": ["string", "integer"] },
                        "buy_price_minor": { "type": "string" },
                        "cost_minor": { "type": ["string", "integer"] },
                        "price_unit": { "type": ["string", "null"] },
                        "cost_unit": { "type": ["string", "null"] },
                        "reorder_level": { "type": ["string", "number"] },
                        "barcode": { "type": ["string", "null"] },
                        "active": { "type": "boolean" },
                        "description": { "type": ["string", "null"] },
                        "tax_rate": { "type": ["string", "number", "null"] },
                        "unit_label": { "type": ["string", "null"] },
                        "wholesale_price_minor": { "type": ["string", "integer", "null"] },
                        "colleague_price_minor": { "type": ["string", "integer", "null"] },
                        "picture": { "type": ["string", "null"] },
                        "pack_label": { "type": ["string", "null"] },
                        "pack_size": { "type": ["string", "number", "null"] },
                        "pack_price_minor": { "type": ["string", "integer", "null"] },
                        "pack_barcode": { "type": ["string", "null"] },
                        "service": { "type": "boolean" },
                        "tracked": { "type": "boolean" }
                    }
                }),
            )
            .describe(
                "Change an item's names, price and limits, or hide it; the cost is not edited.",
            ),
            handler(|ctx: Ctx, input: Value| async move { item::update(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.stock.moves",
                "Recent stock moves",
                json!({ "type": "object", "additionalProperties": false, "properties": {
                    "item_id": { "type": ["string", "null"] },
                    "warehouse_id": { "type": ["string", "null"] },
                    "from": { "type": ["string", "null"] },
                    "to": { "type": ["string", "null"] },
                    "limit": { "type": "integer" }
                } }),
            )
            .describe("Posted stock moves, newest first: 80 unless `limit` says otherwise."),
            handler(|ctx: Ctx, input: Value| async move { moves::recent(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.stock.levels",
                "Stock by warehouse",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("Stock on hand per item and warehouse; zero is left out."),
            handler(|ctx: Ctx, input: Value| async move { item::levels(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.warehouse.list",
                "List warehouses",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("The warehouses, default first, with item count and stock value."),
            handler(|ctx: Ctx, input: Value| async move { warehouse::list(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_stock.warehouse.save",
                "Save a warehouse",
                Tier::Draft,
                json!({ "type": "object", "required": ["name"], "additionalProperties": false, "properties": {"id": { "type": ["string", "null"] }, "name": { "type": "string" }, "code": { "type": ["string", "null"] }, "address": { "type": ["string", "null"] }, "active": { "type": "boolean" }, "is_default": { "type": "boolean" }} }),
            )
            .describe("Create or change a warehouse; without a code it gets the next WH-nn."),
            handler(|ctx: Ctx, input: Value| async move { warehouse::save(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.transfer.list",
                "List transfers",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("Transfers between warehouses, newest first."),
            handler(|ctx: Ctx, input: Value| async move { transfer::list(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_stock.transfer.save",
                "Move goods between warehouses",
                Tier::Post,
                json!({ "type": "object", "required": ["from_id", "to_id", "lines"], "additionalProperties": false, "properties": {"from_id": { "type": "string" }, "to_id": { "type": "string" }, "date": { "type": ["string", "null"] }, "notes": { "type": ["string", "null"] }, "idem_key": { "type": ["string", "null"] }, "lines": { "type": "array", "items": { "type": "object" } }} }),
            )
            .describe("Move goods from one warehouse to another at their cost."),
            handler(|ctx: Ctx, input: Value| async move { transfer::save(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_stock.transfer.void",
                "Undo a transfer",
                Tier::Post,
                json!({ "type": "object", "required": ["id"], "additionalProperties": false, "properties": {"id": { "type": "string" }, "reason": { "type": ["string", "null"] }} }),
            )
            .describe("Bring the goods of a transfer back."),
            handler(|ctx: Ctx, input: Value| async move { transfer::void(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.count.list",
                "Past stock counts",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("The 80 most recent posted counts and corrections."),
            handler(|ctx: Ctx, input: Value| async move { count::list(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_stock.count.quick",
                "Correct the stock of one item",
                Tier::Post,
                json!({ "type": "object", "required": ["item_id"], "additionalProperties": false, "properties": {"item_id": { "type": "string" }, "warehouse_id": { "type": ["string", "null"] }, "change": { "type": ["string", "number", "null"] }, "counted": { "type": ["string", "number", "null"] }, "reason": { "type": ["string", "null"] }, "date": { "type": ["string", "null"] }, "unit_cost_minor": { "type": ["string", "integer", "null"] }} }),
            )
            .describe("Change the stock of one item (damage, a gift, a mistake) and book the difference."),
            handler(|ctx: Ctx, input: Value| async move { count::quick(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.count.get",
                "Open stock count",
                json!({ "type": "object", "additionalProperties": false, "properties": { "warehouse_id": { "type": ["string", "null"] } } }),
            )
            .describe("The open stock count with expected and counted quantity per item."),
            handler(|ctx: Ctx, input: Value| async move { count::get(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_stock.count.save",
                "Save or post the stock count",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["lines"],
                    "additionalProperties": false,
                    "properties": {
                        "lines": { "type": "array", "items": { "type": "object" } },
                        "post": { "type": "boolean" },
                        "warehouse_id": { "type": ["string", "null"] },
                        "date": { "type": ["string", "null"] }
                    }
                }),
            )
            .describe(
                "Save counted quantities; with `post` book the differences and close the count.",
            ),
            handler(|ctx: Ctx, input: Value| async move { count::save(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.import.preview",
                "Preview an item import",
                json!({
                    "type": "object",
                    "required": ["text"],
                    "additionalProperties": false,
                    "properties": { "text": { "type": "string" } }
                }),
            )
            .describe("Check pasted rows (name, code, price) and list their issues."),
            handler(|ctx: Ctx, input: Value| async move { import::preview(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_stock.import.commit",
                "Import items",
                Tier::Draft,
                json!({
                    "type": "object",
                    "required": ["text"],
                    "additionalProperties": false,
                    "properties": { "text": { "type": "string" } }
                }),
            )
            .describe("Create an item for every pasted row without issues."),
            handler(|ctx: Ctx, input: Value| async move { import::commit(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.report.stock_valuation",
                "Report stock_valuation",
                reports::schema(),
            )
            .describe("Stock on hand and its value as of `to`, as a ReportResult."),
            handler(|ctx: Ctx, input: Value| async move { reports::valuation(&ctx, &input).await }),
        );
        crate::shop::register(r);
        Ok(())
    }
}
