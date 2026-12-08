//! `sb_ledger`: the ledger area of Sarbast.
//!
//! This is the skeleton. The area package adds capabilities in new files under `src/`
//! (one module per aggregate), registers them in `Plugin::build` below, and puts its DB tests in
//! `tests/*.rs` using `sarbast_testkit`. See `server/README.md`.

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, handler};
use sotun_types::Result;

/// The area key used in output of `health.ping`.
pub const AREA: &str = "ledger";
/// The plugin id; every capability of this crate starts with `sb_ledger.`.
pub const ID: &str = "sb_ledger";
/// Policy rules for this crate's `sb_ledger.*` capabilities (`policies.yaml` next to `Cargo.toml`),
/// merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// The kernel plugin of this area. Registered by `sarbast-server`.
pub struct Plugin;

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast ledger".into(),
            // the YAML app of the same name provides the models
            depends_on: vec![AREA.into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        r.capability(
            CapabilityDescriptor::query(
                "sb_ledger.health.ping",
                "Area health ping",
                json!({ "type": "object", "additionalProperties": false }),
            )
            .describe(
                "Answers when the ledger area is loaded; used by tests and the glue smoke checks.",
            ),
            handler(|ctx: Ctx, _input: Value| async move {
                Ok(json!({ "ok": true, "area": AREA, "tenant_id": ctx.principal.tenant_id }))
            }),
        );
        Ok(())
    }
}
