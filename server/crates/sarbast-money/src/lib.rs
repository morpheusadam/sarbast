//! `sb_money`: the money area of Sarbast.
//!
//! Capabilities: cash and bank accounts with balances, receipts, payments and transfers (posted
//! through `sarbast_posting`), the cheque register, bank reconciliation and the cash count.
//! DB tests live in `tests/*.rs`. Decisions: `docs/decisions/money.md`.

pub mod banks;
pub mod cash_accounts;
pub mod cheques;
pub mod common;
pub mod exchange;
pub mod expense;
pub mod instalments;
pub mod paylink;
pub mod payments;
pub mod pos;
pub mod pos_live;
pub mod rates;
pub mod recon;
pub mod reminders;
pub mod revalue;
pub mod transfer_reading;

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::Result;

/// The area key used in output of `health.ping`.
pub const AREA: &str = "money";
/// The plugin id; every capability of this crate starts with `sb_money.`.
pub const ID: &str = "sb_money";
/// Policy rules for this crate's `sb_money.*` capabilities (`policies.yaml` next to `Cargo.toml`),
/// merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// The kernel plugin of this area. Registered by `sarbast-server`.
pub struct Plugin;

fn obj() -> Value {
    json!({ "type": "object" })
}

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast money".into(),
            // the YAML app of the same name provides the models
            depends_on: vec![AREA.into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        r.capability(
            CapabilityDescriptor::query(
                "sb_money.health.ping",
                "Area health ping",
                json!({ "type": "object", "additionalProperties": false }),
            )
            .describe(
                "Answers when the money area is loaded; used by tests and the glue smoke checks.",
            ),
            handler(|ctx: Ctx, _input: Value| async move {
                Ok(json!({ "ok": true, "area": AREA, "tenant_id": ctx.principal.tenant_id }))
            }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.paylink.providers", "Payment providers", obj())
                .describe("The configured card terminals and credit-pay services."),
            handler(|ctx: Ctx, input: Value| async move { paylink::providers(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.paylink.provider_save",
                "Save a payment provider",
                Tier::Post,
                obj(),
            )
            .describe("Add or change a terminal or credit-pay provider (no keys are stored)."),
            handler(
                |ctx: Ctx, input: Value| async move { paylink::provider_save(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.paylink.start",
                "Start a provider payment",
                Tier::Post,
                obj(),
            )
            .describe("Ask a provider to take an amount; answers the attempt."),
            handler(|ctx: Ctx, input: Value| async move { paylink::start(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command("sb_money.paylink.settle", "Settle a provider payment", Tier::Post, obj())
            .describe("Approve, decline or cancel a pending attempt; an approved one may post a card receipt."),
            handler(|ctx: Ctx, input: Value| async move { paylink::settle(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_money.paylink.list",
                "Provider payment attempts",
                obj(),
            )
            .describe("The attempts through terminals and credit-pay services, newest first."),
            handler(|ctx: Ctx, input: Value| async move { paylink::list(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.pos.terminals", "Card terminals", obj())
                .describe("The configured card terminals (POS)."),
            handler(|ctx: Ctx, input: Value| async move { pos::terminals(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.pos.terminal_save",
                "Save a card terminal",
                Tier::Post,
                obj(),
            )
            .describe("Add or change a card terminal (no keys are stored)."),
            handler(|ctx: Ctx, input: Value| async move { pos::terminal_save(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.pos.charge",
                "Charge a card terminal",
                Tier::Post,
                obj(),
            )
            .describe("Send an amount to a terminal; the attempt stays pending until it answers."),
            handler(|ctx: Ctx, input: Value| async move { pos::charge(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.pos.poll",
                "Poll a card terminal",
                Tier::Post,
                obj(),
            )
            .describe("Ask the terminal for the answer; an approved one posts a card receipt."),
            handler(|ctx: Ctx, input: Value| async move { pos::poll(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.pos.cancel",
                "Cancel a card attempt",
                Tier::Post,
                obj(),
            )
            .describe("Cancel a pending terminal attempt; nothing is posted."),
            handler(|ctx: Ctx, input: Value| async move { pos::cancel(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.pos.attempts", "Card terminal attempts", obj())
                .describe("Terminal attempts, newest first."),
            handler(|ctx: Ctx, input: Value| async move { pos::attempts(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.pos.log", "Card terminal log", obj())
                .describe("The append-only log of terminal attempts."),
            handler(|ctx: Ctx, input: Value| async move { pos::log_list(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_money.pos.settlement",
                "Terminal settlement report",
                obj(),
            )
            .describe("The day's approved terminal payments, to match against the bank."),
            handler(|ctx: Ctx, input: Value| async move { pos::settlement(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.account.list", "Cash and bank accounts", obj())
                .describe("Active cash and bank accounts with their ledger balance."),
            handler(|ctx: Ctx, input: Value| async move { payments::accounts(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.bank.list", "Banks", obj()).describe(
                "The bank list (name, address, phones); hidden banks only with {all: true}.",
            ),
            handler(|ctx: Ctx, input: Value| async move { banks::list(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.bank.save",
                "Add, edit or hide a bank",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["name"],
                    "properties": {
                        "id": { "type": ["string", "null"] },
                        "name": { "type": "string" },
                        "address": { "type": "string" },
                        "phone1": { "type": "string" },
                        "phone2": { "type": "string" },
                        "phone3": { "type": "string" },
                        "active": { "type": "boolean" }
                    }
                }),
            )
            .describe("Adds or edits a bank of the bank list, or hides it; answers {id}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { banks::save(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.account.save",
                "Add or edit a cash box or bank account",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["name"],
                    "properties": {
                        "id": { "type": ["string", "null"] },
                        "name": { "type": "string" },
                        "kind": { "type": "string", "enum": ["cash", "bank"] },
                        "account_no": { "type": "string" },
                        "branch": { "type": "string" },
                        "bank": { "type": "string" },
                        "open_date": { "type": ["string", "null"] },
                        "hide_in_vouchers": { "type": "boolean" },
                        "unit_id": { "type": ["string", "null"] },
                        "active": { "type": "boolean" }
                    }
                }),
            )
            .describe(
                "Adds a cash box or bank (with its chart account), or edits one; answers {id}.",
            )
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { cash_accounts::save(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.payment.list", "Receipts and payments", obj())
                .describe(
                    "Receipts, payments and transfers, newest first; optional party_id / account_id.",
                ),
            handler(|ctx: Ctx, input: Value| async move { payments::list(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.payment.save",
                "Save a receipt or payment",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["kind", "account_id", "amount_minor"],
                    "additionalProperties": false,
                    "properties": {
                        "rate_side": { "type": "string" },
                        "kind": { "type": "string", "enum": ["receipt", "payment"] },
                        "party_id": { "type": ["string", "null"] },
                        "account_id": { "type": "string" },
                        "date": { "type": "string" },
                        "amount_minor": { "type": ["string", "integer"] },
                        "base_minor": { "type": ["string", "integer"] },
                        "rate": { "type": ["string", "number"] },
                        "rate_source": { "type": "string" },
                        "accept_stale": { "type": "boolean" },
                        "settle_unit": { "type": "string" },
                        "settle_unit_id": { "type": "string" },
                        "settle_minor": { "type": ["string", "integer"] },
                        "settle_rate": { "type": ["string", "number"] },
                        "settle_rate_source": { "type": "string" },
                        "rate_at": { "type": "string" },
                        "live_rate": { "type": "boolean" },
                        "method": { "type": "string" },
                        "reference": { "type": "string" },
                        "memo": { "type": "string" },
                        "destination_account": { "type": "string" },
                        "destination_name": { "type": "string" },
                        "invoice_id": { "type": ["string", "null"] },
                        "cheque_number": { "type": "string" },
                        "cheque_bank": { "type": "string" },
                        "cheque_due_date": { "type": "string" },
                        "cheque_date": { "type": "string" },
                        "cheque_note": { "type": "string" },
                        "value_date": { "type": "string" }
                    }
                }),
            )
            .describe("Records and posts a receipt or payment; answers {id, number}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { payments::save(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_money.rate.quote",
                "Rate of a foreign currency",
                json!({
                    "type": "object",
                    "required": ["unit"],
                    "properties": {
                        "unit": { "type": "string" },
                        "date": { "type": "string" },
                        "live": { "type": "boolean" },
                        "source": { "type": "string", "enum": ["er_api", "iran_market"] }
                    }
                }),
            )
            .describe(
                "The rate a form fills for a currency on a date: the company table, or a live \
                 fetch from the chosen source; rate is null when there is none.",
            ),
            handler(|ctx: Ctx, input: Value| async move { rates::quote(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.rate.set",
                "Set the rate of a currency",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["code", "rate"],
                    "properties": {
                        "code": { "type": "string" },
                        "rate": { "type": "string" },
                        "date": { "type": "string" },
                        "buy_rate": { "type": "string" },
                        "sell_rate": { "type": "string" }
                    }
                }),
            )
            .describe(
                "Adds or replaces one company rate row (keyed by currency and date) and keeps \
                 the others; the inline set-the-rate step of a form calls it.",
            ),
            handler(|ctx: Ctx, input: Value| async move { rates::set(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.payment.void",
                "Void a receipt or payment",
                Tier::Post,
                json!({ "type": "object", "required": ["id"] }),
            )
            .describe("Reverses a posted receipt or payment and reopens its invoice amount."),
            handler(|ctx: Ctx, input: Value| async move { payments::void(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.transfer.save",
                "Transfer between accounts",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["from_account_id", "to_account_id", "amount_minor"],
                    "additionalProperties": false,
                    "properties": {
                        "from_account_id": { "type": "string" },
                        "to_account_id": { "type": "string" },
                        "amount_minor": { "type": ["string", "integer"] },
                        "to_amount_minor": { "type": ["string", "integer", "null"] },
                        "fee_minor": { "type": ["string", "integer", "null"] },
                        "fee_account_id": { "type": ["string", "null"] },
                        "date": { "type": "string" },
                        "memo": { "type": ["string", "null"] },
                        "base_minor": { "type": ["string", "integer"] },
                        "rate": { "type": ["string", "number"] },
                        "rate_source": { "type": "string" },
                        "rate_at": { "type": "string" },
                        "rate_side": { "type": "string" },
                        "live_rate": { "type": "boolean" },
                        "accept_stale": { "type": "boolean" }
                    }
                }),
            )
            .describe("Moves money between two cash or bank accounts; answers {id, number}."),
            handler(
                |ctx: Ctx, input: Value| async move { payments::transfer_save(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.transfer.void",
                "Void a transfer",
                Tier::Post,
                json!({ "type": "object", "required": ["id"] }),
            )
            .describe("Reverses a posted transfer."),
            handler(
                |ctx: Ctx, input: Value| async move { payments::transfer_void(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.expense.list", "Expenses and income", obj())
                .describe("Expenses and other income by reason, newest first."),
            handler(|ctx: Ctx, input: Value| async move { expense::list(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.party.transfer",
                "Transfer between contacts",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["from_party_id", "to_party_id", "amount_minor", "date"],
                    "additionalProperties": false,
                    "properties": {
                        "from_party_id": { "type": "string" },
                        "to_party_id": { "type": "string" },
                        "amount_minor": { "type": ["string", "integer"] },
                        "date": { "type": "string" },
                        "reason": { "type": ["string", "null"] },
                        "note": { "type": ["string", "null"] }
                    }
                }),
            )
            .describe("One contact pays another through us; posts the payer and the payee in the base unit.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { expense::party_transfer(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.expense.save",
                "Record an expense or income",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["kind", "reason", "amount_minor"],
                    "additionalProperties": false,
                    "properties": {
                        "kind": { "type": "string", "enum": ["expense", "income"] },
                        "reason": { "type": "string" },
                        "account_id": { "type": ["string", "null"] },
                        "party_id": { "type": ["string", "null"] },
                        "amount_minor": { "type": ["string", "integer"] },
                        "date": { "type": "string" },
                        "ledger_account_id": { "type": ["string", "null"] },
                        "note": { "type": ["string", "null"] },
                        "unit": { "type": ["string", "null"] },
                        "unit_id": { "type": ["string", "null"] },
                        "base_minor": { "type": ["string", "integer"] },
                        "rate": { "type": ["string", "number"] },
                        "rate_source": { "type": "string" },
                        "rate_at": { "type": "string" },
                        "rate_side": { "type": "string" },
                        "live_rate": { "type": "boolean" },
                        "accept_stale": { "type": "boolean" }
                    }
                }),
            )
            .describe("Posts money against an expense or income account; answers {id, number}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { expense::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_money.fx.revalue_preview",
                "Preview a currency revaluation",
                json!({
                    "type": "object",
                    "required": ["unit", "rate", "date"],
                    "additionalProperties": false,
                    "properties": {
                        "unit": { "type": "string" },
                        "rate": { "type": ["string", "number"] },
                        "date": { "type": "string" },
                        "note": { "type": "string" }
                    }
                }),
            )
            .describe("What revaluing the foreign balances at a date and rate would change (D23)."),
            handler(|ctx: Ctx, input: Value| async move { revalue::preview(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.fx.revalue",
                "Revalue foreign balances",
                Tier::Post,
                json!({
                "type": "object",
                "required": ["unit", "rate", "date"],
                "additionalProperties": false,
                "properties": {
                    "unit": { "type": "string" },
                    "rate": { "type": ["string", "number"] },
                    "date": { "type": "string" },
                    "note": { "type": "string" }
                }
            }),
            )
            .describe("Posts the unrealised exchange gain or loss at a chosen date and rate; answers {id, number, total, rows}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { revalue::post(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.exchange.position", "Currency position", obj())
                .describe("Foreign money held with its average cost, and realised exchange gain."),
            handler(|ctx: Ctx, _input: Value| async move { exchange::position(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.cheque.list", "Cheques", obj())
                .describe("Received and issued cheques by due date."),
            handler(|ctx: Ctx, _input: Value| async move { cheques::list(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.cheque.set_status",
                "Change a cheque's status",
                Tier::Post,
                json!({ "type": "object", "required": ["id", "status"] }),
            )
            .describe("Moves a cheque along its life; bounced voids its payment."),
            handler(
                |ctx: Ctx, input: Value| async move { cheques::set_status(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.cheque.endorse",
                "Endorse a cheque to a third party",
                Tier::Post,
                json!({ "type": "object", "required": ["id", "party_id"] }),
            )
            .describe("Spends a received cheque: posts a payment to party_id; answers {ok}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { cheques::endorse(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.bankrec.get", "Bank reconciliation", obj())
                .describe("Statement lines and ledger lines of one account, with matches."),
            handler(|ctx: Ctx, input: Value| async move { recon::get(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.bankrec.match",
                "Match a statement line",
                Tier::Post,
                json!({ "type": "object", "required": ["statement_id"] }),
            )
            .describe("Links a statement line to a ledger line (null unlinks)."),
            handler(|ctx: Ctx, input: Value| async move { recon::match_line(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.cashcount.setup", "Cash count setup", obj())
                .describe("The cash account to count, its expected balance and note values."),
            handler(|ctx: Ctx, input: Value| async move { recon::setup(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.cashcount.save",
                "Save a cash count",
                Tier::Post,
                json!({ "type": "object", "required": ["counted_minor"] }),
            )
            .describe("Records a count; a difference posts to cash over/short."),
            handler(|ctx: Ctx, input: Value| async move { recon::save(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.instalment.list", "Instalment plans", obj())
                .describe(
                    "Instalment plans with their lines; each open line shows the late fee or early \
                     bonus as of `date`.",
                ),
            handler(|ctx: Ctx, input: Value| async move { instalments::list(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.instalment.due", "Instalments due", obj())
                .describe(
                    "Open instalments overdue on `date` and those due within `days`; `party_id` \
                     narrows to one party. Nothing is sent.",
                ),
            handler(|ctx: Ctx, input: Value| async move { instalments::due(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.instalment.create",
                "Split an invoice into instalments",
                Tier::Post,
                json!({ "type": "object", "required": ["invoice_id", "count"] }),
            )
            .describe("Schedules the open amount of a posted sale; answers {id}.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { instalments::create(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.instalment.pay",
                "Receive an instalment",
                Tier::Post,
                json!({ "type": "object", "required": ["id", "account_id"] }),
            )
            .describe("Receipts one instalment with its interest, late fee or early discount; an `amount_minor` below the principal left is a partial receipt.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { instalments::pay(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::query(
                "sb_money.reminder.settings",
                "Instalment reminder rule",
                json!({ "type": "object" }),
            )
            .describe("Whether due reminders are on (default off) and how many days ahead."),
            handler(
                |ctx: Ctx, input: Value| async move { reminders::settings(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.reminder.save",
                "Save the reminder rule",
                Tier::Draft,
                json!({ "type": "object" }),
            )
            .describe(
                "Appends a new reminder rule `{enabled, days}`; older rules stay as history.",
            ),
            handler(|ctx: Ctx, input: Value| async move { reminders::save(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.reminder.send",
                "Send instalment reminders now",
                Tier::Draft,
                json!({ "type": "object" }),
            )
            .describe("Texts each customer once per open instalment due within the rule days, through the fake SMS gateway; a re-run sends nothing twice."),
            handler(|ctx: Ctx, input: Value| async move { reminders::send(&ctx, &input).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.instalment.cancel",
                "Cancel an instalment plan",
                Tier::Post,
                json!({ "type": "object", "required": ["id"] }),
            )
            .describe("Voids a plan with no paid instalment; the invoice itself stays."),
            handler(
                |ctx: Ctx, input: Value| async move { instalments::cancel(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::query("sb_money.transfer_read.list", "Transfer requests", obj())
                .describe(
                    "Accounts to be paid by our debtors, with what each debtor took and announced.",
                ),
            handler(|ctx: Ctx, _input: Value| async move { transfer_reading::list(&ctx).await }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.transfer_read.create",
                "Ask debtors to pay an account",
                Tier::Post,
                json!({ "type": "object", "required": ["party_id", "account_ref", "amount_minor"] }),
            )
            .describe("Records the account a creditor wants paid; posts nothing.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { transfer_reading::create(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.transfer_read.assign",
                "Give a debtor part of a request",
                Tier::Post,
                json!({ "type": "object", "required": ["request_id", "party_id", "amount_minor"] }),
            )
            .describe("Asks a debtor to pay part of a request; posts nothing.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                transfer_reading::assign(&ctx, &input).await
            }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.transfer_read.announce",
                "Announce a deposit",
                Tier::Post,
                json!({ "type": "object", "required": ["request_id", "party_id", "amount_minor", "tracking_code"] }),
            )
            .describe("Posts the transfer: the payer's debt and what we owe the creditor both go down.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { transfer_reading::announce(&ctx, &input).await },
            ),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.transfer_read.cancel",
                "Cancel what a debtor did not pay",
                Tier::Post,
                json!({ "type": "object", "required": ["request_id", "party_id"] }),
            )
            .describe("Returns the unpaid part of a debtor's share to the request."),
            handler(|ctx: Ctx, input: Value| async move {
                transfer_reading::cancel(&ctx, &input).await
            }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.transfer_read.correct",
                "Correct a deposit made by the wrong payer",
                Tier::Post,
                json!({ "type": "object", "required": ["id", "party_id", "amount_minor", "tracking_code"] }),
            )
            .describe("Bank error: voids the wrong deposit and announces it again for the right payer.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                transfer_reading::correct(&ctx, &input).await
            }),
        );
        r.capability(
            CapabilityDescriptor::command(
                "sb_money.transfer_read.void",
                "Void a deposit or a request",
                Tier::Post,
                json!({ "type": "object", "required": ["id"] }),
            )
            .describe("Reverses an announced deposit, or withdraws a request nothing was paid on."),
            handler(|ctx: Ctx, input: Value| async move {
                transfer_reading::void_entry(&ctx, &input).await
            }),
        );
        Ok(())
    }
}
