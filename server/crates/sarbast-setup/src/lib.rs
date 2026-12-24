//! `sb_setup`: the setup and desk area of Sarbast.
//!
//! Capabilities: the shell hello and update check, the first-run setup, the home desk, the owner
//! dashboard, settings (company, country profile, numbering, users and roles, backup options),
//! the inbox and the keyword assistant. DB tests live in `tests/*.rs`. Decisions:
//! `docs/decisions/setup-desk.md`.

pub mod assistant;
pub mod attachment;
pub mod audit;
pub mod backup;
pub mod desk;
pub mod exif;
pub mod inbox;
pub mod settings;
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
        r.capability(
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
            let cap = |name: &'static str, title: &'static str, cmd: bool, req: &[&str]| {
                let schema = json!({ "type": "object", "required": req });
                if cmd {
                    CapabilityDescriptor::command(name, title, Tier::Draft, schema)
                } else {
                    CapabilityDescriptor::query(name, title, schema)
                }
            };
            r.capability(
                cap(
                    "sb_setup.attachment.check",
                    "Which attachment hashes exist",
                    false,
                    &["sha256s"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::check(&ctx, &i).await }),
            );
            r.capability(
                cap(
                    "sb_setup.attachment.add",
                    "Attach a file to a record",
                    true,
                    &["owner_kind", "owner_id", "content_type", "data_base64"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::add(&ctx, &i).await }),
            );
            r.capability(
                cap(
                    "sb_setup.attachment.list",
                    "Attachments of a record",
                    false,
                    &["owner_kind", "owner_id"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::list(&ctx, &i).await }),
            );
            r.capability(
                cap(
                    "sb_setup.attachment.get",
                    "One attachment file",
                    false,
                    &["link_id"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::get(&ctx, &i).await }),
            );
            r.capability(
                cap(
                    "sb_setup.attachment.hide",
                    "Hide an attachment",
                    true,
                    &["link_id", "reason"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::hide(&ctx, &i).await }),
            );
            r.capability(
                cap(
                    "sb_setup.attachment.supersede",
                    "Replace an attachment",
                    true,
                    &["link_id", "content_type", "data_base64"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::supersede(&ctx, &i).await }),
            );
            r.capability(
                cap(
                    "sb_setup.attachment.counts",
                    "Attachment counts per record",
                    false,
                    &["owner_kind", "owner_ids"],
                ),
                handler(|ctx: Ctx, i: Value| async move { attachment::counts(&ctx, &i).await }),
            );
        }

        let empty = || json!({ "type": "object" });
        let object = |required: &[&str]| json!({ "type": "object", "required": required });

        r.capability(
            CapabilityDescriptor::query("sb_setup.system.hello", "Shell hello", empty())
                .describe("Company name, business date, open drafts and the server version."),
            handler(|ctx: Ctx, _input: Value| async move { system::hello(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_setup.system.update", "Update check", empty())
                .describe("The running version; this server never reports a newer one by itself."),
            handler(|_ctx: Ctx, _input: Value| async move { Ok(system::update()) }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.setup.complete",
                "Finish first-run setup",
                Tier::Admin,
                object(&["company", "profile"]),
            )
            .describe(
                "Saves the company and country profile, the base currency, the gold module switch \
                 and the default number series, then marks setup done.",
            ),
            handler(|ctx: Ctx, input: Value| async move { settings::complete(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_setup.home.desk", "Home desk", empty()).describe(
                "Today's sales, cash on hand, receivables, recent documents and open tasks.",
            ),
            handler(|ctx: Ctx, _input: Value| async move { desk::home(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_setup.dashboard.get", "Dashboard", empty()).describe(
                "Revenue, gross profit, cash, receivables, payables, sales trend, categories, top \
                 customers and monthly cash flow.",
            ),
            handler(|ctx: Ctx, _input: Value| async move { desk::dashboard(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_setup.settings.get", "Settings", empty())
                .describe("Company, country profile, numbering, print layout, users, roles, devices and backup."),
            handler(|ctx: Ctx, _input: Value| async move { settings::get(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.settings.save",
                "Save one settings section",
                Tier::Admin,
                object(&["section", "value"]),
            )
            .describe("Saves one section: company, profile, numbering, print or backup."),
            handler(|ctx: Ctx, input: Value| async move { settings::save(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.device.revoke",
                "Sign one of your devices out",
                Tier::Draft,
                object(&["id"]),
            )
            .describe(
                "Ends one of the caller's own login sessions (an id from the `devices` list of \
                 `sb_setup.settings.get`). Unknown ids answer not found.",
            ),
            handler(|ctx: Ctx, input: Value| async move {
                ctx.kernel()
                    .execute(ctx.internal(), "sotun.device.revoke", json!({ "id": input["id"] }))
                    .await
            }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.rates.fetch",
                "Refresh exchange rates online",
                Tier::Admin,
                empty(),
            )
            .describe("Updates the listed exchange rates from the free online feed."),
            handler(|ctx: Ctx, _input: Value| async move { settings::fetch_rates(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.backup.run",
                "Back up now",
                Tier::Admin,
                empty(),
            )
            .describe("Every record of the workspace as one downloadable NDJSON file."),
            handler(|ctx: Ctx, input: Value| async move { settings::backup(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.backup.auto",
                "Automatic backup",
                Tier::Admin,
                object(&[]),
            )
            .describe("Writes today's backup on the server when automatic backup is on."),
            handler(|ctx: Ctx, input: Value| async move { settings::auto(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.backup.get",
                "Download a kept backup",
                Tier::Admin,
                object(&["name"]),
            )
            .describe("One of the automatic backups kept on the server."),
            handler(|ctx: Ctx, input: Value| async move { settings::kept(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.backup.check",
                "Check a backup file",
                Tier::Admin,
                object(&["content"]),
            )
            .describe(
                "Dry run: verifies the checksum and layout version of a backup file and reports                  what a restore would put in. Changes nothing.",
            ),
            handler(|ctx: Ctx, input: Value| async move { settings::check(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.backup.restore",
                "Restore a backup",
                Tier::Admin,
                object(&["content"]),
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
                    "before_id": { "type": "integer" },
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
        r.capability(
            audit_list,
            handler(|ctx: Ctx, input: Value| async move { audit::list(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_setup.inbox.list", "Inbox", empty())
                .describe("Stored inbox items plus a reminder while drafts are waiting."),
            handler(|ctx: Ctx, _input: Value| async move { inbox::list(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.inbox.resolve",
                "Resolve an inbox item",
                Tier::Draft,
                object(&["id", "decision"]),
            )
            .describe("Marks an open inbox item done or rejected."),
            handler(|ctx: Ctx, input: Value| async move { inbox::resolve(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_setup.inbox.resolve_many",
                "Resolve all approval items of one rule",
                Tier::Draft,
                object(&["code", "decision"]),
            )
            .describe("Marks every open approval item of one rule code done or rejected."),
            handler(
                |ctx: Ctx, input: Value| async move { inbox::resolve_many(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_setup.assistant.ask",
                "Assistant",
                object(&["question"]),
            )
            .describe(
                "Answers keyword questions about sales today, the top debtor, cash and low stock \
                 from the books.",
            ),
            handler(|ctx: Ctx, input: Value| async move { assistant::ask(&ctx, &input).await }),
        );
        Ok(())
    }
}
