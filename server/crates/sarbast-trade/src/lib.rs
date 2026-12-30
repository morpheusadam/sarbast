//! `sb_trade`: the trade area of Sarbast.
//!
//! Invoices of every kind (sale, purchase and their returns) live in [`invoice`]; they move stock
//! through `sarbast-stock` and post through `sarbast_posting::post`. Decisions:
//! `docs/decisions/trade.md`.

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::Result;

pub mod einvoice;
mod extra;
pub mod invoice;
mod invoice_edit;
pub mod invoice_page;
mod invoice_profit;
pub mod moadian;
pub mod moadian_live;
pub mod reports;
pub mod shop_reports;

/// The area key used in output of `health.ping`.
pub const AREA: &str = "trade";
/// The plugin id; every capability of this crate starts with `sb_trade.`.
pub const ID: &str = "sb_trade";
/// Policy rules for this crate's `sb_trade.*` capabilities (`policies.yaml` next to `Cargo.toml`),
/// merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// The kernel plugin of this area. Registered by `sarbast-server`.
pub struct Plugin;

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast trade".into(),
            // the YAML app of the same name provides the models
            depends_on: vec![AREA.into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_trade.health.ping",
                "Area health ping",
                json!({ "type": "object", "additionalProperties": false }),
            )
            .describe(
                "Answers when the trade area is loaded; used by tests and the glue smoke checks.",
            ),
            handler(|ctx: Ctx, _input: Value| async move {
                Ok(json!({ "ok": true, "area": AREA, "tenant_id": ctx.principal.tenant_id }))
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_trade.invoice.list", "List invoices", json!({"type":"object","additionalProperties":false,"properties":{"kind":{"type":"string"}}}))
                .describe("Invoices newest first, optionally of one kind (core.invoice.list)."),
            handler(|ctx: Ctx, input: Value| async move { invoice::list(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_trade.invoice.page", "Search invoices", json!({"type":"object","additionalProperties":false,"properties":{"kind":{"type":"string"},"party_id":{"type":"string"},"status":{"type":"string"},"pay":{"type":"string"},"search":{"type":"string"},"from":{"type":"string"},"to":{"type":"string"},"no_returns":{"type":"boolean"},"limit":{"type":"integer"},"offset":{"type":"integer"}}}))
                .describe("One page of invoices by kind, contact, state, payment, date and words, with the count and sums of all of them (core.invoice.page)."),
            handler(|ctx: Ctx, input: Value| async move { invoice_page::page(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_trade.invoice.get", "Read an invoice", json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"}}}))
                .describe("One invoice with its lines and payments (core.invoice.get)."),
            handler(|ctx: Ctx, input: Value| async move { invoice::get(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command("sb_trade.invoice.save", "Save an invoice", Tier::Post, json!({"type":"object","additionalProperties":false,"properties":{"kind":{"type":"string"},"party_id":{"type":"string"},"date":{"type":"string"},"due_date":{"type":"string"},"return_of":{"type":"string"},"notes":{"type":"string"},"number":{"type":"string"},"doc_unit":{"type":"string"},"rate":{"type":"string"},"rate_source":{"type":"string"},"rate_at":{"type":"string"},"club_redeem_points":{"type":"string"},"lines":{"type":"array"},"post":{"type":"boolean"},"payments":{"type":"array"},"replaces":{"type":"string"},"walk_in":{"type":"boolean"},"refund_account_id":{"type":"string"},"warehouse_id":{"type":"string"},"discount_minor":{"type":["string","integer"]},"owed_in_doc":{"type":"boolean"},"tax_exempt":{"type":"boolean"},"delivery_pending":{"type":"boolean"},"over_limit_ok":{"type":"boolean"},"live_rate":{"type":"boolean"},"accept_stale":{"type":"boolean"},"rate_side":{"type":"string"},"extra_minor":{"type":["string","integer"]},"extra_account_id":{"type":"string"}}}))
                .describe(
                    "Saves a new invoice as a draft, or posts it: stock moves and one journal entry                      (core.invoice.save).",
                ),
            handler(|ctx: Ctx, input: Value| async move { invoice::save(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
        CapabilityDescriptor::command("sb_trade.invoice.convert", "Convert a proforma", Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"over_limit_ok":{"type":"boolean"},"payments":{"type":"array"},"party_id":{"type":"string"},"date":{"type":"string"},"due_date":{"type":"string"},"rate":{"type":"string"},"rate_source":{"type":"string"},"rate_at":{"type":"string"},"accept_stale":{"type":"boolean"}}}))
            .describe("Post a draft invoice, or return a posted unpaid one to a draft (core.invoice.convert)."),
        handler(|ctx: Ctx, input: Value| async move { invoice::convert(&ctx, input).await }),
    );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.invoice.describe",
                "Describe an invoice",
                Tier::Draft,
                json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"notes":{"type":"string"}}}),
            )
            .describe("Changes the notes of an invoice in any state; no accounting effect.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { invoice::describe(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command("sb_trade.invoice.void", "Void an invoice", Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"date":{"type":"string"},"reason":{"type":["string","null"]},"with_payments":{"type":"boolean"},"keep_payments":{"type":"boolean"}}}))
                .describe(
                    "Voids a draft, or reverses a posted unpaid invoice's entry and stock moves                      (core.invoice.void).",
                ),
            handler(|ctx: Ctx, input: Value| async move { invoice::void(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.invoice.deliver",
                "Mark goods delivered",
                Tier::Post,
                json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"date":{"type":"string"}}}),
            )
            .describe("Clear the delivery-pending mark of an invoice (core.invoice.deliver)."),
            handler(|ctx: Ctx, input: Value| async move { invoice::deliver(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.invoice.set_receiver",
                "Name who received the goods",
                Tier::Post,
                json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"name":{"type":"string"}}}),
            )
            .describe("Records who took the goods of an invoice (core.invoice.set_receiver)."),
            handler(
                |ctx: Ctx, input: Value| async move { invoice::set_receiver(&ctx, input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_trade.invoice.line_photo", "Line photo", json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"seq":{"type":"integer"}}}))
                .describe("The picture of one invoice line (core.invoice.line_photo)."),
            handler(|ctx: Ctx, input: Value| async move { invoice::line_photo(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.invoice.set_line_photo",
                "Set a line photo",
                Tier::Draft,
                json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"seq":{"type":"integer"},"photo":{"type":["object","null"]}}}),
            )
            .describe(
                "Sets or removes the picture of one invoice line (core.invoice.set_line_photo).",
            ),
            handler(
                |ctx: Ctx, input: Value| async move { invoice::set_line_photo(&ctx, input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_trade.einvoice.settings",
                "E-invoice settings",
                json!({"type":"object","additionalProperties":false,"properties":{}}),
            )
            .describe("Fiscal memory id and economic code (Iran profile)."),
            handler(|ctx: Ctx, input: Value| async move { einvoice::settings(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.einvoice.set_settings",
                "Save e-invoice settings",
                Tier::Draft,
                json!({"type":"object","additionalProperties":false,"properties":{"memory_id":{"type":"string"},"economic_code":{"type":"string"},"test_mode":{"type":"boolean"},"private_key_ref":{"type":"string"},"certificate_ref":{"type":"string"}}}),
            )
            .describe("Saves the fiscal memory id and economic code."),
            handler(
                |ctx: Ctx, input: Value| async move { einvoice::set_settings(&ctx, input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_trade.einvoice.list",
                "List e-invoices",
                json!({"type":"object","additionalProperties":false,"properties":{}}),
            )
            .describe("Submissions and the sales that still need one."),
            handler(|ctx: Ctx, input: Value| async move { einvoice::list(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.einvoice.queue",
                "Queue an e-invoice",
                Tier::Draft,
                json!({"type":"object","additionalProperties":false,"required":["invoice_id"],"properties":{"invoice_id":{"type":"string"}}}),
            )
            .describe("Gives a sale its unique tax id and queues it."),
            handler(|ctx: Ctx, input: Value| async move { einvoice::queue(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.einvoice.set_status",
                "Mark an e-invoice",
                Tier::Draft,
                json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"status":{"type":"string"},"reference":{"type":"string"},"message":{"type":"string"}}}),
            )
            .describe("Records sent, accepted, rejected or dropped."),
            handler(
                |ctx: Ctx, input: Value| async move { einvoice::set_status(&ctx, input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_trade.einvoice.payload", "E-invoice payload", json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"}}}))
                .describe("Header and body of one submission as JSON."),
            handler(|ctx: Ctx, input: Value| async move { einvoice::payload(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.einvoice.send",
                "Send to Moadian",
                Tier::Draft,
                json!({"type":"object","additionalProperties":false,"properties":{"id":{"type":"string"},"invoice_id":{"type":"string"}}}),
            )
            .describe("Sends one submission to the (fake) Moadian gateway."),
            handler(|ctx: Ctx, input: Value| async move { moadian::send(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.einvoice.inquire",
                "Inquire Moadian",
                Tier::Draft,
                json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"}}}),
            )
            .describe("Asks the gateway about a pending submission."),
            handler(|ctx: Ctx, input: Value| async move { moadian::inquire(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.einvoice.retry",
                "Retry Moadian",
                Tier::Draft,
                json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"}}}),
            )
            .describe("Queues a rejected invoice again as a new submission."),
            handler(|ctx: Ctx, input: Value| async move { moadian::retry(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_trade.einvoice.correct",
                "Correct, cancel or return an accepted e-invoice",
                Tier::Draft,
                json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"ins":{"type":"integer"}}}),
            )
            .describe("Files a correction (ins 2), cancellation (3) or return (4) of an accepted submission with the (fake) gateway."),
            handler(|ctx: Ctx, input: Value| async move { moadian::correct(&ctx, input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_trade.einvoice.events", "E-invoice events", json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"}}}))
                .describe("The append-only event log of one submission."),
            handler(|ctx: Ctx, input: Value| async move { moadian::events(&ctx, input).await }),
        );
        for key in reports::KEYS {
            sarbast_posting::strict::capability(
                r,
                CapabilityDescriptor::query(
                    format!("sb_trade.report.{key}").as_str(),
                    &format!("Report {key}"),
                    reports::schema(),
                )
                .describe("Trade report over {from, to} as a ReportResult."),
                handler(move |ctx: Ctx, input: Value| async move {
                    reports::run(&ctx, key, &input).await
                }),
            );
        }
        for key in shop_reports::KEYS {
            sarbast_posting::strict::capability(
                r,
                CapabilityDescriptor::query(
                    format!("sb_trade.report.{key}").as_str(),
                    &format!("Report {key}"),
                    shop_reports::schema(),
                )
                .describe("Shop report over {from, to} as a ReportResult."),
                handler(move |ctx: Ctx, input: Value| async move {
                    shop_reports::run(&ctx, key, &input).await
                }),
            );
        }
        Ok(())
    }
}
