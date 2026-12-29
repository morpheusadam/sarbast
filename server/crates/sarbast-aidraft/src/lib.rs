//! `sb_assist` draft container: AI (and MCP) drafts wait here until the user confirms them.
//!
//! A draft holds the input of the existing Post-tier save (`sb_money.payment.save`,
//! `sb_money.expense.save`, `sb_trade.invoice.save`, `sb_gold.voucher.save`); creating one writes
//! no ledger row. Confirm runs that save under the caller's own role in one transaction with the
//! draft's status change. Over the AI and MCP doors confirm is gated by the `ai.*` settings
//! (`ai.allow_confirm` is OFF by default). Spec: `Plan/Specs/AI-Assistant-and-MCP.md` 3.2, 3.3, 8.

pub mod audit;
pub mod draft;
pub mod hosted;
pub mod purchase_read;
pub mod resolver;
pub mod secrets;
pub mod settings;

pub use resolver::{SettingsResolver, assistant_runtime};

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::{Door, Result};

/// The plugin id; every capability of this crate starts with `sb_assist.`.
pub const ID: &str = "sb_assist";
/// Policy rules for this crate's capabilities (`policies.yaml`), merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// The kernel plugin of this crate. Registered by `sarbast-server`.
pub struct Plugin;

fn uuid_prop() -> Value {
    json!({ "type": "string", "format": "uuid" })
}

fn create_schema(kinds: &[&str]) -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["kind", "payload"],
        "properties": {
            "kind": { "type": "string", "enum": kinds },
            "payload": { "type": "object", "description": "The input of the saving capability of this kind" },
            "summary": { "type": "string", "maxLength": 200 },
            "source_text": { "type": "string", "maxLength": 600, "description": "What the user said or typed" },
            "model": { "type": "string", "maxLength": 80 },
            "provider": { "type": "string", "maxLength": 80 },
            "locale": { "type": "string", "maxLength": 12 }
        }
    })
}

fn expose() -> [Door; 3] {
    [Door::Http, Door::Mcp, Door::Ai]
}

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast AI drafts".into(),
            // the YAML app `aidraft` provides the models; the inbox lives in `setup`
            depends_on: vec!["aidraft".into(), "setup".into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        const ALL: &[&str] = &["receipt", "payment", "expense", "invoice", "gold_voucher"];
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.draft.create",
                "Create an AI draft",
                Tier::Draft,
                create_schema(ALL),
            )
            .describe(
                "Keeps a draft (receipt, payment, expense, invoice or gold voucher) in the review \
                 queue. Nothing is posted. Send an Idempotency-Key to make a retry safe.",
            )
            .expose(&expose()),
            handler(|ctx: Ctx, i: Value| async move { draft::create(&ctx, &i, ALL).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.draft.create_receipt_payment",
                "Create a receipt or payment draft",
                Tier::Draft,
                create_schema(&["receipt", "payment"]),
            )
            .describe("Same as draft.create, for a receipt or a payment.")
            .expose(&expose()),
            handler(|ctx: Ctx, i: Value| async move {
                draft::create(&ctx, &i, &["receipt", "payment"]).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.draft.create_expense",
                "Create an expense draft",
                Tier::Draft,
                create_schema(&["expense"]),
            )
            .describe("Same as draft.create, for an expense or income.")
            .expose(&expose()),
            handler(
                |ctx: Ctx, i: Value| async move { draft::create(&ctx, &i, &["expense"]).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.draft.create_invoice",
                "Create an invoice draft",
                Tier::Draft,
                create_schema(&["invoice"]),
            )
            .describe("Same as draft.create, for an invoice.")
            .expose(&expose()),
            handler(
                |ctx: Ctx, i: Value| async move { draft::create(&ctx, &i, &["invoice"]).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.draft.create_gold_voucher",
                "Create a gold voucher draft",
                Tier::Draft,
                create_schema(&["gold_voucher"]),
            )
            .describe("Same as draft.create, for a gold voucher.")
            .expose(&expose()),
            handler(|ctx: Ctx, i: Value| async move {
                draft::create(&ctx, &i, &["gold_voucher"]).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.draft.update",
                "Change an open draft",
                Tier::Draft,
                json!({
                    "type": "object", "additionalProperties": false,
                    "required": ["draft_id", "expected_version"],
                    "properties": {
                        "draft_id": uuid_prop(),
                        "expected_version": { "type": "integer", "minimum": 1 },
                        "payload": { "type": "object", "description": "Fields to change (merged over the payload)" },
                        "summary": { "type": "string", "maxLength": 200 }
                    }
                }),
            )
            .describe("Changes an open draft of the caller at the version they read.")
            .expose(&expose()),
            handler(|ctx: Ctx, i: Value| async move { draft::update(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_assist.draft.preview",
                "Preview what confirming would post",
                json!({
                    "type": "object", "additionalProperties": false, "required": ["draft_id"],
                    "properties": { "draft_id": uuid_prop() }
                }),
            )
            .describe("Readable lines, the journal lines confirm would post and blocking problems. Writes nothing.")
            .expose(&expose()),
            handler(|ctx: Ctx, i: Value| async move { draft::preview(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.draft.discard",
                "Discard a draft",
                Tier::Draft,
                json!({
                    "type": "object", "additionalProperties": false, "required": ["draft_id"],
                    "properties": {
                        "draft_id": uuid_prop(),
                        "expected_version": { "type": "integer", "minimum": 1 },
                        "reason": { "type": "string", "maxLength": 200 }
                    }
                }),
            )
            .describe("Marks the draft discarded (it is never deleted).")
            .expose(&expose()),
            handler(|ctx: Ctx, i: Value| async move { draft::discard(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_assist.draft.list",
                "List the caller's drafts",
                json!({
                    "type": "object", "additionalProperties": false,
                    "properties": {
                        "state": { "type": "string", "enum": ["open", "confirmed", "discarded", "any"] },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 50 }
                    }
                }),
            )
            .describe("The caller's own drafts, newest first.")
            .expose(&expose()),
            handler(|ctx: Ctx, i: Value| async move { draft::list(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.draft.confirm",
                "Confirm a draft",
                Tier::Draft,
                json!({
                    "type": "object", "additionalProperties": false,
                    "required": ["draft_id"],
                    "properties": {
                        "draft_id": uuid_prop(),
                        "expected_version": { "type": "integer", "minimum": 1 },
                        "user_said_yes": { "type": "boolean", "description": "True only if the user approved this exact preview" }
                    }
                }),
            )
            .describe(
                "Posts the draft through the normal save, under the caller's own role. Over the AI \
                 and MCP doors it needs ai.allow_confirm, user_said_yes, an allowed kind and an \
                 amount within ai.max_confirm_minor; otherwise it answers needs_human.",
            )
            .expose(&expose()),
            handler(|ctx: Ctx, i: Value| async move { draft::confirm(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_assist.settings.get",
                "The ai.* settings",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe(
                "ai.allow_confirm, ai.max_confirm_minor and ai.allowed_kinds with their defaults.",
            )
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, _i: Value| async move { settings::get(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.settings.save",
                "Change the ai.* settings",
                Tier::Admin,
                json!({
                    "type": "object", "additionalProperties": false, "required": ["settings"],
                    "properties": { "settings": { "type": "object" } }
                }),
            )
            .describe("Sets ai.allow_confirm (boolean), ai.max_confirm_minor (minor-unit integer) and ai.allowed_kinds (list). Admin tier, never on the AI or MCP door.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { settings::save(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_assist.providers.get",
                "The AI providers and their state",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("Every hosted provider with its switch, consent, model, key presence and cooldown. Never returns a key.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, _i: Value| async move { hosted::providers_view(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.keys.set",
                "Store an AI provider key",
                Tier::Admin,
                json!({
                    "type": "object", "additionalProperties": false, "required": ["provider", "key"],
                    "properties": {
                        "provider": { "type": "string", "maxLength": 40 },
                        "key": { "type": "string", "maxLength": 512 }
                    }
                }),
            )
            .describe("Stores the key in the OS keychain. Never logged, audited or returned. Admin tier, never on the AI or MCP door.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { hosted::set_key(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.keys.delete",
                "Remove an AI provider key",
                Tier::Admin,
                json!({
                    "type": "object", "additionalProperties": false, "required": ["provider"],
                    "properties": { "provider": { "type": "string", "maxLength": 40 } }
                }),
            )
            .describe(
                "Removes the key from the OS keychain. A key set through the environment stays.",
            )
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { hosted::delete_key(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_assist.secrets.status",
                "Which integration secrets are set",
                json!({ "type": "object", "additionalProperties": false, "properties": {} }),
            )
            .describe("Per slot: true when a secret is stored. Never returns a value.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, _i: Value| async move { secrets::status(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.secrets.set",
                "Store or clear an integration secret",
                Tier::Admin,
                json!({
                    "type": "object", "additionalProperties": false, "required": ["slot", "value"],
                    "properties": {
                        "slot": { "type": "string", "maxLength": 60 },
                        "value": { "type": "string", "maxLength": 512 }
                    }
                }),
            )
            .describe("Stores the secret in the OS keychain (an empty value clears it). Never logged, audited or returned. Admin tier, never on the AI or MCP door.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { secrets::set(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.providers.test",
                "Test one AI provider",
                Tier::Admin,
                json!({
                    "type": "object", "additionalProperties": false, "required": ["provider"],
                    "properties": { "provider": { "type": "string", "maxLength": 40 } }
                }),
            )
            .describe("Makes ONE real call with a fixed prompt that holds no accounting data. Only the Test connection click runs it.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { hosted::test(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_assist.purchase.read",
                "Read a purchase invoice photo",
                Tier::Draft,
                json!({
                    "type": "object", "additionalProperties": false, "required": ["image"],
                    "properties": {
                        "image": { "type": "string", "maxLength": purchase_read::MAX_IMAGE }
                    }
                }),
            )
            .describe("Sends one photo to the company's own AI model and returns the supplier and goods lines it read. Nothing is saved.")
            .expose(&[Door::Http]),
            handler(|ctx: Ctx, i: Value| async move { purchase_read::read(&ctx, &i).await }),
        );
        // the one `sb_assist` plugin also owns the chat capability (crate sarbast-agent)
        sarbast_agent::plugin::register_chat(r)?;
        sarbast_nlu::register_tools(r)?;
        Ok(())
    }
}
