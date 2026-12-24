//! `sb_party`: the party area of Sarbast.
//!
//! Customers and suppliers with balances from the books (SB-13), their statement, the create,
//! update and delete commands and spreadsheet import. Capabilities answer in the UI contract shapes
//! (`ui/packages/client-core/src/draft/core.ts`), so the TypeScript adapters pass them through.
//! [`util`] holds small helpers the stock and trade areas reuse.

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::Result;

pub mod club;
mod import;
pub mod party;
mod profile;
pub mod search;
mod sms;
pub mod smsgw;
pub mod smsgw_live;
pub mod util;

/// The area key used in output of `health.ping`.
pub const AREA: &str = "party";
/// The plugin id; every capability of this crate starts with `sb_party.`.
pub const ID: &str = "sb_party";
/// Policy rules for this crate's `sb_party.*` capabilities (`policies.yaml` next to `Cargo.toml`),
/// merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// The kernel plugin of this area. Registered by `sarbast-server`.
pub struct Plugin;

fn obj_schema() -> Value {
    json!({ "type": "object" })
}

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast party".into(),
            // the YAML app of the same name provides the models
            depends_on: vec![AREA.into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        r.capability(
            CapabilityDescriptor::query(
                "sb_party.health.ping",
                "Area health ping",
                json!({ "type": "object", "additionalProperties": false }),
            )
            .describe(
                "Answers when the party area is loaded; used by tests and the glue smoke checks.",
            ),
            handler(|ctx: Ctx, _input: Value| async move {
                Ok(json!({ "ok": true, "area": AREA, "tenant_id": ctx.principal.tenant_id }))
            }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_party.party.list", "List parties", obj_schema())
                .describe(
                    "Parties of a kind (customer, supplier, both, employee or all) with their balance.",
                ),
            handler(|ctx: Ctx, input: Value| async move { party::list(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_party.party.search",
                "Search parties by name, code or phone",
                obj_schema(),
            )
            .describe(
                "Autocomplete over the folded name, code and phones; most recently used first.",
            ),
            handler(|ctx: Ctx, input: Value| async move { search::search(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_party.party.count",
                "Count the parties a picker can offer",
                obj_schema(),
            )
            .describe(
                "Number of visible parties of a kind; the UI tiers its minimum query length.",
            ),
            handler(|ctx: Ctx, input: Value| async move { search::count(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.party.use_rebuild",
                "Rebuild the last-used projection",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Recompute when each party was last used from the journal."),
            handler(|ctx: Ctx, input: Value| async move { search::use_rebuild(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_party.party.value_dates",
                "Balances by settlement date",
                obj_schema(),
            )
            .describe("What each party owes or is owed, split by settlement date."),
            handler(|ctx: Ctx, input: Value| async move { party::value_dates(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_party.club.points", "Club points", obj_schema())
                .describe("The club point balance and moves of one party, newest first."),
            handler(|ctx: Ctx, input: Value| async move { club::points(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.club.add_points",
                "Add club points",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Earn (positive) or spend (negative) club points of a party."),
            handler(|ctx: Ctx, input: Value| async move { club::add_points(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_party.club.rules", "Club rules", obj_schema())
                .describe("The club rule in force: points per amount spent and the levels."),
            handler(|ctx: Ctx, input: Value| async move { club::rules(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.club.rules_save",
                "Save club rules",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Append a new club rule (points per amount spent, levels)."),
            handler(|ctx: Ctx, input: Value| async move { club::rules_save(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_party.club.status", "Club status", obj_schema())
                .describe("Balance, points earned in all and the level of one party."),
            handler(|ctx: Ctx, input: Value| async move { club::status(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.club.award",
                "Award club points",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Earn the points a purchase is worth under the club rule."),
            handler(|ctx: Ctx, input: Value| async move { club::award(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_party.club.members", "Club members", obj_schema())
                .describe("Every party with club points, with balance and level."),
            handler(|ctx: Ctx, input: Value| async move { club::members(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_party.party.calls", "Contact log", obj_schema())
                .describe("The calls and visits logged for one party, newest first."),
            handler(|ctx: Ctx, input: Value| async move { profile::calls(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.party.add_call",
                "Log a call",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Write down a request of a party and its result."),
            handler(|ctx: Ctx, input: Value| async move { profile::add_call(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.party.delete_call",
                "Remove a log row",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Remove one row of the contact log."),
            handler(
                |ctx: Ctx, input: Value| async move { profile::delete_call(&ctx, input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_party.party.balances_by_unit",
                "Party balances per unit",
                obj_schema(),
            )
            .describe("Receivable minus payable per party in each unit, as of a date."),
            handler(|ctx: Ctx, input: Value| async move {
                party::balances_by_unit_cmd(&ctx, input).await
            }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_party.party.foreign_balances",
                "Foreign-currency balances of parties",
                obj_schema(),
            )
            .describe("Receivable minus payable per party in each non-base currency."),
            handler(|ctx: Ctx, _input: Value| async move { party::foreign_balances(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_party.party.statement",
                "Party statement",
                obj_schema(),
            )
            .describe("Receivable and payable movements of one party with a running balance."),
            handler(|ctx: Ctx, input: Value| async move { party::statement(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.party.create",
                "Create a party",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Create a customer or supplier; the code is given automatically."),
            handler(|ctx: Ctx, input: Value| async move { party::create(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.party.update",
                "Change or hide a party",
                Tier::Draft,
                obj_schema(),
            )
            .describe(
                "Replace a party's details; `active: false` hides it (needs a zero balance).",
            ),
            handler(|ctx: Ctx, input: Value| async move { party::update(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.party.delete",
                "Delete a party",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Delete a party that no document names; owners and admins only."),
            handler(|ctx: Ctx, input: Value| async move { party::delete(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_party.party.photo", "Party photo", obj_schema())
                .describe("The picture of one party as a data URL."),
            handler(|ctx: Ctx, input: Value| async move { party::photo(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.party.set_photo",
                "Set a party photo",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Stores or removes the picture of a customer or supplier."),
            handler(|ctx: Ctx, input: Value| async move { party::set_photo(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.party.set_card",
                "Set a party card",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Ties an RFID card to a customer or supplier."),
            handler(|ctx: Ctx, input: Value| async move { party::set_card(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.party.rename_group",
                "Rename or merge a group",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Renames a group on all its contacts; an existing name merges them."),
            handler(|ctx: Ctx, input: Value| async move { party::rename_group(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_party.sms.list", "List messages", obj_schema())
                .describe("Queued and sent text messages."),
            handler(|ctx: Ctx, input: Value| async move { sms::list(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.sms.queue",
                "Queue a message",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Puts a text message to a contact in the queue."),
            handler(|ctx: Ctx, input: Value| async move { sms::queue(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.sms.set_status",
                "Mark a message",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Marks a waiting message sent or cancelled."),
            handler(|ctx: Ctx, input: Value| async move { sms::set_status(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_party.sms.template", "Message template", obj_schema())
                .describe("The saved balance message."),
            handler(|ctx: Ctx, input: Value| async move { sms::template(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.sms.set_template",
                "Save the template",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Saves the balance message."),
            handler(|ctx: Ctx, input: Value| async move { sms::set_template(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_party.import.preview",
                "Preview a party import",
                obj_schema(),
            )
            .describe("Check pasted rows (name, phone, city) and list their issues."),
            handler(|ctx: Ctx, input: Value| async move { import::preview(&ctx, input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_party.import.commit",
                "Import parties",
                Tier::Draft,
                obj_schema(),
            )
            .describe("Create a customer for every pasted row without issues."),
            handler(|ctx: Ctx, input: Value| async move { import::commit(&ctx, input).await }),
        );
        Ok(())
    }
}
