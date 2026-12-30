//! `sb_setup`: the setup and desk area of Sarbast.
//!
//! Capabilities: the shell hello and update check, the first-run setup, the home desk, the owner
//! dashboard, settings (company, country profile, numbering, users and roles, backup options),
//! the inbox and the keyword assistant. DB tests live in `tests/*.rs`. Decisions:
//! `docs/decisions/setup-desk.md`.

pub mod art;
pub mod assistant;
mod assistant_classic;
pub mod attachment;
pub mod audit;
pub mod backup;
mod backup_log;
pub mod desk;
pub mod exif;
pub mod inbox;
pub mod next_number;
mod oddities;
pub mod settings;
pub mod shop_dash;
pub mod system;
pub mod util;

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::Result;

/// The area key used in output of `health.ping`.
pub const AREA: &str = "setup";
/// The plugin id; every capability of this crate starts with `sb_setup.`.
pub const ID: &str = "sb_setup";
/// Policy rules for this crate's `sb_setup.*` capabilities (`policies.yaml` next to `Cargo.toml`),
/// merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// The kernel plugin of this area. Registered by `sarbast-server`.
pub struct Plugin;

/// A closed top-level input schema: only `props` are accepted (values stay free-form),
/// `required` lists the keys the handler insists on.
fn closed(required: &[&str], props: &[&str]) -> Value {
    let properties: serde_json::Map<String, Value> = props
        .iter()
        .map(|k| ((*k).to_string(), json!({})))
        .collect();
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": required,
        "properties": properties
    })
}

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast setup".into(),
            // the YAML app of the same name provides the models
            depends_on: vec![AREA.into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_setup.health.ping",
                "Area health ping",
                json!({ "type": "object", "additionalProperties": false }),
            )
            .describe(
                "Answers when the setup area is loaded; used by tests and the glue smoke checks.",
            ),
            handler(|ctx: Ctx, _input: Value| async move {
                Ok(json!({ "ok": true, "area": AREA, "tenant_id": ctx.principal.tenant_id }))
            }),
        );

        // Attachments (Fast-Input C): immutable blobs, hide-only links.
        {
            let cap = |name: &'static str,
                       title: &'static str,
                       cmd: bool,
                       req: &[&str],
                       props: &[&str]| {
                let schema = closed(req, props);
                if cmd {
                    CapabilityDescriptor::command(name, title, Tier::Draft, schema)
                } else {
                    CapabilityDescriptor::query(name, title, schema)
                }
            };
            sarbast_posting::strict::capability(
                r,
                cap(
                    "sb_setup.attachment.check",
                    "Which attachment hashes exist",
                    false,
                    &["sha256s"],
                    &["sha256s"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::check(&ctx, &i).await }),
            );
            sarbast_posting::strict::capability(
                r,
                cap(
                    "sb_setup.attachment.add",
                    "Attach a file to a record",
                    true,
                    &["owner_kind", "owner_id", "content_type", "data_base64"],
                    &[
                        "owner_kind",
                        "owner_id",
                        "role",
                        "name",
                        "content_type",
                        "data_base64",
                        "thumb_base64",
                        "width",
                        "height",
                        "caption",
                        "closed_period",
                    ],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::add(&ctx, &i).await }),
            );
            sarbast_posting::strict::capability(
                r,
                cap(
                    "sb_setup.attachment.list",
                    "Attachments of a record",
                    false,
                    &["owner_kind", "owner_id"],
                    &["owner_kind", "owner_id", "include_hidden"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::list(&ctx, &i).await }),
            );
            sarbast_posting::strict::capability(
                r,
                cap(
                    "sb_setup.attachment.get",
                    "One attachment file",
                    false,
                    &["link_id"],
                    &["link_id"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::get(&ctx, &i).await }),
            );
            sarbast_posting::strict::capability(
                r,
                cap(
                    "sb_setup.attachment.hide",
                    "Hide an attachment",
                    true,
                    &["link_id", "reason"],
                    &["link_id", "reason"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::hide(&ctx, &i).await }),
            );
            sarbast_posting::strict::capability(
                r,
                cap(
                    "sb_setup.attachment.supersede",
                    "Replace an attachment",
                    true,
                    &["link_id", "content_type", "data_base64"],
                    &[
                        "link_id",
                        "name",
                        "content_type",
                        "data_base64",
                        "thumb_base64",
                        "reason",
                    ],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::supersede(&ctx, &i).await }),
            );
            sarbast_posting::strict::capability(
                r,
                cap(
                    "sb_setup.attachment.counts",
                    "Attachment counts per record",
                    false,
                    &["owner_kind", "owner_ids"],
                    &["owner_kind", "owner_ids"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::counts(&ctx, &i).await }),
            );
        }

        let empty = || closed(&[], &[]);
        let object = |required: &[&str], props: &[&str]| closed(required, props);

        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_setup.system.hello", "Shell hello", empty())
                .describe("Company name, business date, open drafts and the server version."),
            handler(|ctx: Ctx, _input: Value| async move { system::hello(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_setup.system.update", "Update check", empty())
                .describe("The running version; this server never reports a newer one by itself."),
            handler(|_ctx: Ctx, _input: Value| async move { Ok(system::update()) }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.setup.complete",
                "Finish first-run setup",
                Tier::Admin,
                object(
                    &["company", "profile"],
                    &[
                        "company",
                        "profile",
                        "gold",
                        "edition_profile",
                        "cash_box_name",
                        "system_names",
                        "coa",
                    ],
                ),
            )
            .describe(
                "Saves the company and country profile, the base currency, the gold module switch \
                 and the default number series, then marks setup done.",
            ),
            handler(|ctx: Ctx, input: Value| async move { settings::complete(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_setup.home.desk", "Home desk", empty()).describe(
                "Today's sales, cash on hand, receivables, recent documents and open tasks.",
            ),
            handler(|ctx: Ctx, _input: Value| async move { desk::home(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_setup.dashboard.shop",
                "Shop dashboard",
                object(&[], &["from", "to", "prev_from", "prev_to", "calendar"]),
            )
            .describe(
                "The shop's home: sales, receipts, cash, profit, today's work and charts for one \
                 period, limited to what the caller's roles allow.",
            ),
            handler(|ctx: Ctx, input: Value| async move { shop_dash::shop(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_setup.dashboard.get", "Dashboard", empty()).describe(
                "Revenue, gross profit, cash, receivables, payables, sales trend, categories, top \
                 customers and monthly cash flow.",
            ),
            handler(|ctx: Ctx, _input: Value| async move { desk::dashboard(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_setup.art.get", "Company pictures", empty())
                .describe("The company's logo, signature and stamp as data URLs."),
            handler(|ctx: Ctx, _input: Value| async move { art::get(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.art.save",
                "Save a company picture",
                Tier::Admin,
                object(&["kind", "data"], &["kind", "data"]),
            )
            .describe("Sets the logo, signature or stamp from a data URL; empty removes it."),
            handler(|ctx: Ctx, input: Value| async move { art::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_setup.settings.get", "Settings", empty())
                .describe("Company, country profile, numbering, print layout, users, roles, devices and backup."),
            handler(|ctx: Ctx, _input: Value| async move { settings::get(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_setup.number.next", "Next number of a new record", object(&["kind"], &["kind"]))
                .describe("The number a new item, warehouse, bank, sale, purchase, receipt, payment, expense, move or journal entry would get; nothing is taken."),
            handler(|ctx: Ctx, input: Value| async move { next_number::next(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.settings.save",
                "Save one settings section",
                Tier::Admin,
                object(&["section", "value"], &["section", "value"]),
            )
            .describe("Saves one section: company, profile, numbering, sales, print or backup."),
            handler(|ctx: Ctx, input: Value| async move { settings::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.device.revoke",
                "Sign one of your devices out",
                Tier::Draft,
                object(&["id"], &["id"]),
            )
            .describe(
                "Ends one of the caller's own login sessions (an id from the `devices` list of \
                 `sb_setup.settings.get`). Unknown ids answer not found.",
            ),
            handler(|ctx: Ctx, input: Value| async move {
                ctx.kernel()
                    .execute(
                        ctx.internal(),
                        "sotun.device.revoke",
                        json!({ "id": input["id"] }),
                    )
                    .await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.rates.fetch",
                "Refresh exchange rates online",
                Tier::Admin,
                empty(),
            )
            .describe("Updates the listed exchange rates from the free online feed."),
            handler(|ctx: Ctx, _input: Value| async move { settings::fetch_rates(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.backup.run",
                "Back up now",
                Tier::Admin,
                object(&[], &["password", "label"]),
            )
            .describe("Every record of the workspace as one downloadable NDJSON file."),
            handler(|ctx: Ctx, input: Value| async move { settings::backup(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.backup.auto",
                "Automatic backup",
                Tier::Admin,
                object(&[], &["force"]),
            )
            .describe("Writes today's backup on the server when automatic backup is on."),
            handler(|ctx: Ctx, input: Value| async move { settings::auto(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.backup.get",
                "Download a kept backup",
                Tier::Admin,
                object(&["name"], &["name"]),
            )
            .describe("One of the automatic backups kept on the server."),
            handler(|ctx: Ctx, input: Value| async move { settings::kept(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.backup.history",
                "Backup history",
                Tier::Admin,
                object(&[], &[]),
            )
            .describe("Who made, downloaded or restored a backup."),
            handler(
                |ctx: Ctx, input: Value| async move { backup_log::history(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.backup.mirror",
                "Second backup folder",
                Tier::Admin,
                object(&[], &["folder"]),
            )
            .describe("Reads or sets the second folder of the desktop program."),
            handler(
                |ctx: Ctx, input: Value| async move { backup_log::set_mirror(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.backup.check",
                "Check a backup file",
                Tier::Admin,
                object(&["content"], &["content", "password", "confirm"]),
            )
            .describe(
                "Dry run: verifies the checksum and layout version of a backup file and reports                  what a restore would put in. Changes nothing.",
            ),
            handler(|ctx: Ctx, input: Value| async move { settings::check(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.backup.restore",
                "Restore a backup",
                Tier::Admin,
                object(
                    &["content"],
                    &["content", "password", "confirm", "accept_unverified"],
                ),
            )
            .describe(
                "Replaces every record of the workspace with those of a backup file and returns \
                 the records from before.",
            ),
            handler(|ctx: Ctx, input: Value| async move { settings::restore(&ctx, &input).await }),
        );
        let mut audit_list = CapabilityDescriptor::query(
            "sb_setup.audit.list",
            "Audit log",
            json!({
                "type": "object",
                "properties": {
                    "limit": { "type": "integer", "minimum": 1, "maximum": 200 },
                    "before_id": { "type": ["integer", "string"] },
                    "user_id": { "type": "string" },
                    "from": { "type": "string", "description": "First day, YYYY-MM-DD (UTC)." },
                    "to": { "type": "string", "description": "Last day, YYYY-MM-DD (UTC)." },
                    "kind": { "type": "string", "description": "Document kind: the target before the colon." },
                    "doc_id": { "type": "string", "description": "Document id: the target after the colon." },
                    "action": { "type": "string" }
                },
                "additionalProperties": false
            }),
        )
        .describe(
            "Who did what and when, newest first and paged: user, action, document kind and id, \
             door and the changed fields. Read-only; owners and admins only.",
        );
        audit_list.tier = Tier::Admin;
        sarbast_posting::strict::capability(
            r,
            audit_list,
            handler(|ctx: Ctx, input: Value| async move { audit::list(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_setup.inbox.list", "Inbox", empty())
                .describe("Stored inbox items plus a reminder while drafts are waiting."),
            handler(|ctx: Ctx, _input: Value| async move { inbox::list(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.inbox.resolve",
                "Resolve an inbox item",
                Tier::Draft,
                object(&["id", "decision"], &["id", "decision"]),
            )
            .describe("Marks an open inbox item done or rejected."),
            handler(|ctx: Ctx, input: Value| async move { inbox::resolve(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_setup.inbox.resolve_many",
                "Resolve all approval items of one rule",
                Tier::Draft,
                object(&["code", "decision"], &["code", "decision"]),
            )
            .describe("Marks every open approval item of one rule code done or rejected."),
            handler(
                |ctx: Ctx, input: Value| async move { inbox::resolve_many(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_setup.assistant.ask",
                "Assistant",
                object(&["question"], &["question"]),
            )
            .describe(
                "Answers plain-word questions (sales, profit, debts, stock, cheques and more) \
                 from the books by keywords; no model is involved.",
            ),
            handler(|ctx: Ctx, input: Value| async move { assistant::ask(&ctx, &input).await }),
        );
        Ok(())
    }
}
