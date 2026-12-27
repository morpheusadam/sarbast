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
pub mod reports;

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
                        "cost_unit": { "type": ["string", "null"] },
                        "reorder_level": { "type": ["string", "number"] },
                        "barcode": { "type": ["string", "null"] }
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
                        "cost_minor": { "type": ["string", "integer"] },
                        "price_unit": { "type": ["string", "null"] },
                        "cost_unit": { "type": ["string", "null"] },
                        "reorder_level": { "type": ["string", "number"] },
                        "barcode": { "type": ["string", "null"] },
                        "active": { "type": "boolean" }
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
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("The 80 most recent posted stock moves, newest first."),
            handler(|ctx: Ctx, input: Value| async move { moves::recent(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_stock.count.get",
                "Open stock count",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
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
        Ok(())
    }
}
