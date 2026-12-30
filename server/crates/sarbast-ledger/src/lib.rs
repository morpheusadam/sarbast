//! `sb_ledger`: the ledger area of Sarbast.
//!
//! Capabilities: the chart with balances, one account's ledger, the document list, manual
//! journal entries and their reversal (through `sarbast_posting`), the ledger reports (SB-13) and
//! day/period close. DB tests live in `tests/*.rs`. Decisions: `docs/decisions/ledger.md`.

pub mod accounts;
pub mod chart;
pub mod close;
pub mod documents;
pub mod drafts;
pub mod journal;
pub mod opening;
pub mod page;
pub mod reports;
pub mod shop;
pub mod util;
pub mod years;

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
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
        sarbast_posting::strict::capability(
            r,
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

        let empty = || json!({ "type": "object", "additionalProperties": false, "properties": {} });
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_ledger.account.list", "Chart of accounts", empty())
                .describe("Every account with its base-unit balance to date; groups roll up their subtree."),
            handler(|ctx: Ctx, _input: Value| async move { accounts::list(&ctx).await }),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.account.save",
                "Add or edit an account",
                Tier::Admin,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["code", "name", "type"],
                    "properties": {
                        "id": { "type": ["string", "null"] },
                        "code": { "type": "string" },
                        "name": { "type": "string" },
                        "type": { "type": "string" },
                        "parent_id": { "type": ["string", "null"] },
                        "is_group": { "type": "boolean" },
                        "active": { "type": "boolean" }
                    }
                }),
            )
            .describe("Adds or edits one account of the chart and answers {id}.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { chart::save_account(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_ledger.unit.list", "Currencies", empty())
                .describe("The currencies, hidden ones included, with the base one marked."),
            handler(|ctx: Ctx, _input: Value| async move { chart::units(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.unit.save",
                "Add or edit a currency",
                Tier::Admin,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["name"],
                    "properties": {
                        "id": { "type": ["string", "null"] },
                        "code": { "type": "string" },
                        "name": { "type": "string" },
                        "scale": { "type": "integer" },
                        "active": { "type": "boolean" }
                    }
                }),
            )
            .describe("Adds a currency, or renames / hides one, and answers {id}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { chart::save_unit(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_ledger.ledger.page",
                "Ledger of an account, one page",
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["account_id"],
                    "properties": {
                        "account_id": { "type": "string", "format": "uuid" },
                        "from": { "type": "string" },
                        "to": { "type": "string" },
                        "search": { "type": "string" },
                        "offset": { "type": "integer", "minimum": 0 },
                        "limit": { "type": "integer", "minimum": 1 },
                        "latest": { "type": "boolean" }
                    }
                }),
            )
            .describe("Opening, running and closing balance of an account over a period."),
            handler(|ctx: Ctx, input: Value| async move { page::page(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_ledger.ledger.get",
                "Account ledger",
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["account_id"],
                    "properties": { "account_id": { "type": "string", "format": "uuid" } }
                }),
            )
            .describe(
                "Lines of one account (and its descendants) in date order with a running balance.",
            ),
            handler(|ctx: Ctx, input: Value| async move { accounts::ledger(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_ledger.document.list", "Documents", json!({ "type": "object", "additionalProperties": false, "properties": { "number": { "type": "string" }, "opening": { "type": "boolean" } } })).describe(
                "Invoices, receipts, payments and stand-alone journal entries, newest first.",
            ),
            handler(|ctx: Ctx, input: Value| async move {
                let number = input.get("number").and_then(Value::as_str).unwrap_or("");
                let opening = input.get("opening").and_then(Value::as_bool) == Some(true);
                documents::list(&ctx, number, opening).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_ledger.journal.get",
                "One journal entry with its lines",
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["entry_id"],
                    "properties": { "entry_id": { "type": "string", "format": "uuid" } }
                }),
            )
            .describe("The entry header and its lines, for the document detail view."),
            handler(|ctx: Ctx, input: Value| async move { journal::get_entry(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.journal.post",
                "Post a journal entry",
                Tier::Post,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["date", "lines"],
                    "properties": {
                        "date": { "type": "string", "format": "date" },
                        "memo": { "type": "string" },
                        "lines": {
                            "type": "array",
                            "minItems": 2,
                            "items": {
                                "type": "object",
                                "required": ["account_id"],
                                "properties": {
                                    "account_id": { "type": "string", "format": "uuid" },
                                    "party_id": { "type": "string", "format": "uuid" },
                                    "debit_minor": { "type": ["string", "integer"] },
                                    "credit_minor": { "type": ["string", "integer"] },
                                    "unit": { "type": "string" },
                                    "rate": { "type": "string" },
                                    "base_minor": { "type": ["string", "integer"] },
                                    "memo": { "type": "string", "maxLength": 300 }
                                }
                            }
                        }
                    }
                }),
            )
            .describe("Posts a balanced manual entry (a line may be in another currency, with its rate) and answers {id, number}.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { journal::post_journal(&ctx, &input).await },
            ),
        );
        let draft_id = || {
            json!({ "type": "object", "additionalProperties": false, "required": ["id"],
                    "properties": { "id": { "type": "string", "format": "uuid" } } })
        };
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.journal.draft_save",
                "Save a journal draft",
                Tier::Draft,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["date", "lines"],
                    "properties": {
                        "id": { "type": "string", "format": "uuid" },
                        "version": { "type": "integer" },
                        "date": { "type": "string", "format": "date" },
                        "memo": { "type": "string", "maxLength": 500 },
                        "lines": { "type": "array", "items": { "type": "object" } }
                    }
                }),
            )
            .describe("Saves a half-written journal entry; nothing reaches the books.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { drafts::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_ledger.journal.draft_list", "Journal drafts", empty())
                .describe("Every saved journal draft."),
            handler(|ctx: Ctx, _input: Value| async move { drafts::list(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.journal.draft_delete",
                "Delete a journal draft",
                Tier::Draft,
                draft_id(),
            )
            .describe("Removes a saved draft."),
            handler(|ctx: Ctx, input: Value| async move { drafts::delete(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.journal.draft_post",
                "Post a journal draft",
                Tier::Post,
                draft_id(),
            )
            .describe("Posts a saved draft as a journal entry and removes the draft.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { drafts::post(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.journal.approve",
                "Approve held journal entries",
                Tier::Admin,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                        "entry_ids": { "type": "array", "items": { "type": "string", "format": "uuid" } },
                        "all": { "type": "boolean" }
                    }
                }),
            )
            .describe("With the company's approval-required switch on, entries made by other users stay drafts; this posts them (the listed ones, or all).")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                journal::approve_entries(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.journal.reject",
                "Reject a held journal entry",
                Tier::Admin,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["entry_id"],
                    "properties": {
                        "entry_id": { "type": "string", "format": "uuid" },
                        "reason": { "type": "string", "maxLength": 500 }
                    }
                }),
            )
            .describe("Refuses a manual entry held for approval. It never enters the books. The entry of a document is refused by voiding that document.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                journal::reject_entry(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.journal.reverse",
                "Reverse a journal entry",
                Tier::Post,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["entry_id", "date"],
                    "properties": {
                        "entry_id": { "type": "string", "format": "uuid" },
                        "date": { "type": "string", "format": "date" },
                        "memo": { "type": "string" }
                    }
                }),
            )
            .describe("Posts the mirror entry of a posted entry and marks the original reversed.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                journal::reverse_journal(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.opening.post",
                "Post an opening document",
                Tier::Post,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["date", "lines"],
                    "properties": {
                        "date": { "type": "string", "format": "date" },
                        "memo": { "type": "string" },
                        "kind": { "type": "string", "enum": ["opening", "capital_in", "capital_out"] },
                        "currency": { "type": "string" },
                        "rate": { "type": "string" },
                        "lines": { "type": "array", "minItems": 1 }
                    }
                }),
            )
            .describe(
                "Cash, bank and party balances the business starts with, or a capital increase or \
                 withdrawal, against opening capital.",
            )
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { opening::post(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_ledger.profit.simple",
                "Short profit and loss",
                json!({ "type": "object", "additionalProperties": false, "required": ["from", "to"],
                        "properties": { "from": { "type": "string" }, "to": { "type": "string" } } }),
            )
            .describe("Sales, cost, purchases, expenses, exchange result and net profit of a period, in the base and the second currency."),
            handler(|ctx: Ctx, input: Value| async move { shop::profit_simple(&ctx, &input).await }),
        );
        for key in reports::KEYS {
            let id = format!("sb_ledger.report.{key}");
            sarbast_posting::strict::capability(
                r,
                CapabilityDescriptor::query(&id, &format!("Report {key}"), reports::schema())
                    .describe("Ledger report (SB-13) over {from, to} as a ReportResult."),
                handler(move |ctx: Ctx, input: Value| async move {
                    reports::run(&ctx, key, &input).await
                }),
            );
        }
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_ledger.close.get", "Close state", empty())
                .describe("Business date, pre-close checks and the status of recent months."),
            handler(|ctx: Ctx, _input: Value| async move { close::get(&ctx).await }),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.close.day",
                "Close the day",
                Tier::Post,
                json!({ "type": "object", "additionalProperties": false,
                        "properties": { "date": { "type": "string" } } }),
            )
            .describe("Closes the business date and answers the next one.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { close::day(&ctx, &input).await }),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.close.unlock",
                "Reopen the last closed day",
                Tier::Admin,
                empty(),
            )
            .describe("Owner only: reopens the latest closed day so it can be posted into again."),
            handler(|ctx: Ctx, _input: Value| async move { close::unlock(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.close.year",
                "Close the year",
                Tier::Admin,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["date"],
                    "properties": { "date": { "type": "string", "format": "date" } }
                }),
            )
            .describe(
                "Posts the closing entry: income and expense balances up to `date` move to \
                 retained earnings.",
            )
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { close::year(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_ledger.year.list", "Fiscal years", empty())
                .describe("The fiscal years of the company, which are closed and their drafts."),
            handler(|ctx: Ctx, _input: Value| async move { years::list(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.year.close",
                "Close a fiscal year",
                Tier::Admin,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["date"],
                    "properties": { "date": { "type": "string", "format": "date" } }
                }),
            )
            .describe(
                "Closes the ended fiscal year ending on `date`: closing entry and day lock. \
                 Balances carry into the next year.",
            )
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { years::close_year(&ctx, &input).await }),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_ledger.close.period",
                "Close or lock a month",
                Tier::Admin,
                json!({
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["month", "status"],
                    "properties": {
                        "month": { "type": "string", "format": "date" },
                        "status": { "type": "string", "enum": ["closed", "locked"] }
                    }
                }),
            )
            .describe(
                "Closes (or locks) the month starting at `month`; posting into it is refused.",
            )
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { close::period(&ctx, &input).await }),
        );
        Ok(())
    }
}
