//! `sb_party`: the party area of Sarbast.
//!
//! Customers and suppliers with balances from the books (SB-13), their statement, the create,
//! update and delete commands and spreadsheet import. Capabilities answer in the UI contract shapes
//! (`ui/packages/client-core/src/draft/core.ts`), so the TypeScript adapters pass them through.
//! [`util`] holds small helpers the stock and trade areas reuse.

use std::future::Future;
use std::pin::Pin;

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::Result;

pub mod club;
mod import;
pub mod party;
pub mod people;
mod profile;
pub mod search;
mod sms;
mod sms_catalog;
mod sms_config;
pub mod sms_events;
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

/// A closed top-level input schema: only these keys are accepted, their values are free-form.
fn strict(keys: &[&str]) -> Value {
    let props: serde_json::Map<String, Value> =
        keys.iter().map(|k| ((*k).to_string(), json!({}))).collect();
    json!({ "type": "object", "additionalProperties": false, "properties": props })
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
        sarbast_posting::strict::capability(
            r,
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
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.party.list",
                "List parties",
                strict(&["kind", "all", "staff", "role", "born", "sort"]),
            )
            .describe(
                "Parties of a kind (customer, supplier, both, employee or all) with their balance.",
            ),
            handler(|ctx: Ctx, input: Value| async move { party::list(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.party.search",
                "Search parties by name, code or phone",
                strict(&["q", "limit", "kind", "staff", "role", "all", "ids"]),
            )
            .describe(
                "Autocomplete over the folded name, code and phones; most recently used first.",
            ),
            handler(|ctx: Ctx, input: Value| async move { search::search(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.party.count",
                "Count the parties a picker can offer",
                strict(&["kind", "staff", "role", "all"]),
            )
            .describe(
                "Number of visible parties of a kind; the UI tiers its minimum query length.",
            ),
            handler(|ctx: Ctx, input: Value| async move { search::count(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.party.use_rebuild",
                "Rebuild the last-used projection",
                Tier::Draft,
                strict(&[]),
            )
            .describe("Recompute when each party was last used from the journal."),
            handler(|ctx: Ctx, input: Value| async move { search::use_rebuild(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.party.value_dates",
                "Balances by settlement date",
                strict(&["as_of", "id"]),
            )
            .describe("What each party owes or is owed, split by settlement date."),
            handler(|ctx: Ctx, input: Value| async move { party::value_dates(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_party.club.points", "Club points", strict(&["id"]))
                .describe("The club point balance and moves of one party, newest first."),
            handler(|ctx: Ctx, input: Value| async move { club::points(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.club.add_points",
                "Add club points",
                Tier::Draft,
                strict(&["id", "points", "date", "note"]),
            )
            .describe("Earn (positive) or spend (negative) club points of a party."),
            handler(|ctx: Ctx, input: Value| async move { club::add_points(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_party.club.rules", "Club rules", strict(&[]))
                .describe("The club rule in force: points per amount spent and the levels."),
            handler(|ctx: Ctx, input: Value| async move { club::rules(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.club.rules_save",
                "Save club rules",
                Tier::Draft,
                strict(&["enabled", "earn_per", "redeem_per", "notify", "levels"]),
            )
            .describe("Append a new club rule (points per amount spent, levels)."),
            handler(|ctx: Ctx, input: Value| async move { club::rules_save(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_party.club.status", "Club status", strict(&["id"]))
                .describe("Balance, points earned in all and the level of one party."),
            handler(|ctx: Ctx, input: Value| async move { club::status(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.club.award",
                "Award club points",
                Tier::Draft,
                strict(&["id", "amount_minor", "date", "note"]),
            )
            .describe("Earn the points a purchase is worth under the club rule."),
            handler(|ctx: Ctx, input: Value| async move { club::award(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_party.club.members", "Club members", strict(&[]))
                .describe("Every party with club points, with balance and level."),
            handler(|ctx: Ctx, input: Value| async move { club::members(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_party.party.calls", "Contact log", strict(&["id"]))
                .describe("The calls and visits logged for one party, newest first."),
            handler(|ctx: Ctx, input: Value| async move { profile::calls(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.party.add_call",
                "Log a call",
                Tier::Draft,
                strict(&["id", "date", "request", "result", "promised_on"]),
            )
            .describe("Write down a request of a party and its result."),
            handler(|ctx: Ctx, input: Value| async move { profile::add_call(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.party.delete_call",
                "Remove a log row",
                Tier::Draft,
                strict(&["id"]),
            )
            .describe("Remove one row of the contact log."),
            handler(
                |ctx: Ctx, input: Value| async move { profile::delete_call(&ctx, input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.party.balances_by_unit",
                "Party balances per unit",
                strict(&["party_ids", "as_of"]),
            )
            .describe("Receivable minus payable per party in each unit, as of a date."),
            handler(|ctx: Ctx, input: Value| async move {
                party::balances_by_unit_cmd(&ctx, input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.party.foreign_balances",
                "Foreign-currency balances of parties",
                strict(&[]),
            )
            .describe("Receivable minus payable per party in each non-base currency."),
            handler(|ctx: Ctx, _input: Value| async move { party::foreign_balances(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.party.statement",
                "Party statement",
                strict(&["id", "unit"]),
            )
            .describe("Receivable and payable movements of one party with a running balance."),
            handler(|ctx: Ctx, input: Value| async move { party::statement(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.party.create",
                "Create a party",
                Tier::Draft,
                strict(&[
                    "name",
                    "kind",
                    "phone",
                    "phone2",
                    "phone3",
                    "phone4",
                    "group",
                    "roles",
                    "city",
                    "credit_limit_minor",
                    "tax_id",
                    "address",
                    "notes",
                    "profile",
                ]),
            )
            .describe("Create a customer or supplier; the code is given automatically."),
            handler(|ctx: Ctx, input: Value| async move { party::create(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.party.update",
                "Change or hide a party",
                Tier::Draft,
                strict(&[
                    "name",
                    "kind",
                    "phone",
                    "phone2",
                    "phone3",
                    "phone4",
                    "group",
                    "roles",
                    "city",
                    "credit_limit_minor",
                    "tax_id",
                    "address",
                    "notes",
                    "profile",
                    "id",
                    "active",
                ]),
            )
            .describe(
                "Replace a party's details; `active: false` hides it (needs a zero balance).",
            ),
            handler(|ctx: Ctx, input: Value| async move { party::update(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.party.delete",
                "Delete a party",
                Tier::Draft,
                strict(&["id"]),
            )
            .describe("Delete a party that no document names; owners and admins only."),
            handler(|ctx: Ctx, input: Value| async move { party::delete(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_party.party.photo", "Party photo", strict(&["id"]))
                .describe("The picture of one party as a data URL."),
            handler(|ctx: Ctx, input: Value| async move { party::photo(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.party.set_photo",
                "Set a party photo",
                Tier::Draft,
                strict(&["id", "photo"]),
            )
            .describe("Stores or removes the picture of a customer or supplier."),
            handler(|ctx: Ctx, input: Value| async move { party::set_photo(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.party.set_card",
                "Set a party card",
                Tier::Draft,
                strict(&["id", "card_id"]),
            )
            .describe("Ties an RFID card to a customer or supplier."),
            handler(|ctx: Ctx, input: Value| async move { party::set_card(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.party.rename_group",
                "Rename or merge a group",
                Tier::Draft,
                strict(&["from", "to"]),
            )
            .describe("Renames a group on all its contacts; an existing name merges them."),
            handler(|ctx: Ctx, input: Value| async move { party::rename_group(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_party.sms.config", "SMS panel settings", strict(&[]))
                .describe("The SMS panel settings without the key."),
            handler(|ctx: Ctx, input: Value| async move { sms_config::get(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.sms.config_save",
                "Save the SMS panel",
                Tier::Draft,
                strict(&[
                    "enabled",
                    "provider",
                    "key",
                    "clear_key",
                    "username",
                    "sender",
                    "phonebook",
                    "from_hour",
                    "to_hour",
                    "days_before",
                ]),
            )
            .describe("Saves the panel, key, sender line and hours."),
            handler(|ctx: Ctx, input: Value| async move { sms_config::save(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.sms.catalog",
                "Lists of the SMS panel",
                strict(&[]),
            )
            .describe("Sender lines, patterns and phonebooks, as far as the panel offers them."),
            handler(|ctx: Ctx, input: Value| async move { sms_catalog::get(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_party.sms.events", "Automatic messages", strict(&[]))
                .describe("Every event with its text and switch."),
            handler(|ctx: Ctx, input: Value| async move { sms_events::events(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.sms.event_save",
                "Save an automatic message",
                Tier::Draft,
                strict(&["key", "on", "body", "pattern", "slots"]),
            )
            .describe("Switches an event on or off and saves its text."),
            handler(
                |ctx: Ctx, input: Value| async move { sms_events::event_save(&ctx, input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.sms.preview",
                "Preview a message",
                strict(&["key", "body"]),
            )
            .describe("The text with a real example."),
            handler(|ctx: Ctx, input: Value| async move { sms_events::preview(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.sms.log",
                "Message log",
                strict(&["status", "offset", "limit"]),
            )
            .describe("Messages with their state, a page at a time."),
            handler(|ctx: Ctx, input: Value| async move { sms_events::log(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.sms.sweep",
                "Send due messages",
                Tier::Draft,
                strict(&[]),
            )
            .describe("Writes the messages that are due and sends the waiting ones."),
            handler(|ctx: Ctx, input: Value| async move { sms_events::sweep(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.sms.send",
                "Send a message now",
                Tier::Draft,
                strict(&["id"]),
            )
            .describe("Hands a waiting or failed message to the SMS panel."),
            handler(|ctx: Ctx, input: Value| async move { sms_events::send(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.sms.test",
                "Send a test message",
                Tier::Draft,
                strict(&["phone", "key"]),
            )
            .describe("One message to a typed number."),
            handler(|ctx: Ctx, input: Value| async move { sms_events::test(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.sms.opt_state",
                "Messages to a contact stopped",
                strict(&["party_id"]),
            )
            .describe("Whether this contact gets no messages."),
            handler(
                |ctx: Ctx, input: Value| async move { sms_events::opt_state(&ctx, input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.sms.opt_out",
                "Stop messages to a contact",
                Tier::Draft,
                strict(&["party_id", "off"]),
            )
            .describe("Never, or again, send this contact a message."),
            handler(|ctx: Ctx, input: Value| async move { sms_events::opt_out(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_party.sms.list", "List messages", strict(&[]))
                .describe("Queued and sent text messages."),
            handler(|ctx: Ctx, input: Value| async move { sms::list(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.sms.queue",
                "Queue a message",
                Tier::Draft,
                strict(&["party_id", "body", "phone", "kind"]),
            )
            .describe("Puts a text message to a contact in the queue."),
            handler(|ctx: Ctx, input: Value| async move { sms::queue(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.sms.set_status",
                "Mark a message",
                Tier::Draft,
                strict(&["id", "status"]),
            )
            .describe("Marks a waiting message sent or cancelled."),
            handler(|ctx: Ctx, input: Value| async move { sms::set_status(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.sms.template",
                "Message template",
                strict(&["kind"]),
            )
            .describe("The saved balance message."),
            handler(|ctx: Ctx, input: Value| async move { sms::template(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.sms.set_template",
                "Save the template",
                Tier::Draft,
                strict(&["kind", "body"]),
            )
            .describe("Saves the balance message."),
            handler(|ctx: Ctx, input: Value| async move { sms::set_template(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_party.import.preview",
                "Preview a party import",
                strict(&["text"]),
            )
            .describe("Check pasted rows (name, phone, city) and list their issues."),
            handler(|ctx: Ctx, input: Value| async move { import::preview(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_party.import.commit",
                "Import parties",
                Tier::Draft,
                strict(&["text"]),
            )
            .describe("Create a customer for every pasted row without issues."),
            handler(|ctx: Ctx, input: Value| async move { import::commit(&ctx, input).await }),
        );
        for (id, title, keys, run) in PEOPLE {
            let run = *run;
            sarbast_posting::strict::capability(
                r,
                CapabilityDescriptor::query(id, title, strict(keys)),
                handler(move |ctx: Ctx, input: Value| run(ctx, input)),
            );
        }
        Ok(())
    }
}

type Run = fn(Ctx, Value) -> Pin<Box<dyn Future<Output = Result<Value>> + Send>>;

macro_rules! run {
    ($f:path) => {
        |ctx: Ctx, input: Value| Box::pin(async move { $f(&ctx, input).await })
    };
}

/// The read capabilities of [`people`].
const PEOPLE: &[(&str, &str, &[&str], Run)] = &[
    (
        "sb_party.party.page",
        "One page of the contact list",
        &[
            "q", "tab", "sort", "kind", "staff", "group", "hidden", "limit", "offset",
        ],
        run!(people::list_page),
    ),
    (
        "sb_party.party.next_code",
        "The next code",
        &["kind"],
        run!(people::next_code),
    ),
    (
        "sb_party.party.card",
        "Person card",
        &["id"],
        run!(people::card),
    ),
    (
        "sb_party.party.documents",
        "Papers of one party",
        &["id", "kind", "status", "from", "to", "limit", "offset"],
        run!(people::documents),
    ),
    (
        "sb_party.party.debts",
        "Debtors and creditors",
        &["as_of"],
        run!(people::debts),
    ),
    (
        "sb_party.party.followups",
        "Debts to chase",
        &["as_of", "sort", "limit", "offset", "promised_only"],
        run!(people::followups),
    ),
];
