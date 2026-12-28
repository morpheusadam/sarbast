//! `sb_gold`: the gold area of Sarbast.
//!
//! Capabilities: daily karat rates and their history, the gold dashboard and tag list, the counter
//! sale (metal, wage, stones, trade-in, split payment; posted through `sarbast_posting` with the
//! metal on its own `XAU-MG` unit), wholesale issue/receive, fixing of open metal balances, the
//! fixing book, the gold settings and three gold reports. DB tests live in `tests/*.rs`.
//! Decisions: `docs/decisions/gold.md`.

pub mod alloy;
pub mod assay;
pub mod box_status;
pub mod closing;
pub mod coin;
pub mod commitment;
pub mod common;
pub mod conversion;
pub mod convert;
pub mod counter;
pub mod credit;
pub mod custody;
pub mod einvoice;
pub mod formula;
pub mod intake;
pub mod item;
pub mod opening;
pub mod plating;
pub mod position;
pub mod rates;
pub mod reports;
pub mod settings;
pub mod stock;
pub mod stone;
pub mod tag_doc;
pub mod trade;
pub mod void_docs;
pub mod voucher;
pub mod worksheet;
pub mod workshop;

use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::Result;

/// The area key used in output of `health.ping`.
pub const AREA: &str = "gold";
/// The plugin id; every capability of this crate starts with `sb_gold.`.
pub const ID: &str = "sb_gold";
/// Policy rules for this crate's `sb_gold.*` capabilities (`policies.yaml` next to `Cargo.toml`),
/// merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// The kernel plugin of this area. Registered by `sarbast-server`.
pub struct Plugin;

/// Every capability but the ping answers `module_disabled` while the gold switch is off.
async fn on(ctx: &Ctx) -> Result<()> {
    sarbast_posting::modules::require(ctx, AREA).await
}

fn obj() -> Value {
    json!({ "type": "object" })
}

/// Makes a capability input schema strict (top level): a key that is neither already a property
/// nor listed in `keys` is refused as `unknown_field`. Keys the handler reads without a stated
/// type are added as untyped properties; existing typed properties and `required` stay.
fn strict_schema(mut schema: Value, keys: &[&str]) -> Value {
    let Some(root) = schema.as_object_mut() else {
        return schema;
    };
    root.insert("type".into(), json!("object"));
    root.insert("additionalProperties".into(), json!(false));
    let props = root
        .entry("properties")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .expect("properties is an object");
    for k in keys {
        props.entry(*k).or_insert_with(|| json!({}));
    }
    schema
}

/// The input of `sb_gold.voucher.save` and `.save_draft`. Strict: a key outside it is refused
/// (SB-67), so a misspelt or unread field is never silently dropped from a posted voucher. The
/// line keys are exactly those `voucher::line` and `tag_row` read.
fn voucher_schema() -> Value {
    let text = json!({ "type": "string" });
    let decimal = json!({ "type": ["string", "number"] });
    let line_props = voucher_line_props(&text, &decimal);
    json!({
        "type": "object",
        "required": ["party_id", "lines"],
        "additionalProperties": false,
        "properties": {
            "party_id": text,
            "date": text,
            "note": text,
            "over_limit_ok": { "type": "boolean" },
            "tax_exempt": { "type": "boolean" },
            "header": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "direction": text, "receiver": text, "deliverer": text, "currency": text,
                    "metal": text, "cashbox": text, "tracking": text, "rate_source": text
                }
            },
            "lines": {
                "type": "array",
                "items": {
                    "type": "object",
                    "required": ["kind"],
                    "additionalProperties": false,
                    "properties": line_props
                }
            }
        }
    })
}

/// The keys a voucher line may carry (kept apart so the schema macro stays shallow).
fn voucher_line_props(text: &Value, decimal: &Value) -> Value {
    json!({
        "kind": text,
        "weight": decimal, "metal": text, "karat": decimal, "fineness": decimal,
        "tare": decimal, "from_scale": { "type": "boolean" },
        "discount_weight": decimal, "assay_ref": text, "item_code": text,
        "wage_minor": decimal, "rate_minor": decimal, "amount_minor": decimal,
        "account_id": text, "third_party_id": text, "unit": text, "unit_id": text,
        "base_minor": decimal, "note": text, "op": text,
        "rate": decimal, "rate_source": text,
        "cost_unit": text, "cost_minor": decimal,
        "settle_unit": text, "settle_unit_id": text, "settle_minor": decimal,
        "settle_rate": decimal, "settle_rate_source": text, "accept_stale": { "type": "boolean" },
        "cheque_number": text, "cheque_bank": text, "cheque_due_date": text,
        "cheque_date": text, "cheque_id": text,
        "extra": { "type": "object" }
    })
}

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast gold".into(),
            // the YAML app of the same name provides the models
            depends_on: vec![AREA.into()],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        sarbast_posting::inventory::register(position::provider);
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.health.ping",
                "Area health ping",
                strict_schema(
                    json!({ "type": "object", "additionalProperties": false }),
                    &[],
                ),
            )
            .describe(
                "Answers when the gold area is loaded; used by tests and the glue smoke checks.",
            ),
            handler(|ctx: Ctx, _input: Value| async move {
                Ok(json!({ "ok": true, "area": AREA, "tenant_id": ctx.principal.tenant_id }))
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.rate.today",
                "Today's gold rates",
                strict_schema(obj(), &[]),
            )
            .describe("Buy and sell rate per gram of each karat, the mithqal and the change."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                rates::rate_today(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.rate.set",
                "Set today's gold rates",
                Tier::Post,strict_schema(json!({
                    "type": "object",
                    "properties": { "karats": { "type": "array" }, "metals": { "type": "array" }, "ounce_minor": { "type": ["string", "integer", "null"] } }
                }), &["date", "karats", "metals", "ounce_minor"]),
            )
            .describe("Saves buy/sell per karat, per gram of silver and platinum, and the day's 21k point of the rate history."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                rates::rate_set(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.dashboard.get",
                "Gold dashboard",
                strict_schema(obj(), &[]),
            )
            .describe("Stock by karat, today's sales, open metal (21k) and the rate history."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                stock::dashboard(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_gold.tag.list", "Gold tags", strict_schema(obj(), &[]))
                .describe("Tagged pieces with weight, karat, wage and status."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                stock::tag_list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.intake",
                "Register tagged pieces",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["rows"],
                        "properties": {
                            "party_id": { "type": ["string", "null"] },
                            "supplier_wage_minor": { "type": ["string", "integer", "null"] },
                            "rows": { "type": "array" },
                            "note": { "type": "string" }
                        }
                    }),
                    &[
                        "label_only",
                        "note",
                        "party_id",
                        "rows",
                        "supplier_wage_minor",
                    ],
                ),
            )
            .describe(
                "Puts a batch of pieces into stock and posts their metal; {id, number, tags}.",
            )
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { intake::intake(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.update",
                "Correct a tagged piece",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["id", "name", "karat", "weight"],
                        "properties": { "id": { "type": "string" } }
                    }),
                    &[
                        "base_code",
                        "base_name",
                        "base_wage_minor",
                        "base_weight",
                        "category",
                        "colour",
                        "cost_minor",
                        "count",
                        "factor",
                        "gold_pct_base",
                        "gold_pct_sale",
                        "id",
                        "item_code",
                        "karat",
                        "kind",
                        "maker",
                        "metal",
                        "name",
                        "note",
                        "printed_price_minor",
                        "reason",
                        "sale_code",
                        "section",
                        "showcase",
                        "size",
                        "stone_minor",
                        "stone_weight",
                        "tag",
                        "wage_minor",
                        "wage_mode",
                        "wage_percent",
                        "weight",
                    ],
                ),
            )
            .describe("Changes a piece still in stock; a changed fine weight is posted.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { intake::update(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.delete",
                "Delete a tag",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["id"],
                        "properties": { "id": { "type": "string" } }
                    }),
                    &["id"],
                ),
            )
            .describe("Removes a label or a piece in stock; a sold piece only while setting up.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { intake::delete(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.set_rfid",
                "Set a tag RFID",
                Tier::Post,
                strict_schema(obj(), &["id", "rfid"]),
            )
            .describe("Ties an RFID chip to a piece, or unties it."),
            handler(|ctx: Ctx, input: Value| async move { intake::set_rfid(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.bulk_update",
                "Change many tags at once",
                Tier::Post,
                strict_schema(obj(), &["codes", "dry_run", "field", "op", "value"]),
            )
            .describe(
                "Sets, adds, subtracts or scales one field on the pieces in stock; {changed}.",
            ),
            handler(
                |ctx: Ctx, input: Value| async move { intake::bulk_update(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.repair_start",
                "Send a piece to repair",
                Tier::Post,
                strict_schema(obj(), &["id", "note"]),
            )
            .describe("Marks a piece in stock as in repair and keeps its weight; {ok}."),
            handler(
                |ctx: Ctx, input: Value| async move { intake::repair_start(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.repair_finish",
                "Take a piece back from repair",
                Tier::Post,
                strict_schema(obj(), &["id", "note", "weight"]),
            )
            .describe("Puts the piece back in stock with its weight after repair; {ok}."),
            handler(
                |ctx: Ctx, input: Value| async move { intake::repair_finish(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.move",
                "Move tagged pieces",
                Tier::Post,
                strict_schema(obj(), &["note", "person", "tag_ids", "to"]),
            )
            .describe("Moves pieces to a showcase or hands them to a person; {id, number}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                tag_doc::move_tags(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.count",
                "Count tagged pieces",
                Tier::Post,
                strict_schema(obj(), &["codes", "note", "person", "showcase"]),
            )
            .describe("Compares scanned codes with the pieces held; missing and extra.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                tag_doc::count(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.tag.batches",
                "Tag intake batches",
                strict_schema(obj(), &[]),
            )
            .describe("The intake batches with totals and tag codes, newest first."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                intake::batches(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.tag.docs",
                "Tag movements and counts",
                strict_schema(obj(), &["kind"]),
            )
            .describe("The latest movement or count documents."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                tag_doc::docs(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.tag.photo",
                "Tag photo",
                strict_schema(obj(), &["id"]),
            )
            .describe("The picture of a tagged piece as a data URL."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                let id = common::in_uuid(&input, "id")
                    .ok_or_else(|| common::field_err("id", "required", "which piece"))?;
                sarbast_party::util::photo(&ctx, AREA, "tag", id).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.set_photo",
                "Set a tag photo",
                Tier::Post,
                strict_schema(obj(), &["id", "photo"]),
            )
            .describe("Stores or removes the picture of a tagged piece."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                let id = common::in_uuid(&input, "id")
                    .ok_or_else(|| common::field_err("id", "required", "which piece"))?;
                sarbast_party::util::set_photo(&ctx, AREA, "tag", id, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.tag.breakdown",
                "Take a piece apart",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["id"],
                        "properties": { "id": { "type": "string" } }
                    }),
                    &["id"],
                ),
            )
            .describe("Returns a piece's stones to the loose store and closes the piece.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { stone::breakdown(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.counter.complete",
                "Complete a counter sale",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["lines"],
                    "additionalProperties": false,
                    "properties": {
                        "lines": { "type": "array" },
                        "trade_ins": { "type": "array" },
                        "payments": { "type": "array" },
                        "tax_exempt": { "type": "boolean" },
                        "party_id": { "type": ["string", "null"] },
                        "discount_minor": { "type": ["string", "integer"] },
                        "excess": { "type": "string" },
                        "date": { "type": "string" },
                        "over_limit_ok": { "type": "boolean" }
                    }
                }),
            )
            .describe("Posts a gold sale (money and metal) and marks its tags sold; {id, number}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { counter::complete(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.fixing.book",
                "Fixing book",
                strict_schema(obj(), &[]),
            )
            .describe("Open metal balances of parties, the fixings and the consignments."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                trade::fixing_book(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.fixing.create",
                "Fix open gold",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["party_id"],
                    "additionalProperties": false,
                    "properties": {
                        "party_id": { "type": "string" },
                        "weight": { "type": ["string", "number"] },
                        "grams_21": { "type": ["string", "number"] },
                        "fineness": { "type": ["string", "number"] },
                        "close_all": { "type": "boolean" },
                        "rate_minor": { "type": ["string", "integer"] },
                        "amount_minor": { "type": ["string", "integer"] },
                        "base_minor": { "type": ["string", "integer"] },
                        "karat": { "type": ["string", "integer"] },
                        "unit": { "type": "string" },
                        "unit_id": { "type": "string" },
                        "date": { "type": "string" },
                        "rate": { "type": ["string", "number"] },
                        "fx_rate": { "type": ["string", "number"] },
                        "rate_source": { "type": "string" },
                        "accept_stale": { "type": "boolean" },
                        "rate_at": { "type": "string" },
                        "rate_side": { "type": "string" }
                    }
                }),
            )
            .describe("Turns part of a party's open metal into money at a 21k rate.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { trade::fixing_create(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.wholesale.list",
                "Wholesalers",
                strict_schema(obj(), &[]),
            )
            .describe("Parties with wholesale movements, their 21k and money balances."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                trade::wholesale_list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.wholesale.tx",
                "Wholesale issue or receive",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["party_id", "direction", "weight", "karat"],
                    "additionalProperties": false,
                    "properties": {
                        "party_id": { "type": "string" },
                        "direction": { "type": "string", "enum": ["issue", "receive"] },
                        "weight": { "type": ["string", "number"] },
                        "karat": { "type": "integer" },
                        "wage_minor": { "type": ["string", "integer"] },
                        "tax_exempt": { "type": "boolean" },
                        "over_limit_ok": { "type": "boolean" },
                        "date": { "type": "string" },
                        "note": { "type": "string" },
                        "unit": { "type": "string" },
                        "unit_id": { "type": "string" },
                        "fx_rate": { "type": ["string", "number"] },
                        "base_minor": { "type": ["string", "integer"] },
                        "rate_source": { "type": "string" },
                        "rate_at": { "type": "string" },
                        "rate_side": { "type": "string" },
                        "accept_stale": { "type": "boolean" }
                    }
                }),
            )
            .describe("Posts metal issued to or received from a wholesaler, with the wage.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { trade::wholesale_tx(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.party.limit",
                "Party gold limit",
                strict_schema(obj(), &["party_id"]),
            )
            .describe("The party's weight limit in 21k grams; null when there is none."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                credit::get(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.party.limit_set",
                "Set a party gold limit",
                Tier::Draft,
                strict_schema(obj(), &["party_id", "weight"]),
            )
            .describe("Set or remove the party's gold weight limit (21k grams).")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                credit::set(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.party.statement",
                "Party gold statement",
                strict_schema(obj(), &["party_id"]),
            )
            .describe(
                "Gold movements of one party (openings included) with a running 21k balance.",
            ),
            handler(
                |ctx: Ctx, input: Value| async move { trade::party_statement(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.party.balances",
                "All party gold balances",
                strict_schema(obj(), &[]),
            )
            .describe("Every party with an open metal balance in 21k grams (positive = they owe)."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                trade::party_balances_all(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.party.balance",
                "Party gold balance",
                strict_schema(obj(), &["party_id"]),
            )
            .describe("The party's open metal balance in 21k grams (positive = they owe)."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                trade::party_balance(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.opening.post",
                "Post a gold opening document",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["lines"],
                        "properties": {
                            "date": { "type": "string" },
                            "lines": { "type": "array" },
                            "tax_exempt": { "type": "boolean" },
                            "note": { "type": "string" }
                        }
                    }),
                    &["date", "lines", "note"],
                ),
            )
            .describe("The metal the shop starts with, against opening gold capital.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { opening::post(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.voucher.save",
                "Save a gold voucher",
                Tier::Post,
                voucher_schema(),
            )
            .describe("Posts weight and money lines with one party as one document; {id, number}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { voucher::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.voucher.save_draft",
                "Keep a gold voucher as a draft",
                Tier::Draft,
                voucher_schema(),
            )
            .describe("Checks the lines and keeps them as a draft; nothing is posted. {id}.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { voucher::save_draft(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.voucher.post_draft",
                "Post a kept voucher draft",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["id"],
                        "properties": { "id": { "type": "string" } }
                    }),
                    &["id"],
                ),
            )
            .describe("Posts a kept draft from its saved lines; {id, number}.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { voucher::post_draft(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.voucher.discard_draft",
                "Drop a kept voucher draft",
                Tier::Draft,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["id"],
                        "properties": { "id": { "type": "string" } }
                    }),
                    &["id"],
                ),
            )
            .describe("Drops a kept draft (marked void, never deleted).")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { voucher::discard_draft(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.voucher.drafts",
                "Gold voucher drafts",
                strict_schema(obj(), &[]),
            )
            .describe("The kept voucher drafts, newest first."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                voucher::drafts(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.voucher.void",
                "Void a gold voucher",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["id"],
                        "properties": { "id": { "type": "string" } }
                    }),
                    &["id"],
                ),
            )
            .describe("Reverses the voucher's accounting and marks it void.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { voucher::void(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.voucher.describe",
                "Describe a gold voucher",
                Tier::Draft,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["id"],
                        "properties": { "id": { "type": "string" }, "note": { "type": "string" } }
                    }),
                    &["id", "note"],
                ),
            )
            .describe("Changes the description of a voucher; no accounting effect.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { voucher::describe(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.closing.preview",
                "Preview a closing",strict_schema(obj(), &["archive_documents", "archive_parties_no_carry", "carry", "carry_date", "coin_codes", "cutoff", "scope"]),
            )
            .describe("What a closing with these options would seal and carry; blocked lists the reasons it cannot run."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                closing::preview(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.closing.apply",
                "Apply a closing",
                Tier::Post,strict_schema(obj(), &["archive_documents", "archive_parties_no_carry", "carry", "carry_date", "coin_codes", "cutoff", "scope"]),
            )
            .describe("Carries the balances forward as opening entries and seals the old documents; nothing is deleted."),
            handler(|ctx: Ctx, input: Value| async move { closing::apply(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.closing.list",
                "Closings",
                strict_schema(obj(), &[]),
            )
            .describe("The closings done so far, newest first."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                closing::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.voucher.list",
                "Gold vouchers",
                strict_schema(obj(), &["include_archived", "number"]),
            )
            .describe("The latest vouchers with each one's effect on the party's balances."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                voucher::list(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.metal.stock",
                "Silver and platinum stock",
                strict_schema(obj(), &[]),
            )
            .describe("Fine silver and platinum on hand, in grams."),
            handler(|ctx: Ctx, _: Value| async move {
                on(&ctx).await?;
                voucher::metal_stock(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.party.account",
                "Party gold account",
                strict_schema(obj(), &["party_id"]),
            )
            .describe("What the party owes in 21k grams and money (positive = they owe)."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                voucher::party_account(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.conversion.post",
                "Post a gold conversion",
                Tier::Post,strict_schema(json!({
                    "type": "object",
                    "required": ["kind"],
                    "properties": { "kind": { "type": "string" }, "account": { "type": "string" }, "lab_id": { "type": "string" }, "date": { "type": "string" }, "note": { "type": "string" } }
                }), &[
                    "account", "date", "doc_number", "doc_type", "fee_minor", "item_name", "kind", "lab_id", "lab_party_id", "note",
                    "packet_no", "purity", "qty", "to_name", "to_purity", "to_qty", "to_weight", "weight",
                ]),
            )
            .describe("Sends metal into conversion, takes it back, or writes off what is left; {id, number}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { conversion::move_metal(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.conversion.void",
                "Void a gold conversion",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["id"],
                        "properties": { "id": { "type": "string" }, "reason": { "type": "string" } }
                    }),
                    &["id", "reason"],
                ),
            )
            .describe("Reverses the entry and marks the line void.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { conversion::void(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.conversion.list",
                "Gold conversion accounts",
                strict_schema(obj(), &[]),
            )
            .describe("Balances per lab and account, and the latest lines."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                conversion::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.assay.receive",
                "Receive conditional gold",
                Tier::Post,strict_schema(json!({
                    "type": "object",
                    "required": ["party_id", "weight", "claimed"],
                    "properties": { "party_id": { "type": "string" }, "lab_id": { "type": "string" }, "lab_ref": { "type": "string" }, "date": { "type": "string" }, "note": { "type": "string" } }
                }), &["claimed", "date", "lab_id", "lab_party_id", "lab_ref", "note", "party_id", "weight"]),
            )
            .describe("Takes gold at a claimed purity, pending the lab; {id, number}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { assay::receive(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.assay.result",
                "Record an assay result",
                Tier::Post,strict_schema(json!({
                    "type": "object",
                    "required": ["id", "purity"],
                    "properties": { "id": { "type": "string" }, "lab_ref": { "type": "string" }, "date": { "type": "string" }, "fee_minor": { "type": "string" }, "fee_account_id": { "type": "string" } }
                }), &["apply_similar", "date", "fee_account_id", "fee_minor", "id", "lab_ref", "purity", "weight_after"]),
            )
            .describe("Posts the difference between the assayed and the claimed fine weight.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { assay::result(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.assay.void",
                "Void conditional gold",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["id"],
                        "properties": { "id": { "type": "string" } }
                    }),
                    &["id"],
                ),
            )
            .describe("Reverses the entries and marks the record void.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { assay::void(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.assay.list",
                "Conditional gold",
                strict_schema(obj(), &[]),
            )
            .describe("Waiting and graded conditional gold."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                assay::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.lab.save",
                "Save an assay lab",
                Tier::Post,strict_schema(json!({
                    "type": "object",
                    "required": ["name"],
                    "properties": { "id": { "type": "string" }, "name": { "type": "string" }, "phone": { "type": "string" }, "address": { "type": "string" } }
                }), &["address", "id", "name", "phone"]),
            )
            .describe("Adds or changes an assay lab.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { assay::lab_save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.lab.list",
                "Assay labs",
                strict_schema(obj(), &[]),
            )
            .describe("The assay labs."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                assay::labs(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.item.save",
                "Save a gold item",
                Tier::Post,strict_schema(json!({
                    "type": "object",
                    "required": ["name"],
                    "properties": { "id": { "type": "string" }, "code": { "type": "string" }, "name": { "type": "string" } }
                }), &["active", "barcode", "code", "coin_id", "colour", "form", "group", "id", "karat", "maker", "metal", "name", "note", "size", "stone_kind", "stone_minor", "stone_weight", "tax_code", "unit", "wage_minor", "wage_mode", "wage_percent", "weight"]),
            )
            .describe("Adds or changes an item of the gold item master (untagged, tagged, coin, ingot); {id, code}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { item::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.item.set_active",
                "Switch a gold item on or off",
                Tier::Post,
                strict_schema(
                    json!({ "type": "object", "required": ["id", "active"] }),
                    &["active", "id"],
                ),
            )
            .describe("Items are never deleted, only switched off.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { item::set_active(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query("sb_gold.item.list", "Gold items",strict_schema(obj(), &[]))
                .describe("The item master with the pieces on hand, and how many tags and coins have no item yet."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                item::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.item.link_tags",
                "Link tags to an item",
                Tier::Post,
                strict_schema(
                    json!({ "type": "object", "required": ["item_code", "tag_ids"] }),
                    &["item_code", "tag_ids"],
                ),
            )
            .describe("Points existing tags (a label-only piece too) at an item; nothing posts.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { item::link_tags(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.item.migrate",
                "Make items from existing tags and coins",
                Tier::Post,strict_schema(obj(), &[]),
            )
            .describe("Makes an item for every tag design and coin that has none and links them; safe to repeat."),
            handler(|ctx: Ctx, _input: Value| async move { item::migrate(&ctx).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.item.photo",
                "Item photo",
                strict_schema(obj(), &["id"]),
            )
            .describe("The picture of an item as a data URL."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                let id = common::in_uuid(&input, "id")
                    .ok_or_else(|| common::field_err("id", "required", "which item"))?;
                sarbast_party::util::photo(&ctx, AREA, "item", id).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.item.set_photo",
                "Set an item photo",
                Tier::Post,
                strict_schema(obj(), &["id", "photo"]),
            )
            .describe("Stores or removes the picture of an item."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                let id = common::in_uuid(&input, "id")
                    .ok_or_else(|| common::field_err("id", "required", "which item"))?;
                sarbast_party::util::set_photo(&ctx, AREA, "item", id, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.coin.save",
                "Save a coin or bar",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["name", "weight", "purity"],
                        "properties": {
                            "id": { "type": "string" }, "name": { "type": "string" },
                            "weight": { "type": "string" }, "purity": { "type": "string" },
                            "buy_minor": { "type": "string" }, "sell_minor": { "type": "string" },
                            "hidden": { "type": "boolean" },
                            "metal": { "type": "string" }, "kind": { "type": "string" },
                            "coin_type": { "type": "string" }, "hide_in_split": { "type": "boolean" }
                        }
                    }),
                    &[
                        "buy_minor",
                        "hidden",
                        "id",
                        "name",
                        "purity",
                        "sell_minor",
                        "weight",
                    ],
                ),
            )
            .describe("Adds or changes a coin or bar and its prices.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { coin::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.coin.list",
                "Coins and bars",
                strict_schema(obj(), &[]),
            )
            .describe("Coins and bars with stock and holders."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                coin::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.coin.move",
                "Coin document",
                Tier::Post,
                json!({
                    "type": "object",
                    "required": ["side", "coin_id", "qty"],
                    "additionalProperties": false,
                    "properties": {
                        "side": { "type": "string" }, "coin_id": { "type": "string" },
                        "qty": { "type": ["integer", "string"] }, "party_id": { "type": "string" },
                        "price_minor": { "type": ["string", "integer"] },
                        "account_id": { "type": "string" },
                        "date": { "type": "string" }, "note": { "type": "string" },
                        "over_limit_ok": { "type": "boolean" },
                        "payments": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "additionalProperties": false,
                                "properties": {
                                    "account_id": { "type": "string" },
                                    "amount_minor": { "type": ["string", "integer"] },
                                    "method": { "type": "string" },
                                    "cheque_number": { "type": "string" },
                                    "cheque_due_date": { "type": "string" },
                                    "cheque_bank": { "type": "string" }
                                }
                            }
                        }
                    }
                }),
            )
            .describe("Buys, sells, holds or returns coins and posts it to the books.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { coin::movement(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.coin.void",
                "Void a coin document",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" } } }), &["id"]),
            )
            .describe("Reverses the entry and marks the document void.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { coin::void(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.coin.history",
                "Coin documents",
                strict_schema(obj(), &[]),
            )
            .describe("The latest coin documents."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                coin::history(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.price.save",
                "Save a stone or pearl price",
                Tier::Post,
                strict_schema(
                    json!({ "type": "object", "required": ["name"] }),
                    &[
                        "buy_minor",
                        "group",
                        "hidden",
                        "id",
                        "name",
                        "sell_minor",
                        "size",
                        "unit",
                    ],
                ),
            )
            .describe("Adds or changes a price by size.")
            .idempotent(),
            handler(
                |ctx: Ctx, input: Value| async move { worksheet::price_save(&ctx, &input).await },
            ),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.price.list",
                "Stone and pearl prices",
                strict_schema(obj(), &[]),
            )
            .describe("Prices by name and size."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                worksheet::price_list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.worksheet.save",
                "Save a jewel pricing sheet",
                Tier::Post,
                strict_schema(
                    json!({ "type": "object", "required": ["code", "name", "karat", "weight"] }),
                    &[
                        "code",
                        "gold_profit_pct",
                        "id",
                        "karat",
                        "lines",
                        "making_minor",
                        "making_mode",
                        "name",
                        "other_minor",
                        "plating_id",
                        "plating_qty",
                        "profit_pct",
                        "rounding_minor",
                        "weight",
                    ],
                ),
            )
            .describe("Prices a piece at today's rate and keeps the sheet.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { worksheet::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.worksheet.list",
                "Jewel pricing sheets",
                strict_schema(obj(), &[]),
            )
            .describe("Saved sheets with their results."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                worksheet::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.worksheet.apply",
                "Put a sheet price on pieces",
                Tier::Post,
                strict_schema(
                    json!({ "type": "object", "required": ["id", "tag_ids"] }),
                    &["id", "tag_ids"],
                ),
            )
            .describe("Sets wage and stone price of pieces in stock.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { worksheet::apply(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.einvoice.list",
                "Gold e-invoices",
                strict_schema(obj(), &[]),
            )
            .describe("Gold sales sent to the tax portal and the ones still waiting."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                einvoice::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.einvoice.queue",
                "Queue a gold sale for the tax portal",
                Tier::Post,
                strict_schema(json!({ "type": "object", "required": ["id"] }), &["id"]),
            )
            .describe("Gives a gold sale its tax id and puts it in the queue."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                einvoice::queue(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.einvoice.payload",
                "Gold e-invoice file",
                strict_schema(obj(), &["id"]),
            )
            .describe("Header and body of one gold submission as the portal's fields."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                einvoice::payload(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.einvoice.quarterly",
                "Quarterly gold trade forms",
                strict_schema(obj(), &["from", "to"]),
            )
            .describe("Counts, weights and amounts of tag, melted and coin sales in a period."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                einvoice::quarterly(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.commitment.save",
                "Save a forward deal",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["direction", "party_id", "weight", "karat", "rate_minor", "due_date"],
                    "properties": { "unit": { "type": "string" }, "unit_id": { "type": "string" },
                        "fx_rate": { "type": ["string", "number"] }, "rate_source": { "type": "string" },
                        "rate_at": { "type": "string" }, "rate_side": { "type": "string" },
                        "accept_stale": { "type": "boolean" } } }), &["accept_stale", "base_minor", "date", "direction", "due_date", "fx_rate", "id", "karat", "note", "party_id", "rate", "rate_at", "rate_minor", "rate_side", "rate_source", "unit", "unit_id", "weight"]),
            )
            .describe("Opens or changes a forward buy or sell commitment (off-balance, nothing posts).")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { commitment::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.commitment.settle",
                "Settle a forward deal",
                Tier::Post,
                strict_schema(
                    json!({ "type": "object", "required": ["id"] }),
                    &["date", "id", "ref", "undo"],
                ),
            )
            .describe(
                "Marks a commitment carried out (with the voucher or fixing ref), or reopens it.",
            )
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { commitment::settle(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.commitment.list",
                "Forward deals",
                strict_schema(obj(), &["as_of"]),
            )
            .describe("Commitments, open ones first by due date."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                commitment::list(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.commitment.report",
                "Forward deal report",
                strict_schema(obj(), &["as_of"]),
            )
            .describe("Open and overdue commitments by direction and karat."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                commitment::report(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.custody.save",
                "Save a held or non-cash item",
                Tier::Post,
                strict_schema(
                    json!({ "type": "object", "required": ["kind", "party_id", "name"] }),
                    &[
                        "code",
                        "date",
                        "id",
                        "kind",
                        "name",
                        "note",
                        "party_id",
                        "qty",
                        "to_party_id",
                        "weight",
                    ],
                ),
            )
            .describe("Records or changes an item kept outside the books.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { custody::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.custody.settle",
                "Settle a held or non-cash item",
                Tier::Post,
                strict_schema(
                    json!({ "type": "object", "required": ["id"] }),
                    &["date", "id", "undo"],
                ),
            )
            .describe("Marks an item given back or cleared, or reopens it.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { custody::settle(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.custody.list",
                "Held and non-cash items",
                strict_schema(obj(), &[]),
            )
            .describe("Items kept for customers and non-cash items, open ones first."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                custody::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.custody.photo",
                "Item photo",
                strict_schema(obj(), &["id"]),
            )
            .describe("The picture of a held item as a data URL."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                let id = common::in_uuid(&input, "id")
                    .ok_or_else(|| common::field_err("id", "required", "which item"))?;
                sarbast_party::util::photo(&ctx, AREA, "custody", id).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.custody.set_photo",
                "Set an item photo",
                Tier::Post,
                strict_schema(obj(), &["id", "photo"]),
            )
            .describe("Stores or removes the picture of a held item."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                let id = common::in_uuid(&input, "id")
                    .ok_or_else(|| common::field_err("id", "required", "which item"))?;
                sarbast_party::util::set_photo(&ctx, AREA, "custody", id, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.plater_fee.save",
                "Save a plater's fee",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["plater_party_id", "color", "fee_minor"],
                        "properties": {
                            "id": { "type": "string" }, "plater_party_id": { "type": "string" },
                            "color": { "type": "string" }, "fee_minor": { "type": "string" },
                            "hidden": { "type": "boolean" }
                        }
                    }),
                    &[],
                ),
            )
            .describe("Sets what a plater charges per gram for one colour; `hidden` takes it off the list.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { plating::fee_save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.plater_fee.list",
                "Platers' fees",
                strict_schema(obj(), &[]),
            )
            .describe("What each plater charges per gram, by colour."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                plating::fee_list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.alloy.save",
                "Save an alloy sheet",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["lines", "base", "ingot", "silver_share"],
                        "properties": {
                            "date": { "type": "string" }, "doc_number": { "type": "string" },
                            "lines": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "required": ["weight", "purity"],
                                    "additionalProperties": false,
                                    "properties": {
                                        "weight": { "type": "string" }, "purity": { "type": "string" }
                                    }
                                }
                            },
                            "base": { "type": "string" }, "ingot": { "type": "string" },
                            "silver_share": { "type": "string" }
                        }
                    }),
                    &[],
                ),
            )
            .describe("Keeps an alloy calculation as a numbered sheet; posts nothing. {id, number}.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { alloy::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.alloy.list",
                "Alloy sheets",
                strict_schema(obj(), &[]),
            )
            .describe("The latest alloy sheets."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                alloy::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.plating.save",
                "Save a plating kind",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["name"],
                        "properties": {
                            "id": { "type": "string" }, "name": { "type": "string" },
                            "basis": { "type": "string" }, "price_minor": { "type": "string" },
                            "cost_minor": { "type": "string" }, "hidden": { "type": "boolean" }
                        }
                    }),
                    &["basis", "cost_minor", "hidden", "id", "name", "price_minor"],
                ),
            )
            .describe("Adds or changes a plating kind and its charges.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { plating::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.plating.list",
                "Plating kinds",
                strict_schema(obj(), &[]),
            )
            .describe("Plating kinds with their charges."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                plating::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.plating.move",
                "Plating document",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["side", "plating_id", "qty", "party_id"],
                        "properties": {
                            "side": { "type": "string" }, "plating_id": { "type": "string" },
                            "qty": { "type": "string" }, "party_id": { "type": "string" },
                            "price_minor": { "type": "string" }, "account_id": { "type": "string" },
                            "date": { "type": "string" }, "note": { "type": "string" },
                            "over_limit_ok": { "type": "boolean" }
                        }
                    }),
                    &[
                        "account_id",
                        "date",
                        "note",
                        "over_limit_ok",
                        "party_id",
                        "plating_id",
                        "price_minor",
                        "qty",
                        "side",
                    ],
                ),
            )
            .describe("Bills plating to a customer or records the plater's charge.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { plating::movement(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.plating.void",
                "Void a plating document",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" } } }), &["id"]),
            )
            .describe("Reverses the entry and marks the document void.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { plating::void(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.plating.history",
                "Plating documents",
                strict_schema(obj(), &[]),
            )
            .describe("The latest plating documents."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                plating::history(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.stone.save",
                "Save a stone kind",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["name"],
                        "properties": {
                            "id": { "type": "string" }, "name": { "type": "string" },
                            "name_en": { "type": "string" }, "cut": { "type": "string" },
                            "buy_minor": { "type": "string" }, "sell_minor": { "type": "string" },
                            "hidden": { "type": "boolean" }, "currency": { "type": "string" }
                        }
                    }),
                    &[
                        "buy_minor",
                        "cut",
                        "hidden",
                        "id",
                        "name",
                        "name_en",
                        "sell_minor",
                    ],
                ),
            )
            .describe("Adds or changes a stone kind and its prices per carat.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { stone::save(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.stone.list",
                "Stone kinds",
                strict_schema(obj(), &[]),
            )
            .describe("Stone kinds with the carats on hand."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                stone::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.stone.move",
                "Stone document",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["side", "stone_id", "carats"],
                        "properties": {
                            "side": { "type": "string" }, "stone_id": { "type": "string" },
                            "carats": { "type": "string" }, "party_id": { "type": "string" },
                            "price_minor": { "type": "string" }, "account_id": { "type": "string" },
                            "date": { "type": "string" }, "note": { "type": "string" },
                            "tag_id": { "type": "string" }, "count": { "type": "integer" },
                            "size": { "type": "string" }, "color": { "type": "string" },
                            "cut": { "type": "string" }, "weight_effect": { "type": "string" },
                            "setting_fee_minor": { "type": "string" },
                            "over_limit_ok": { "type": "boolean" }
                        }
                    }),
                    &[
                        "account_id",
                        "carats",
                        "date",
                        "note",
                        "over_limit_ok",
                        "party_id",
                        "price_minor",
                        "side",
                        "stone_id",
                        "tag_id",
                    ],
                ),
            )
            .describe("Buys, sells or uses loose stones and posts it to the books.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { stone::movement(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.stone.void",
                "Void a stone document",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" } } }), &["id"]),
            )
            .describe("Reverses the entry and marks the document void.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { stone::void(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.stone.history",
                "Stone documents",
                strict_schema(obj(), &[]),
            )
            .describe("The latest stone documents."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                stone::history(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.workshop.move",
                "Workshop document",
                Tier::Post,
                strict_schema(
                    json!({
                        "type": "object",
                        "required": ["side", "party_id", "weight", "purity"],
                        "properties": {
                            "side": { "type": "string" }, "party_id": { "type": "string" },
                            "weight": { "type": "string" }, "purity": { "type": "string" },
                            "wage_minor": { "type": "string" }, "account_id": { "type": "string" },
                            "date": { "type": "string" }, "note": { "type": "string" }
                        }
                    }),
                    &[
                        "account_id",
                        "date",
                        "note",
                        "party_id",
                        "purity",
                        "side",
                        "wage_minor",
                        "weight",
                        "group_id",
                        "kind_id",
                    ],
                ),
            )
            .describe("Gives metal to a craftsman or takes work back and posts it to the books.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { workshop::movement(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.document.void",
                "Void a gold document by its ledger entry",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" }, "reason": { "type": "string" } } }), &["id", "reason"]),
            )
            .describe("Voids the fixing, wholesale, intake or sale behind a ledger entry with a reversing entry.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { void_docs::by_entry(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.fixing.void",
                "Void a fixing",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" }, "reason": { "type": "string" } } }), &["id", "reason"]),
            )
            .describe("Posts a reversing entry and marks the document void; nothing is deleted.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { void_docs::fixing(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.wholesale.void",
                "Void a wholesale transaction",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" }, "reason": { "type": "string" } } }), &["id", "reason"]),
            )
            .describe("Posts a reversing entry and marks the document void; nothing is deleted.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { void_docs::wholesale(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.intake.void",
                "Void an intake",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" }, "reason": { "type": "string" } } }), &["id", "reason"]),
            )
            .describe("Posts a reversing entry and marks the document void; nothing is deleted.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { void_docs::intake(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.sale.void",
                "Void a gold sale",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" }, "reason": { "type": "string" } } }), &["id", "reason"]),
            )
            .describe("Posts a reversing entry and marks the document void; nothing is deleted.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { void_docs::sale(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.workshop.void",
                "Void a workshop document",
                Tier::Post,strict_schema(json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" } } }), &["id"]),
            )
            .describe("Reverses the entry and marks the document void.")
            .idempotent(),
            handler(|ctx: Ctx, input: Value| async move { workshop::void(&ctx, &input).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.workshop.list",
                "Workshop",
                strict_schema(obj(), &[]),
            )
            .describe("Metal held by each craftsman and the latest workshop documents."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                workshop::list(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.settings.get",
                "Gold settings",
                strict_schema(obj(), &[]),
            )
            .describe("Karats in use, default wage mode, deduction, rate source, display."),
            handler(|ctx: Ctx, _input: Value| async move {
                on(&ctx).await?;
                settings::get(&ctx).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_gold.settings.save",
                "Save gold settings",
                Tier::Post,
                strict_schema(
                    obj(),
                    &[
                        "default_deduction_pct",
                        "default_wage_mode",
                        "karats",
                        "made_goods",
                        "rate_source",
                        "ref_karat",
                        "scale_only_weight",
                        "show_customer_display",
                    ],
                ),
            )
            .describe("Saves the gold settings."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                settings::save(&ctx, &input).await
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_gold.box.status",
                "Cash-box status",
                strict_schema(stock::report_schema(), &["from", "to"]),
            )
            .describe("Money and gold on hand, party metal and the weight result of a period."),
            handler(|ctx: Ctx, input: Value| async move {
                on(&ctx).await?;
                box_status::status(&ctx, &input).await
            }),
        );
        for key in stock::REPORT_KEYS {
            let id = format!("sb_gold.report.{key}");
            sarbast_posting::strict::capability(
                r,
                CapabilityDescriptor::query(
                    &id,
                    &format!("Report {key}"),
                    strict_schema(
                        stock::report_schema(),
                        &["id", "from", "to", "purities", "unit", "band_bp", "as_of"],
                    ),
                )
                .describe("Gold report as a ReportResult."),
                handler(move |ctx: Ctx, input: Value| async move {
                    on(&ctx).await?;
                    stock::report(&ctx, key, &input).await
                }),
            );
        }
        Ok(())
    }
}
