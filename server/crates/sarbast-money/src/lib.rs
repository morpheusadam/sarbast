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
pub mod shop_day;
pub mod shop_expense;
pub mod shop_list;
pub mod shop_record;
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
        sarbast_posting::strict::capability(
            r,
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
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.paylink.providers", "Payment providers", json!({"type":"object","additionalProperties":false,"properties":{"kind":{"type":"string"}}}))
                .describe("The configured card terminals and credit-pay services."),
            handler(|ctx: Ctx, input: Value| async move { paylink::providers(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.paylink.provider_save",
                "Save a payment provider",
                Tier::Post, json!({"type":"object","additionalProperties":false,"properties":{"id":{"type":"string"},"code":{"type":"string"},"label":{"type":"string"},"kind":{"type":"string"},"adapter":{"type":"string"},"cash_account_id":{"type":"string"},"device":{"type":"string"},"fee_bp":{"type":"string"},"note":{"type":"string"},"active":{"type":"boolean"}}}),
            )
            .describe("Add or change a terminal or credit-pay provider (no keys are stored)."),
            handler(
                |ctx: Ctx, input: Value| async move { paylink::provider_save(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.paylink.start",
                "Start a provider payment",
                Tier::Post, json!({"type":"object","additionalProperties":false,"properties":{"provider_id":{"type":"string"},"unit":{"type":"string"},"date":{"type":"string"},"party_id":{"type":"string"},"device":{"type":"string"},"note":{"type":"string"},"amount_minor":{"type":["string","integer"]}}}),
            )
            .describe("Ask a provider to take an amount; answers the attempt."),
            handler(|ctx: Ctx, input: Value| async move { paylink::start(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command("sb_money.paylink.settle", "Settle a provider payment", Tier::Post, json!({"type":"object","additionalProperties":false,"properties":{"id":{"type":"string"},"outcome":{"type":"string"},"tracking_code":{"type":"string"},"slip_ref":{"type":"string"},"reason":{"type":"string"},"party_id":{"type":"string"},"post":{"type":"boolean"}}}))
            .describe("Approve, decline or cancel a pending attempt; an approved one may post a card receipt."),
            handler(|ctx: Ctx, input: Value| async move { paylink::settle(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_money.paylink.list",
                "Provider payment attempts", json!({"type":"object","additionalProperties":false,"properties":{"kind":{"type":"string"},"state":{"type":"string"}}}),
            )
            .describe("The attempts through terminals and credit-pay services, newest first."),
            handler(|ctx: Ctx, input: Value| async move { paylink::list(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_money.pos.terminals",
                "Card terminals",
                json!({"type":"object","additionalProperties":false,"properties":{}}),
            )
            .describe("The configured card terminals (POS)."),
            handler(|ctx: Ctx, input: Value| async move { pos::terminals(&ctx, &input).await }),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_money.pos.terminal_save",
                "Save a card terminal",
                Tier::Post, json!({"type":"object","additionalProperties":false,"properties":{"id":{"type":"string"},"code":{"type":"string"},"label":{"type":"string"},"adapter":{"type":"string"},"link":{"type":"string"},"host":{"type":"string"},"port":{"type":"string"},"serial_port":{"type":"string"},"terminal_id":{"type":"string"},"cash_account_id":{"type":"string"},"note":{"type":"string"},"active":{"type":"boolean"}}}),
            )
            .describe("Add or change a card terminal (no keys are stored)."),
            handler(|ctx: Ctx, input: Value| async move { pos::terminal_save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.pos.charge",
                "Charge a card terminal",
                Tier::Post, json!({"type":"object","additionalProperties":false,"properties":{"terminal_id":{"type":"string"},"unit":{"type":"string"},"party_id":{"type":"string"},"invoice_id":{"type":"string"},"date":{"type":"string"},"scenario":{"type":"string"},"amount_minor":{"type":["string","integer"]}}}),
            )
            .describe("Send an amount to a terminal; the attempt stays pending until it answers."),
            handler(|ctx: Ctx, input: Value| async move { pos::charge(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.pos.poll",
                "Poll a card terminal",
                Tier::Post, json!({"type":"object","additionalProperties":false,"properties":{"id":{"type":"string"}}}),
            )
            .describe("Ask the terminal for the answer; an approved one posts a card receipt."),
            handler(|ctx: Ctx, input: Value| async move { pos::poll(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.pos.cancel",
                "Cancel a card attempt",
                Tier::Post, json!({"type":"object","additionalProperties":false,"properties":{"id":{"type":"string"}}}),
            )
            .describe("Cancel a pending terminal attempt; nothing is posted."),
            handler(|ctx: Ctx, input: Value| async move { pos::cancel(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.pos.attempts", "Card terminal attempts", json!({"type":"object","additionalProperties":false,"properties":{"state":{"type":"string"},"terminal_id":{"type":"string"},"date":{"type":"string"}}}))
                .describe("Terminal attempts, newest first."),
            handler(|ctx: Ctx, input: Value| async move { pos::attempts(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.pos.log", "Card terminal log", json!({"type":"object","additionalProperties":false,"properties":{"attempt_id":{"type":"string"}}}))
                .describe("The append-only log of terminal attempts."),
            handler(|ctx: Ctx, input: Value| async move { pos::log_list(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_money.pos.settlement",
                "Terminal settlement report", json!({"type":"object","additionalProperties":false,"properties":{"date":{"type":"string"},"terminal_id":{"type":"string"},"bank_total_minor":{"type":["string","integer"]}}}),
            )
            .describe("The day's approved terminal payments, to match against the bank."),
            handler(|ctx: Ctx, input: Value| async move { pos::settlement(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.account.list", "Cash and bank accounts", json!({"type":"object","additionalProperties":false,"properties":{"all":{"type":"boolean"}}}))
                .describe("Active cash and bank accounts with their ledger balance."),
            handler(|ctx: Ctx, input: Value| async move { payments::accounts(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.bank.list", "Banks", json!({"type":"object","additionalProperties":false,"properties":{"all":{"type":"boolean"}}})).describe(
                "The bank list (name, address, phones); hidden banks only with {all: true}.",
            ),
            handler(|ctx: Ctx, input: Value| async move { banks::list(&ctx, &input).await }),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_money.bank.save",
                "Add, edit or hide a bank",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["name"],"properties":{"id":{"type":["string","null"]},"name":{"type":"string"},"address":{"type":"string"},"phone1":{"type":"string"},"phone2":{"type":"string"},"phone3":{"type":"string"},"active":{"type":"boolean"}}}),
            )
            .describe("Adds or edits a bank of the bank list, or hides it; answers {id}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { banks::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.account.report", "Turnover of cash and bank accounts", json!({"type":"object","additionalProperties":false,"properties":{"from":{"type":["string","null"]},"to":{"type":["string","null"]}}}))
                .describe("Active cash and bank accounts with opening balance, money in, money out and balance of a period."),
            handler(|ctx: Ctx, input: Value| async move { cash_accounts::report(&ctx, &input).await }),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_money.account.save",
                "Add or edit a cash box or bank account",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["name"],"properties":{"id":{"type":["string","null"]},"name":{"type":"string"},"code":{"type":["string","null"]},"class":{"type":["string","null"]},"category":{"type":["string","null"]},"balance":{"type":["string","integer","null"]},"rate":{"type":["string","number","null"]},"kind":{"type":"string","enum":["cash","bank"]},"account_no":{"type":"string"},"branch":{"type":"string"},"bank":{"type":"string"},"open_date":{"type":["string","null"]},"hide_in_vouchers":{"type":"boolean"},"description":{"type":"string"},"unit":{"type":["string","null"]},"unit_id":{"type":["string","null"]},"active":{"type":"boolean"}}}),
            )
            .describe(
                "Adds a cash box or bank (with its chart account), or edits one; `balance` posts the \
                 difference to the opening balance. Answers {id}.",
            )
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { cash_accounts::save(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_money.account.delete",
                "Delete an unused cash box or bank account",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"}}}),
            )
            .describe("Removes a cash box or bank that no entry and no document ever named."),
            handler(|ctx: Ctx, input: Value| async move { cash_accounts::delete(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.payment.list", "Receipts and payments", json!({"type":"object","additionalProperties":false,"properties":{"party_id":{"type":"string"},"account_id":{"type":"string"}}}))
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
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_money.rate.quote",
                "Rate of a foreign currency", json!({"type":"object","additionalProperties":false,"required":["unit"],"properties":{"unit":{"type":"string"},"date":{"type":"string"},"live":{"type":"boolean"},"source":{"type":"string","enum":["er_api","iran_market"]},"rate_side":{"type":"string"}}}),
            )
            .describe(
                "The rate a form fills for a currency on a date: the company table, or a live \
                 fetch from the chosen source; rate is null when there is none.",
            ),
            handler(|ctx: Ctx, input: Value| async move { rates::quote(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.rate.set",
                "Set the rate of a currency",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["rate"],"properties":{"code":{"type":"string"},"unit":{"type":"string"},"rate":{"type":"string"},"date":{"type":"string"},"buy_rate":{"type":"string"},"sell_rate":{"type":"string"}}}),
            )
            .describe(
                "Adds or replaces one company rate row (keyed by currency and date) and keeps \
                 the others; the inline set-the-rate step of a form calls it.",
            ),
            handler(|ctx: Ctx, input: Value| async move { rates::set(&ctx, &input).await }),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_money.payment.void",
                "Void a receipt or payment",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"date":{"type":"string"},"reason":{"type":["string","null"]}}}),
            )
            .describe("Reverses a posted receipt or payment and reopens its invoice amount."),
            handler(|ctx: Ctx, input: Value| async move { payments::void(&ctx, &input).await }),
        );
        sarbast_posting::strict::atomic(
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
                        "replaces": { "type": ["string", "null"] },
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
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_money.transfer.void",
                "Void a transfer",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"date":{"type":"string"},"reason":{"type":["string","null"]}}}),
            )
            .describe("Reverses a posted transfer."),
            handler(
                |ctx: Ctx, input: Value| async move { payments::transfer_void(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.expense.list", "Expenses and income", json!({"type":"object","additionalProperties":false,"properties":{"from":{"type":"string"},"to":{"type":"string"}}}))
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
                    "properties": {"receipt_no":{"type":"string"},"item_id":{"type":["string","null"]},"repeat":{"type":"boolean"},"replaces":{"type":["string","null"]},"method":{"type":"string","enum":["cash","card","transfer","cheque","other"]},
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
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_money.exchange.position",
                "Currency position",
                json!({"type":"object","additionalProperties":false,"properties":{}}),
            )
            .describe("Foreign money held with its average cost, and realised exchange gain."),
            handler(|ctx: Ctx, _input: Value| async move { exchange::position(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_money.cheque.list",
                "Cheques",
                json!({"type":"object","additionalProperties":false,"properties":{}}),
            )
            .describe("Received and issued cheques by due date."),
            handler(|ctx: Ctx, _input: Value| async move { cheques::list(&ctx).await }),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_money.cheque.set_status",
                "Change a cheque's status",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id","status"],"properties":{"id":{"type":"string"},"status":{"type":"string"},"date":{"type":"string"}}}),
            )
            .describe("Moves a cheque along its life; bounced voids its payment."),
            handler(
                |ctx: Ctx, input: Value| async move { cheques::set_status(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_money.cheque.endorse",
                "Endorse a cheque to a third party",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id","party_id"],"properties":{"id":{"type":"string"},"party_id":{"type":"string"},"date":{"type":"string"},"base_minor":{"type":["string","integer"]}}}),
            )
            .describe("Spends a received cheque: posts a payment to party_id; answers {ok}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { cheques::endorse(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.bankrec.get", "Bank reconciliation", json!({"type":"object","additionalProperties":false,"properties":{"account_id":{"type":"string"},"date":{"type":"string"}}}))
                .describe("Statement lines and ledger lines of one account, with matches."),
            handler(|ctx: Ctx, input: Value| async move { recon::get(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.bankrec.match",
                "Match a statement line",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["statement_id"],"properties":{"statement_id":{"type":"string"},"book_id":{"type":["string","null"]}}}),
            )
            .describe("Links a statement line to a ledger line (null unlinks)."),
            handler(|ctx: Ctx, input: Value| async move { recon::match_line(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.cashcount.setup", "Cash count setup", json!({"type":"object","additionalProperties":false,"properties":{"account_id":{"type":"string"}}}))
                .describe("The cash account to count, its expected balance and note values."),
            handler(|ctx: Ctx, input: Value| async move { recon::setup(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.cashcount.save",
                "Save a cash count",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["counted_minor"],"properties":{"account_id":{"type":"string"},"counted_minor":{"type":["string","integer"]},"date":{"type":"string"},"note":{"type":"string"},"base_minor":{"type":["string","integer"]},"rate":{"type":["string","number"]},"live_rate":{"type":["string","number","boolean"]},"rate_source":{"type":"string"},"rate_at":{"type":"string"},"rate_side":{"type":"string"},"accept_stale":{"type":"boolean"}}}),
            )
            .describe("Records a count; a difference posts to cash over/short."),
            handler(|ctx: Ctx, input: Value| async move { recon::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.instalment.list", "Instalment plans", json!({"type":"object","additionalProperties":false,"properties":{"date":{"type":"string"}}}))
                .describe(
                    "Instalment plans with their lines; each open line shows the late fee or early \
                     bonus as of `date`.",
                ),
            handler(|ctx: Ctx, input: Value| async move { instalments::list(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_money.instalment.due", "Instalments due", json!({"type":"object","additionalProperties":false,"properties":{"date":{"type":"string"},"days":{"type":["integer","string"]},"party_id":{"type":"string"}}}))
                .describe(
                    "Open instalments overdue on `date` and those due within `days`; `party_id` \
                     narrows to one party. Nothing is sent.",
                ),
            handler(|ctx: Ctx, input: Value| async move { instalments::due(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.instalment.create",
                "Split an invoice into instalments",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["invoice_id","count"],"properties":{"invoice_id":{"type":"string"},"count":{"type":["integer","string"]},"date":{"type":"string"},"first_due":{"type":"string"},"period":{"type":"string"},"cheques":{"type":"array"},"down_payment_minor":{"type":["string","integer"]},"every_days":{"type":["integer","string"]},"interest_bp":{"type":["integer","string"]},"late_bp":{"type":["integer","string"]},"early_bp":{"type":["integer","string"]},"grace_days":{"type":["integer","string"]},"late_per_day_minor":{"type":["integer","string"]}}}),
            )
            .describe("Schedules the open amount of a posted sale; answers {id}.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { instalments::create(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::atomic(
            r,
            CapabilityDescriptor::command(
                "sb_money.instalment.pay",
                "Receive an instalment",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id","account_id"],"properties":{"id":{"type":"string"},"account_id":{"type":"string"},"date":{"type":"string"},"method":{"type":"string"},"fee_minor":{"type":["string","integer"]},"discount_minor":{"type":["string","integer"]},"amount_minor":{"type":["string","integer"]}}}),
            )
            .describe("Receipts one instalment with its interest, late fee or early discount; an `amount_minor` below the principal left is a partial receipt.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { instalments::pay(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_money.reminder.settings",
                "Instalment reminder rule",
                json!({"type":"object","additionalProperties":false,"properties":{}}),
            )
            .describe("Whether due reminders are on (default off) and how many days ahead."),
            handler(
                |ctx: Ctx, input: Value| async move { reminders::settings(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.reminder.save",
                "Save the reminder rule",
                Tier::Draft, json!({"type":"object","additionalProperties":false,"properties":{"enabled":{"type":"boolean"},"days":{"type":["integer","string"]}}}),
            )
            .describe(
                "Appends a new reminder rule `{enabled, days}`; older rules stay as history.",
            ),
            handler(|ctx: Ctx, input: Value| async move { reminders::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.reminder.send",
                "Send instalment reminders now",
                Tier::Draft, json!({"type":"object","additionalProperties":false,"properties":{"date":{"type":"string"}}}),
            )
            .describe("Texts each customer once per open instalment due within the rule days, through the fake SMS gateway; a re-run sends nothing twice."),
            handler(|ctx: Ctx, input: Value| async move { reminders::send(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.instalment.cancel",
                "Cancel an instalment plan",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"}}}),
            )
            .describe("Voids a plan with no paid instalment; the invoice itself stays."),
            handler(
                |ctx: Ctx, input: Value| async move { instalments::cancel(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_money.transfer_read.list",
                "Transfer requests",
                json!({"type":"object","additionalProperties":false,"properties":{}}),
            )
            .describe(
                "Accounts to be paid by our debtors, with what each debtor took and announced.",
            ),
            handler(|ctx: Ctx, _input: Value| async move { transfer_reading::list(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.transfer_read.create",
                "Ask debtors to pay an account",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["party_id","account_ref","amount_minor"],"properties":{"party_id":{"type":"string"},"account_ref":{"type":"string"},"amount_minor":{"type":["string","integer"]},"date":{"type":"string"},"unit":{"type":"string"},"unit_id":{"type":"string"},"bank":{"type":"string"},"payee_name":{"type":"string"},"note":{"type":"string"}}}),
            )
            .describe("Records the account a creditor wants paid; posts nothing.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { transfer_reading::create(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.transfer_read.assign",
                "Give a debtor part of a request",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["request_id","party_id","amount_minor"],"properties":{"request_id":{"type":"string"},"party_id":{"type":"string"},"amount_minor":{"type":["string","integer"]},"date":{"type":"string"}}}),
            )
            .describe("Asks a debtor to pay part of a request; posts nothing.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                transfer_reading::assign(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.transfer_read.announce",
                "Announce a deposit",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["request_id","party_id","amount_minor","tracking_code"],"properties":{"request_id":{"type":"string"},"party_id":{"type":"string"},"amount_minor":{"type":["string","integer"]},"tracking_code":{"type":"string"},"date":{"type":"string"},"settle_unit":{"type":"string"},"settle_unit_id":{"type":"string"},"settle_minor":{"type":["string","integer"]},"settle_rate":{"type":["string","number"]},"settle_rate_source":{"type":"string"},"settle_rate_at":{"type":"string"},"accept_stale":{"type":"boolean"}}}),
            )
            .describe("Posts the transfer: the payer's debt and what we owe the creditor both go down.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { transfer_reading::announce(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.transfer_read.cancel",
                "Cancel what a debtor did not pay",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["request_id","party_id"],"properties":{"request_id":{"type":"string"},"party_id":{"type":"string"},"amount_minor":{"type":["string","integer"]},"date":{"type":"string"}}}),
            )
            .describe("Returns the unpaid part of a debtor's share to the request."),
            handler(|ctx: Ctx, input: Value| async move {
                transfer_reading::cancel(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.transfer_read.correct",
                "Correct a deposit made by the wrong payer",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id","party_id","amount_minor","tracking_code"],"properties":{"id":{"type":"string"},"party_id":{"type":"string"},"amount_minor":{"type":["string","integer"]},"tracking_code":{"type":"string"},"date":{"type":"string"}}}),
            )
            .describe("Bank error: voids the wrong deposit and announces it again for the right payer.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                transfer_reading::correct(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_money.transfer_read.void",
                "Void a deposit or a request",
                Tier::Post, json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string"},"date":{"type":"string"},"reason":{"type":["string","null"]}}}),
            )
            .describe("Reverses an announced deposit, or withdraws a request nothing was paid on."),
            handler(|ctx: Ctx, input: Value| async move {
                transfer_reading::void_entry(&ctx, &input).await
            }),
        );
        shop_record::register(r);
        Ok(())
    }
}
