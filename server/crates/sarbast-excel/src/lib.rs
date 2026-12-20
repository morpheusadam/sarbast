//! `sb_excel`: the Live Excel Folder, phase P1 (full foldered export).
//!
//! `sb_excel.export.run` writes one workbook per model (hidden `_id` / `_ver` columns, a very
//! hidden `_sb` meta sheet, posted documents locked) and stores the export baseline server side
//! (append-only models `excel.xs_export`, `excel.xs_workbook`, `excel.xs_base_row`). Later
//! phases ingest edited workbooks by diffing them against that baseline.
//! Spec: `Plan/Specs/Excel-Live-Sync.md` 3, 4.1, 6.

pub mod export;
pub mod fmt;
pub mod profile;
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
        r.capability(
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
        r.capability(
            CapabilityDescriptor::query(
                "sb_excel.export.list",
                "List past Excel exports",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("The last 50 exports with their files (generation, rows, hash).")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, _i: Value| async move { export::list(&ctx).await }),
        );
        Ok(())
    }
}
