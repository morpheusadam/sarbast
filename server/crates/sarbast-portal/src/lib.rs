//! `sb_portal`: the customer's own page. The shop makes a private link (`staff`), the customer
//! opens it without an account (`web`, `page`), reports payments and signs up; nothing the
//! customer sends touches the books until the shop approves it.

mod otp;
mod page;
mod public;
mod staff;
mod text;
pub mod token;
mod web;

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::Result;

pub use web::router;

/// The area key used in output of `health.ping`.
pub const AREA: &str = "portal";
/// The plugin id; every capability of this crate starts with `sb_portal.`.
pub const ID: &str = "sb_portal";
/// Policy rules for this crate's capabilities, merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");
/// The app of `server/apps/portal`, the models of this crate.
pub(crate) const APP: &str = "portal";

/// The kernel plugin of this area. Registered by `sarbast-server`.
pub struct Plugin;

fn strict(keys: &[&str]) -> Value {
    let props: serde_json::Map<String, Value> =
        keys.iter().map(|k| ((*k).to_string(), json!({}))).collect();
    json!({ "type": "object", "additionalProperties": false, "properties": props })
}

macro_rules! cap {
    ($r:ident, $kind:ident, $id:literal, $title:literal, $keys:expr, $f:path $(, $tier:ident)?) => {
        sarbast_posting::strict::capability(
            $r,
            CapabilityDescriptor::$kind($id, $title, $(Tier::$tier,)? strict($keys))
                .describe($title),
            handler(|ctx: Ctx, input: Value| async move { $f(&ctx, input).await }),
        );
    };
}

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast customer page".into(),
            depends_on: vec![APP.into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_portal.health.ping", "Area health ping", strict(&[]))
                .describe("Answers when the portal area is loaded."),
            handler(|ctx: Ctx, _input: Value| async move {
                Ok(json!({ "ok": true, "area": AREA, "tenant_id": ctx.principal.tenant_id }))
            }),
        );
        cap!(
            r,
            query,
            "sb_portal.counts",
            "Waiting claims and sign-ups",
            &[],
            staff::counts
        );
        cap!(
            r,
            query,
            "sb_portal.link.list",
            "A customer's private links",
            &["party_id"],
            staff::link_list
        );
        cap!(
            r,
            command,
            "sb_portal.link.create",
            "Make a private customer link",
            &["party_id", "days", "preview"],
            staff::link_create,
            Post
        );
        cap!(
            r,
            command,
            "sb_portal.link.revoke",
            "Revoke one or all links of a customer",
            &["id", "party_id"],
            staff::link_revoke,
            Post
        );
        cap!(
            r,
            query,
            "sb_portal.claim.list",
            "Payments customers reported",
            &["status"],
            staff::claim_list
        );
        cap!(
            r,
            command,
            "sb_portal.claim.approve",
            "Record a reported payment as a receipt",
            &["id", "account_id", "on_account"],
            staff::claim_approve,
            Post
        );
        cap!(
            r,
            command,
            "sb_portal.claim.reject",
            "Reject a reported payment",
            &["id", "reason"],
            staff::claim_reject,
            Post
        );
        cap!(
            r,
            query,
            "sb_portal.registration.list",
            "Customers who signed up",
            &["status"],
            staff::registration_list
        );
        cap!(
            r,
            command,
            "sb_portal.registration.approve",
            "Accept a sign-up as a customer",
            &["id", "name"],
            staff::registration_approve,
            Post
        );
        cap!(
            r,
            command,
            "sb_portal.registration.reject",
            "Reject a sign-up",
            &["id", "reason"],
            staff::registration_reject,
            Post
        );
        cap!(
            r,
            query,
            "sb_portal.setting.get",
            "Customer page settings",
            &[],
            staff::setting_get
        );
        cap!(
            r,
            command,
            "sb_portal.setting.save",
            "Change customer page settings",
            &["public_url", "register"],
            staff::setting_save,
            Post
        );
        Ok(())
    }
}
