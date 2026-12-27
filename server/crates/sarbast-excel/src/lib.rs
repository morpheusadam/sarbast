//! `sb_excel`: the Live Excel Folder, phase P1 (full foldered export).
//!
//! `sb_excel.export.run` writes one workbook per model (hidden `_id` / `_ver` columns, a very
//! hidden `_sb` meta sheet, posted documents locked) and stores the export baseline server side
//! (append-only models `excel.xs_export`, `excel.xs_workbook`, `excel.xs_base_row`). Later
//! phases ingest edited workbooks by diffing them against that baseline.
//! Spec: `Plan/Specs/Excel-Live-Sync.md` 3, 4.1, 6.

pub mod classify;
pub mod export;
pub mod fmt;
pub mod ingest;
pub mod profile;
pub mod read;
pub mod xlsx;

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::{Door, Result};

/// The plugin id; every capability of this crate starts with `sb_excel.`.
pub const ID: &str = "sb_excel";
/// Policy rules for this crate's capabilities (`policies.yaml`), merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// The kernel plugin of this crate. Registered by `sarbast-server`.
pub struct Plugin;

fn run_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "properties": {
            "locale": { "type": "string", "maxLength": 12, "description": "UI language for headers (fa, en, ar, ckb, tr, fr)" },
            "calendar": { "type": "string", "enum": ["gregorian", "jalali"] },
            "as": { "type": "string", "enum": ["zip", "files"], "description": "zip (one base64 archive) or files (one base64 per workbook)" },
            "split_rows": { "type": "integer", "minimum": 1000, "maximum": 1000000 },
            "models": { "type": "array", "maxItems": 40, "items": { "type": "string", "maxLength": 80 }, "description": "Only these app.model keys" },
            "device_id": { "type": "string", "maxLength": 80 }
        }
    })
}

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast Excel live folder".into(),
            depends_on: vec!["excel".into(), "setup".into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_excel.export.run",
                "Export the books to an Excel folder",
                Tier::Admin,
                run_schema(),
            )
            .describe(
                "Writes one workbook per model into a foldered set (zip or files) and stores the \
                 export baseline. Posted documents are read-only; money is shown in major units.",
            )
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { export::run(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_excel.export.list",
                "List past Excel exports",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("The last 50 exports with their files (generation, rows, hash).")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, _i: Value| async move { export::list(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_excel.ingest.run",
                "Read an edited Excel workbook into a review changeset",
                Tier::Admin,
                json!({ "type": "object", "additionalProperties": false, "required": ["bytes_b64"], "properties": { "bytes_b64": { "type": "string" }, "path": { "type": "string", "maxLength": 400 }, "file_name": { "type": "string", "maxLength": 200 }, "source": { "type": "string", "enum": ["manual", "watcher"] } } }),
            )
            .describe("Reads the file, compares it with the export baseline and the books, and stores a changeset for review. Nothing in the books changes.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { ingest::run(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_excel.changeset.get",
                "Show one Excel changeset",
                json!({ "type": "object", "additionalProperties": false, "required": ["changeset_id"], "properties": { "changeset_id": { "type": "string", "maxLength": 40 } } }),
            )
            .describe("The review payload: changes with per-field old, app and Excel values, and the changeset state.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { ingest::get(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_excel.apply",
                "Apply selected Excel changes",
                Tier::Admin,
                json!({ "type": "object", "additionalProperties": false, "required": ["changeset_id"], "properties": { "changeset_id": { "type": "string", "maxLength": 40 }, "confirm_removals": { "type": "boolean" }, "rows": { "type": "array", "maxItems": 5000, "items": { "type": "object", "additionalProperties": false, "required": ["change_id"], "properties": { "change_id": { "type": "string", "maxLength": 40 }, "fields": { "type": "object", "additionalProperties": { "type": "string", "enum": ["excel", "app"] } } } } } } }),
            )
            .describe("Applies the chosen changes in one unit of work through the model capabilities and advances the baseline.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { ingest::apply(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_excel.undo",
                "Undo an applied Excel changeset",
                Tier::Admin,
                json!({ "type": "object", "additionalProperties": false, "required": ["changeset_id"], "properties": { "changeset_id": { "type": "string", "maxLength": 40 } } }),
            )
            .describe("Reverses the last apply with compensating writes; records edited again since are left alone and listed.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { ingest::undo(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_excel.changeset.list",
                "List Excel changesets",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("The newest Excel changesets with their state.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, _i: Value| async move { ingest::list(&ctx).await }),
        );
        Ok(())
    }
}
