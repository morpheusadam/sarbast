//! Cash and bank accounts, receipts, payments and transfers. Every money movement is posted
//! through `sarbast_posting::post`; voiding reverses the entry.

use std::collections::{HashMap, HashSet};

use sarbast_posting::errors::map_store;
use sarbast_posting::records::{self, INVOICE, PAYMENT};
use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post, reverse, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{FieldError, Result};
use uuid::Uuid;

use crate::common::*;
use crate::exchange;

/// The payment methods of the UI contract.
pub const METHODS: [&str; 5] = ["cash", "card", "transfer", "cheque", "other"];
/// `source_kind` of a payment saved with an idempotency key (the key is the `source_id`).
const SAVE_SOURCE: &str = "money.save";

fn party_required() -> sotun_types::Error {
    field_err(
        Code::Validation,
        "party_id",
        "party.required",
        "choose a party",
    )
}

fn amount_positive() -> sotun_types::Error {
    field_err(
        Code::Validation,
        "amount",
        "money.amount_positive",
        "the amount must be above zero",
    )
}

/// A required uuid input; missing or bad is `validation` at `k`.
pub fn need_uuid(v: &Value, k: &str) -> Result<Uuid> {
    in_uuid(v, k)
        .ok_or_else(|| field_err(Code::Validation, k, "validation", "a valid id is needed"))
}

/// A positive amount input at `amount_minor`.
pub fn need_amount(v: &Value) -> Result<i128> {
    in_minor(v, "amount_minor")
        .filter(|a| *a > 0)
        .ok_or_else(amount_positive)
}

/// `core.money.accounts`: cash and bank accounts with their ledger balance. Hidden ones are only
/// listed with `{all: true}`.
pub async fn accounts(ctx: &Ctx, input: &Value) -> Result<Value> {
    let all = input["all"].as_bool().unwrap_or(false);
    let rows = st::list_all(
        ctx,
        APP,
        "cash_account",
        (!all).then(|| json!({ "active": true })),
        &["code"],
    )
    .await?;
    let base = base_unit(ctx).await?;
    let mut units = Units::default();
    let mut out = Vec::with_capacity(rows.len());
    // a restricted shop role picks an account to take money into; what it holds is not theirs
    let restricted = sarbast_posting::shop_roles::restricted(ctx);
    let used = if restricted {
        crate::cash_accounts::Uses::default()
    } else {
        crate::cash_accounts::uses(ctx).await?
    };
    for r in &rows {
        let a = cash_acc_of(ctx, r, base, &mut units).await?;
        let (moves, expenses) = a
            .ledger
            .zip(a.unit_id)
            .and_then(|k| used.lines.get(&k))
            .copied()
            .unwrap_or_default();
        let balance = if restricted {
            0
        } else {
            acc_balance(ctx, &a).await?
        };
        out.push(json!({
            "id": a.id,
            "ledger_id": a.ledger,
            "code": st::str_of(r, "code").unwrap_or(""),
            "name": a.name,
            "kind": a.kind,
            "account_no": st::str_of(r, "account_no").unwrap_or(""),
            "branch": st::str_of(r, "branch").unwrap_or(""),
            "bank": st::str_of(r, "bank").unwrap_or(""),
            "open_date": st::str_of(r, "open_date").unwrap_or(""),
            "hide_in_vouchers": st::bool_of(r, "hide_in_vouchers"),
            "description": st::str_of(r, "description").unwrap_or(""),
            "unit": a.unit,
            "balance": money(&a.unit, balance),
            "active": r.get("active").and_then(Value::as_bool).unwrap_or(true),
            "class": st::str_of(r, "class").unwrap_or("asset"),
            "category": st::str_of(r, "category").unwrap_or(""),
            "counts": {
                "moves": moves,
                "payments": used.payments.get(&a.id).copied().unwrap_or(0),
                "expenses": expenses,
            },
        }));
    }
    Ok(Value::Array(out))
}

/// Names of every cash account by id.
pub(crate) async fn account_names(ctx: &Ctx) -> Result<HashMap<Uuid, String>> {
    let mut out = HashMap::new();
    for r in st::list_all(ctx, APP, "cash_account", None, &[]).await? {
        out.insert(
            st::id_of(&r)?,
            st::str_of(&r, "name").unwrap_or("").to_string(),
        );
    }
    Ok(out)
}

/// The frozen base amount of a payment row as a string, `None` when it was in the base currency.
fn base_of(r: &Record) -> Option<String> {
    let b = st::minor_of(r, "base_minor");
    (b > 0).then(|| b.to_string())
}

/// One receipt or payment as the list shows it, with its date and number to sort by.
pub(crate) async fn payment_row(
    ctx: &Ctx,
    r: &Record,
    names: &HashMap<Uuid, String>,
    accs: &HashMap<Uuid, String>,
    units: &mut Units,
) -> Result<(String, String, Value)> {
    let unit = match st::uuid_of(r, "unit") {
        Some(u) => units.code(ctx, u).await?,
        None => String::new(),
    };
    let pid = st::uuid_of(r, "party");
    let aid = st::uuid_of(r, "cash_account");
    let date = st::str_of(r, "date").unwrap_or("").to_string();
    let number = st::str_of(r, "number").unwrap_or("").to_string();
    let row = json!({
        "id": st::id_of(r)?,
        "number": number,
        "kind": st::str_of(r, "kind").unwrap_or("receipt"),
        "date": date,
        "party_id": pid,
        "party_name": pid.and_then(|p| names.get(&p)).cloned().unwrap_or_default(),
        "account_id": aid,
        "account_name": aid.and_then(|a| accs.get(&a)).cloned().unwrap_or_default(),
        "amount": money(&unit, st::minor_of(r, "amount_minor")),
        "base_minor": base_of(r),
        "rate": st::str_of(r, "rate").filter(|x| !x.is_empty()),
        "rate_source": st::str_of(r, "rate_source").filter(|x| !x.is_empty()),
        "rate_at": st::str_of(r, "rate_at").filter(|x| !x.is_empty()),
        "method": st::str_of(r, "method").unwrap_or("cash"),
        "reference": st::str_of(r, "reference").unwrap_or(""),
        "memo": st::str_of(r, "memo").unwrap_or(""),
        "destination_account": st::str_of(r, "destination_account").unwrap_or(""),
        "destination_name": st::str_of(r, "destination_name").unwrap_or(""),
        "status": st::str_of(r, "state").unwrap_or("draft"),
        "invoice_id": st::uuid_of(r, "invoice"),
        "settle_rate": st::str_of(r, "settle_rate").filter(|x| !x.is_empty()),
    });
    Ok((date, number, row))
}

/// One transfer between cash or bank accounts as the list shows it.
pub(crate) async fn transfer_row(
    ctx: &Ctx,
    r: &Record,
    accs: &HashMap<Uuid, String>,
    units: &mut Units,
) -> Result<(String, String, Value)> {
    let unit = match st::uuid_of(r, "unit") {
        Some(u) => units.code(ctx, u).await?,
        None => String::new(),
    };
    let from = st::uuid_of(r, "from_account");
    let to = st::uuid_of(r, "to_account");
    let name = |a: Option<Uuid>| a.and_then(|a| accs.get(&a)).cloned().unwrap_or_default();
    let date = st::str_of(r, "date").unwrap_or("").to_string();
    let number = st::str_of(r, "number").unwrap_or("").to_string();
    let mut row = json!({
        "id": st::id_of(r)?,
        "number": number,
        "kind": "transfer",
        "date": date,
        "party_id": null,
        "party_name": "",
        "account_id": from,
        "to_account_id": to,
        "account_name": format!("{} → {}", name(from), name(to)),
        "amount": money(&unit, st::minor_of(r, "amount_minor")),
        "method": "transfer",
        "reference": st::str_of(r, "memo").unwrap_or(""),
        "memo": st::str_of(r, "memo").unwrap_or(""),
        "status": st::str_of(r, "state").unwrap_or("draft"),
        "invoice_id": null,
    });
    let fee = st::minor_of(r, "fee_minor");
    if fee > 0 {
        row["fee_minor"] = json!(fee.to_string());
        row["fee_account_id"] = json!(st::uuid_of(r, "fee_account"));
    }
    if let Some(u) = st::uuid_of(r, "to_unit") {
        row["received"] = money(
            &units.code(ctx, u).await?,
            st::minor_of(r, "to_amount_minor"),
        );
    }
    Ok((date, number, row))
}

/// `core.money.list`: receipts, payments and transfers, newest first. Optional filters
/// `party_id` (transfers have no party, so they drop out) and `account_id`.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let party = in_uuid(input, "party_id");
    let account = in_uuid(input, "account_id");
    let mut f = serde_json::Map::new();
    if let Some(p) = party {
        f.insert("party".into(), json!(p.to_string()));
    }
    if let Some(a) = account {
        f.insert("cash_account".into(), json!(a.to_string()));
    }
    let mut pays = st::list_all(
        ctx,
        APP,
        "payment",
        (!f.is_empty()).then_some(Value::Object(f)),
        &["-date", "-number"],
    )
    .await?;
    // a restricted shop role sees money taken from customers, not what was paid for goods
    let restricted = sarbast_posting::shop_roles::restricted(ctx);
    if restricted {
        let suppliers: HashSet<Uuid> = st::list_all(
            ctx,
            "party",
            "party",
            Some(json!({ "kind": "supplier" })),
            &[],
        )
        .await?
        .iter()
        .filter_map(|r| st::id_of(r).ok())
        .collect();
        let returns: HashSet<Uuid> = st::list_all(
            ctx,
            "trade",
            "invoice",
            Some(json!({ "kind": "purchase_return" })),
            &[],
        )
        .await?
        .iter()
        .filter_map(|r| st::id_of(r).ok())
        .collect();
        pays.retain(|r| {
            st::str_of(r, "kind") == Some("receipt")
                && st::uuid_of(r, "party").is_none_or(|p| !suppliers.contains(&p))
                && st::uuid_of(r, "invoice").is_none_or(|i| !returns.contains(&i))
        });
    }
    let transfers = if party.is_some() || restricted {
        Vec::new()
    } else {
        let tf = account.map(|a| {
            json!({ "or": [
                { "from_account": a.to_string() },
                { "to_account": a.to_string() }
            ] })
        });
        st::list_all(ctx, APP, "transfer", tf, &["-date", "-number"]).await?
    };
    let accs = account_names(ctx).await?;
    let pids: Vec<Uuid> = pays
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let names = party_names(ctx, &pids).await?;
    let mut units = Units::default();
    let mut rows: Vec<(String, String, Value)> = Vec::new();
    for r in &pays {
        rows.push(payment_row(ctx, r, &names, &accs, &mut units).await?);
    }
    for r in &transfers {
        rows.push(transfer_row(ctx, r, &accs, &mut units).await?);
    }
    rows.sort_by(|a, b| (&b.0, &b.1).cmp(&(&a.0, &a.1)));
    Ok(Value::Array(rows.into_iter().map(|r| r.2).collect()))
}

/// Check an invoice a receipt or payment settles; returns it.
async fn check_invoice(
    ctx: &Ctx,
    id: Uuid,
    kind: &str,
    party: Uuid,
    unit_id: Uuid,
    base: Option<Uuid>,
    amount: i128,
) -> Result<Record> {
    // two receipts, or a receipt and an edit, of one invoice take turns
    sarbast_posting::sql::hold_rows(ctx, &[format!("invoice:{id}")]).await?;
    let inv = match records::get(ctx, &INVOICE, id).await {
        Ok(r) => r,
        Err(e) if is_code(&e, Code::NotFound) => {
            return Err(field_err(
                Code::NotFound,
                "invoice_id",
                "not_found",
                "the invoice does not exist",
            ));
        }
        Err(e) => return Err(e),
    };
    let state = st::str_of(&inv, "state").unwrap_or("");
    if state != "posted" {
        return Err(Code::BadTransition.with(
            "only a posted invoice can be settled",
            &[("from", state.to_string()), ("to", "paid".into())],
        ));
    }
    if st::uuid_of(&inv, "party") != Some(party) {
        return Err(field_err(
            Code::Validation,
            "invoice_id",
            "money.invoice_party",
            "the invoice belongs to another party",
        ));
    }
    let ik = st::str_of(&inv, "kind").unwrap_or("");
    let fits = if kind == "receipt" {
        matches!(ik, "sale" | "purchase_return")
    } else {
        matches!(ik, "purchase" | "sale_return")
    };
    if !fits {
        return Err(field_err(
            Code::Validation,
            "invoice_id",
            "money.invoice_kind",
            "a receipt settles a sale or a purchase return; a payment settles a purchase or a sale return",
        ));
    }
    if owed_unit(&inv, base) != Some(unit_id) {
        return Err(field_err(
            Code::Validation,
            "account_id",
            "money.unit_mismatch",
            "the account and the invoice use different units",
        ));
    }
    let (total, paid) = owed_fields(&inv);
    let open = st::minor_of(&inv, total) - st::minor_of(&inv, paid);
    if amount > open {
        let msg = format!("the invoice has only {open} open");
        return Err(Code::OverAllocation
            .error()
            .detail(msg.clone())
            .with_errors(vec![
                FieldError::new("amount", "over_allocation", msg),
                FieldError::new(
                    "/params/open",
                    Code::OverAllocation.as_str(),
                    open.to_string(),
                ),
            ]));
    }
    Ok(inv)
}

fn done(r: &Record) -> Result<Value> {
    Ok(json!({ "id": st::id_of(r)?, "number": st::str_of(r, "number").unwrap_or("") }))
}

/// The unit an invoice is owed in: its document currency when it says so, else the base unit.
pub(crate) fn owed_unit(inv: &Record, base: Option<Uuid>) -> Option<Uuid> {
    st::uuid_of(inv, "owed_unit")
        .or_else(|| st::uuid_of(inv, "unit"))
        .or(base)
}

/// The total and paid fields that hold what is owed.
pub(crate) fn owed_fields(inv: &Record) -> (&'static str, &'static str) {
    if st::uuid_of(inv, "owed_unit").is_some() {
        ("doc_total_minor", "paid_doc_minor")
    } else {
        ("total_minor", "paid_minor")
    }
}

/// The paid fields of an invoice after `delta` more was paid (never below zero). An invoice owed
/// in another currency keeps `paid_minor` as the same part of its base total, so every reader of
/// the base amounts stays right.
pub fn paid_after(inv: &Record, delta: i128) -> serde_json::Map<String, Value> {
    let (total_key, paid_key) = owed_fields(inv);
    let paid = (st::minor_of(inv, paid_key) + delta).max(0);
    let mut out = serde_json::Map::new();
    if paid_key == "paid_doc_minor" {
        let (doc, base) = (
            st::minor_of(inv, total_key),
            st::minor_of(inv, "total_minor"),
        );
        let part = match doc {
            0 => 0,
            _ if paid >= doc => base,
            _ => base * paid / doc,
        };
        out.insert("paid_minor".into(), st::minor_json(part));
    }
    out.insert(paid_key.into(), st::minor_json(paid));
    out
}

/// Add `delta` to what is paid of an invoice.
async fn bump_paid(ctx: &Ctx, invoice: Uuid, delta: i128) -> Result<()> {
    let inv = records::modify(ctx, &INVOICE, invoice, |cur| {
        st::rec(Value::Object(paid_after(cur, delta)))
    })
    .await?;
    // money paid back for a return leaves less to take off the plan of its sale
    if st::str_of(&inv, "kind") == Some("sale_return")
        && let Some(sale) = st::uuid_of(&inv, "return_of")
    {
        Box::pin(crate::instalments::rebalance(ctx, sale)).await?;
    }
    Ok(())
}

/// A restricted shop role takes money from customers for what was sold, and nothing else: no money
/// out, no supplier, no purchase return, no correcting of a saved document, and the invoice amount a
/// foreign receipt covers comes from the rate, not from what is typed.
pub(crate) async fn customer_money_only(ctx: &Ctx, input: &Value) -> Result<()> {
    if !sarbast_posting::shop_roles::restricted(ctx) {
        return Ok(());
    }
    let refused = |why: &str| Err(Code::Forbidden.with(why, &[]));
    if input.get("kind").is_some_and(|k| k != "receipt") {
        return refused("your role can take money, not pay it out");
    }
    if ["replaces", "settle_minor"]
        .iter()
        .any(|k| input.get(*k).is_some_and(|v| !v.is_null()))
    {
        return refused("your role cannot correct a saved receipt or set what it settles");
    }
    if let Some(party) = in_uuid(input, "party_id") {
        let party = st::get(ctx, "party", "party", party).await?;
        if st::str_of(&party, "kind") == Some("supplier") {
            return refused("your role takes money from customers only");
        }
    }
    let listed = input.get("invoice_ids").and_then(Value::as_array);
    let ids = listed
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str()?.parse::<Uuid>().ok())
        .chain(in_uuid(input, "invoice_id"));
    for id in ids {
        let invoice = st::get(ctx, "trade", "invoice", id).await?;
        if st::str_of(&invoice, "kind") != Some("sale") {
            return refused("your role takes money for sales only");
        }
    }
    Ok(())
}

/// `core.money.save`: record and post a receipt or a payment. A receipt is Dr cash / Cr
/// receivable (or payable); a payment the reverse. Settles `invoice_id` when given; method
/// `cheque` also files a cheque.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    customer_money_only(ctx, input).await?;
    save_with(ctx, input, true, true, None).await
}

/// `save` for a caller that already runs inside its own unit (the card terminal): the same work,
/// without the unit check, so its async frame stays as small as before.
pub async fn save_in_open_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    save_with_in_unit(ctx, input, true, true, None).await
}

/// A receipt for one instalment: of the amount received only `principal` settles the invoice;
/// the rest is interest or a late fee, charged to the party by the caller.
pub(crate) async fn save_instalment(ctx: &Ctx, input: &Value, principal: i128) -> Result<Value> {
    save_with(ctx, input, true, true, Some(principal)).await
}

/// A receipt or payment by a cheque that is already in the register (an endorsement). `held`:
/// the cheque sits in the cheques-on-hand account rather than in the box or bank.
pub(crate) async fn save_without_cheque(ctx: &Ctx, input: &Value, held: bool) -> Result<Value> {
    save_with(ctx, input, false, held, None).await
}

async fn save_with(
    ctx: &Ctx,
    input: &Value,
    file_cheque: bool,
    hold: bool,
    settle: Option<i128>,
) -> Result<Value> {
    // one transaction: the payment, its entry, the invoice's paid amount and the cheque commit
    // together or not at all, so a retry with the same key never finds a half-saved payment
    // Already inside a caller's unit (every such caller propagates the error with `?`, so the whole
    // unit rolls back): run in place. A nested savepoint would only deepen the call stack.
    if sotun_db::in_unit() {
        return boxed_save(ctx, input, file_cheque, hold, settle).await;
    }
    sotun_engine::unit(ctx, boxed_save(ctx, input, file_cheque, hold, settle)).await
}

/// The big payment future is built here and moved to the heap, so this frame is gone before it is
/// polled (a debug build keeps every temporary of a frame alive and the test stack is small).
#[inline(never)]
fn boxed_save<'a>(
    ctx: &'a Ctx,
    input: &'a Value,
    file_cheque: bool,
    hold: bool,
    settle: Option<i128>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value>> + Send + 'a>> {
    Box::pin(save_with_in_unit(ctx, input, file_cheque, hold, settle))
}

async fn save_with_in_unit(
    ctx: &Ctx,
    input: &Value,
    file_cheque: bool,
    hold: bool,
    settle: Option<i128>,
) -> Result<Value> {
    let kind = in_str(input, "kind").unwrap_or("");
    if kind != "receipt" && kind != "payment" {
        return Err(field_err(
            Code::Validation,
            "kind",
            "validation",
            "kind must be receipt or payment",
        ));
    }
    if let Some(key) = ctx.idempotency_key.as_deref()
        && let Some(r) = st::find_one(
            ctx,
            APP,
            "payment",
            json!({ "source_kind": SAVE_SOURCE, "source_id": key }),
        )
        .await?
    {
        return done(&r);
    }
    let shop = sarbast_posting::modules::edition_profile(ctx).await? == "inventory";
    // the shop takes the contact from the invoice, and may record money that settles no debt
    let party_id = match (in_uuid(input, "party_id"), in_uuid(input, "invoice_id")) {
        (None, Some(inv)) if shop => st::uuid_of(&records::get(ctx, &INVOICE, inv).await?, "party"),
        (p, _) => p,
    };
    let nameless = shop
        && in_uuid(input, "invoice_id").is_none()
        && in_str(input, "method") != Some("cheque")
        && !sarbast_posting::shop_roles::restricted(ctx);
    let party = match party_id {
        None if nameless => None,
        None => return Err(party_required()),
        Some(p) => match st::get(ctx, "party", "party", p).await {
            Ok(r) => Some(r),
            Err(e) if is_code(&e, Code::NotFound) => return Err(party_required()),
            Err(e) => return Err(e),
        },
    };
    // A cheque posts to its holding account, so no box has to be chosen when it is entered
    // (F58): without one it is kept against the default box, which only a later clearing uses.
    let cheque_default = hold && in_str(input, "method") == Some("cheque");
    let acc = match in_uuid(input, "account_id") {
        None if cheque_default => crate::common::default_cash_acc(ctx).await?,
        id => cash_acc(ctx, id, "account_id").await?,
    };
    let amount = in_minor(input, "amount_minor")
        .filter(|a| *a > 0)
        .ok_or_else(amount_positive)?;
    let date = in_date(ctx, input, "date").await?;
    let method = in_str(input, "method").unwrap_or("cash");
    if !METHODS.contains(&method) {
        return Err(field_err(
            Code::Validation,
            "method",
            "validation",
            "unknown payment method",
        ));
    }
    let cheque_due = match in_str(input, "cheque_due_date") {
        Some(d) => sarbast_posting::posting::check_date(d).map_err(|_| {
            field_err(
                Code::Validation,
                "cheque_due_date",
                "validation",
                "bad date",
            )
        })?,
        None => date.clone(),
    };
    let cheque_written =
        match in_str(input, "cheque_date") {
            Some(d) => Some(sarbast_posting::posting::check_date(d).map_err(|_| {
                field_err(Code::Validation, "cheque_date", "validation", "bad date")
            })?),
            None => None,
        };
    let value_date = match in_str(input, "value_date") {
        Some(d) => Some(
            sarbast_posting::posting::check_date(d)
                .map_err(|_| field_err(Code::Validation, "value_date", "validation", "bad date"))?,
        ),
        None => None,
    };
    let ledger = acc.ledger_or("account_id")?;
    let unit_id = acc.unit_or()?;
    let base = base_unit(ctx).await?;
    // a money changer buys the currency it receives and sells the currency it pays out
    let mut sided = input.clone();
    if sided.get("rate_side").is_none() {
        sided["rate_side"] = json!(if kind == "receipt" { "buy" } else { "sell" });
    }
    let frozen = crate::rates::resolve(ctx, &sided, unit_id, &acc.unit, base, amount).await?;
    let base_minor = frozen.base_minor;
    sarbast_posting::limits::check_amount(ctx, base_minor).await?;
    // A cheque waits in its own account until the bank collects or pays it; the box or bank
    // chosen here is where it lands then. Spending a received cheque takes it out of on-hand.
    let held = hold && method == "cheque";
    let posted_to = match (held, kind == "receipt" || !file_cheque) {
        (false, _) => ledger,
        (true, true) => crate::cheques::on_hand_account(ctx).await?,
        (true, false) => crate::cheques::payable_account(ctx).await?,
    };
    // paying a debt told in another unit: the party leg is that unit, through the clearing
    // account at the document rate (D7)
    // an invoice may be settled with money of another currency, when the caller says so
    let mut told = ["settle_unit", "settle_unit_id"]
        .iter()
        .any(|k| in_str(input, k).is_some());
    let on_invoice = in_uuid(input, "invoice_id");
    if shop
        && !told
        && let Some(id) = on_invoice
        && let Some(owed) = crate::shop_record::owed_in_other_unit(ctx, id, unit_id, base).await?
    {
        sided["settle_unit_id"] = json!(owed.to_string());
        told = true;
    }
    let mut cross_unit = if party_id.is_none()
        || (held && on_invoice.is_none())
        || (on_invoice.is_some() && !told)
    {
        None
    } else {
        let box_value = base_minor;
        exchange::settle_target(ctx, &sided, &date, &acc.unit, box_value, base).await?
    };
    // what a conversion leaves over (less than the smallest coin paid) is not left owing
    if shop
        && in_str(input, "settle_minor").is_none()
        && let Some(id) = on_invoice
        && let Some((_, _, s)) = &mut cross_unit
    {
        *s = crate::shop_record::snapped(ctx, id, *s, amount).await?;
    }
    // the shop keeps the rate of the owed currency, so that a correction starts from it
    let settle_rate = match (&cross_unit, shop) {
        (Some((u, code, _)), true) => {
            exchange::settle_rate(ctx, &sided, &date, *u, code, base).await?
        }
        _ => None,
    };
    let invoice = match on_invoice {
        Some(id) => {
            let (unit, s) = match &cross_unit {
                Some((u, _, s)) => (*u, *s),
                None => (unit_id, amount),
            };
            let s = settle.unwrap_or(s);
            let party = party_id.ok_or_else(party_required)?;
            Some(check_invoice(ctx, id, kind, party, unit, base, s).await?)
        }
        None => None,
    };
    let counter = match invoice.as_ref().and_then(|i| st::str_of(i, "kind")) {
        Some("purchase" | "purchase_return") => keys::AP,
        Some(_) => keys::AR,
        None => match party.as_ref().and_then(|p| st::str_of(p, "kind")) {
            Some("supplier") => keys::AP,
            Some("customer") => keys::AR,
            _ if kind == "receipt" => keys::AR,
            _ => keys::AP,
        },
    };
    let reference = in_str(input, "reference").unwrap_or("");
    let memo = in_str(input, "memo").unwrap_or("");

    let mut draft = st::rec(json!({
        "kind": kind,
        "date": date,
        "cash_account": acc.id.to_string(),
        "unit": unit_id.to_string(),
        "amount_minor": st::minor_json(amount),
        "method": method,
    }));
    if let Some(p) = party_id {
        draft.insert("party".into(), json!(p.to_string()));
    }
    // the foreign amount's frozen facts: base equivalent, rate, where it came from and when
    if frozen.source != "base" {
        draft.insert("base_minor".into(), st::minor_json(base_minor));
        draft.insert("rate_source".into(), json!(frozen.source));
        draft.insert("rate_at".into(), json!(frozen.at));
        if let Some(r) = frozen.rate {
            draft.insert("rate".into(), json!(r.normalize().to_string()));
        }
    }
    if !reference.is_empty() {
        draft.insert("reference".into(), json!(reference));
    }
    if !memo.is_empty() {
        draft.insert("memo".into(), json!(memo));
    }
    // F49: an optional third-party destination account (a payment made into someone else's
    // account on the party's behalf); informational, the ledger legs stay on the party
    for k in ["destination_account", "destination_name"] {
        if let Some(v) = in_str(input, k).filter(|v| !v.trim().is_empty()) {
            draft.insert(k.into(), json!(v.trim()));
        }
    }
    if let Some(inv) = &invoice {
        draft.insert("invoice".into(), json!(st::id_of(inv)?.to_string()));
        if let Some((_, _, s)) = &cross_unit {
            draft.insert("settled_minor".into(), st::minor_json(*s));
        }
        if let Some(r) = &settle_rate {
            draft.insert("settle_rate".into(), json!(r));
        }
    }
    if let Some(key) = ctx.idempotency_key.as_deref() {
        draft.insert("source_kind".into(), json!(SAVE_SOURCE));
        draft.insert("source_id".into(), json!(key));
    }
    let rec = records::create(ctx, &PAYMENT, draft)
        .await
        .map_err(map_store)?;
    let id = st::id_of(&rec)?;

    // only an import sends `number` (no capability takes it): the number the other program gave
    let number = match in_str(input, "number") {
        Some(n) => Ok(n.to_string()),
        None => next_number(ctx, kind).await,
    };
    let number = match number {
        Ok(n) => n,
        Err(e) => {
            discard(ctx, "payment", &rec).await;
            return Err(e);
        }
    };
    let cash = LineDraft::dr(AccountRef::Id(posted_to), &acc.unit, amount).with_base(base_minor);
    // nobody's debt: the money is other income, or a general expense
    let across = match party_id {
        Some(_) => AccountRef::key(counter),
        None => {
            let side = if kind == "receipt" {
                "income"
            } else {
                "expense"
            };
            AccountRef::Id(Box::pin(crate::expense::general_account(ctx, side)).await?)
        }
    };
    let mut other = LineDraft::cr(across.clone(), &acc.unit, amount).with_base(base_minor);
    let mut other_dr = LineDraft::dr(across, &acc.unit, amount).with_base(base_minor);
    if let Some(p) = party_id {
        other = other.party(p);
        other_dr = other_dr.party(p);
    }
    if let Some(d) = &value_date {
        other = other.value_date(d);
        other_dr = other_dr.value_date(d);
    }
    let base_code = match base {
        Some(u) => Units::default().code(ctx, u).await?,
        None => String::new(),
    };
    // a foreign balance settled in its own currency leaves at the value it was booked at too
    let settled = cross_unit.clone().or_else(|| {
        let foreign = base.is_some() && Some(unit_id) != base;
        foreign.then(|| (unit_id, acc.unit.clone(), amount))
    });
    let lines = if let (Some((su, sc, s)), Some(party)) = (&settled, party_id) {
        let cross = exchange::Cross {
            receipt: kind == "receipt",
            party,
            counter: match (&cross_unit, kind) {
                (None, _) => counter,
                _ if invoice.is_some() => counter,
                (_, "receipt") => keys::AR,
                _ => keys::AP,
            },
            box_code: &acc.unit,
            amount,
            value: base_minor,
            s_unit: *su,
            s_code: sc,
            s: *s,
            base_code: &base_code,
            value_date: value_date.as_deref(),
        };
        let mut v = if kind == "receipt" {
            vec![cash]
        } else if posted_to != ledger {
            // an own cheque: nothing left the box yet
            vec![LineDraft::cr(AccountRef::Id(posted_to), &acc.unit, amount).with_base(base_minor)]
        } else {
            exchange::relieve(
                ctx, ledger, unit_id, &acc.unit, amount, base_minor, base, &base_code,
            )
            .await?
        };
        v.extend(exchange::settle_across(ctx, cross).await?);
        v
    } else if kind == "receipt" {
        vec![cash, other]
    } else if party_id.is_none() {
        let mut v = vec![other_dr];
        v.extend(
            Box::pin(exchange::relieve(
                ctx, ledger, unit_id, &acc.unit, amount, base_minor, base, &base_code,
            ))
            .await?,
        );
        v
    } else {
        vec![
            other_dr,
            LineDraft::cr(AccountRef::Id(posted_to), &acc.unit, amount).with_base(base_minor),
        ]
    };
    let entry_memo = if memo.is_empty() {
        format!("{kind} {number}")
    } else {
        memo.to_string()
    };
    let entry = match post(
        ctx,
        EntryDraft {
            date: date.clone(),
            memo: entry_memo,
            source_kind: "money.payment".into(),
            source_id: id.to_string(),
            purpose: kind.into(),
            number: Some(number.clone()),
            lines,
            rate: frozen.doc_rate(&acc.unit),
        },
    )
    .await
    {
        Ok(e) => e,
        Err(e) => {
            discard(ctx, "payment", &rec).await;
            return Err(e);
        }
    };
    records::update(
        ctx,
        &PAYMENT,
        id,
        st::version_of(&rec),
        st::rec(json!({
            "number": number,
            "state": sarbast_posting::posting::doc_state(&entry),
            "journal_entry": entry.id.to_string(),
        })),
    )
    .await?;
    if let Some(inv) = &invoice {
        let told = cross_unit.as_ref().map_or(amount, |c| c.2);
        bump_paid(ctx, st::id_of(inv)?, settle.unwrap_or(told)).await?;
    }
    // a later part of one cheque split over several invoices: the first part filed it
    if file_cheque && method == "cheque" && input["cheque_part"] != json!(true) {
        let (direction, status) = if kind == "receipt" {
            ("received", "on_hand")
        } else {
            ("issued", "issued")
        };
        let cheque_no = in_str(input, "cheque_number")
            .or((!reference.is_empty()).then_some(reference))
            .unwrap_or(&number);
        let mut c = st::rec(json!({
            "number": cheque_no,
            "party": party_id.map(|p| p.to_string()),
            "amount_minor": st::minor_json(amount),
            "unit": unit_id.to_string(),
            "due_date": cheque_due,
            "received_date": date,
            "direction": direction,
            "status": status,
            "payment": id.to_string(),
        }));
        if let Some(b) = in_str(input, "cheque_bank") {
            c.insert("bank".into(), json!(b));
        }
        if let Some(w) = cheque_written {
            c.insert("written_date".into(), json!(w));
        }
        if let Some(n) = in_str(input, "cheque_note") {
            c.insert("note".into(), json!(n));
        }
        if held {
            c.insert("held".into(), json!(true));
            c.insert("base_minor".into(), st::minor_json(base_minor));
        }
        records::create(ctx, &CHEQUE, c).await.map_err(map_store)?;
    }
    Ok(json!({ "id": id, "number": number }))
}

/// `sb_money.payment.void`: reverse a posted receipt or payment and give the amount back to
/// its invoice. One sum split over several invoices is taken back as a whole.
pub async fn void(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::limits::check_reversal(ctx).await?;
    void_some(ctx, input, true).await
}

/// Only this part of a split sum: a cancelled invoice takes back what was paid on it, no more.
pub async fn void_part(ctx: &Ctx, input: &Value) -> Result<Value> {
    void_some(ctx, input, false).await
}

async fn void_some(ctx: &Ctx, input: &Value, whole: bool) -> Result<Value> {
    let id = need_uuid(input, "id")?;
    let date = in_date(ctx, input, "date").await?;
    // a cheque keeps its own life: voiding only the money would leave it still due
    let parts = crate::shop_record::siblings(ctx, id).await?;
    let cheques = st::list_all(ctx, APP, "cheque", None, &["number"]).await?;
    if cheques.iter().any(|c| {
        ["payment", "endorse_payment"]
            .iter()
            .any(|k| st::uuid_of(c, k).is_some_and(|p| parts.contains(&p)))
            && !matches!(st::str_of(c, "status"), Some("bounced" | "returned"))
    }) {
        return Err(Code::BadTransition.with(
            "this document holds a cheque; mark the cheque as bounced instead",
            &[("from", "cheque".into()), ("to", "void".into())],
        ));
    }
    let reason = input
        .get("reason")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    void_payment(ctx, id, &date, reason).await?;
    if whole {
        for p in parts.into_iter().filter(|p| *p != id) {
            if is_live(ctx, p).await? {
                void_payment(ctx, p, &date, reason).await?;
            }
        }
    }
    Ok(json!({ "ok": true }))
}

/// Still in the books: not voided yet.
pub(crate) async fn is_live(ctx: &Ctx, id: Uuid) -> Result<bool> {
    let r = records::get(ctx, &PAYMENT, id).await?;
    Ok(matches!(
        st::str_of(&r, "state"),
        Some("posted" | "pending")
    ))
}

/// Void one posted payment (also used when a cheque bounces).
pub async fn void_payment(ctx: &Ctx, id: Uuid, date: &str, reason: Option<&str>) -> Result<()> {
    // reverse the entry, mark it void and give the invoice its amount back as one unit
    if sotun_db::in_unit() {
        return boxed_void(ctx, id, date, reason).await;
    }
    sotun_engine::unit(ctx, boxed_void(ctx, id, date, reason)).await
}

#[inline(never)]
fn boxed_void<'a>(
    ctx: &'a Ctx,
    id: Uuid,
    date: &'a str,
    reason: Option<&'a str>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<()>> + Send + 'a>> {
    Box::pin(void_payment_in_unit(ctx, id, date, reason))
}

async fn void_payment_in_unit(ctx: &Ctx, id: Uuid, date: &str, reason: Option<&str>) -> Result<()> {
    let mut r = records::get(ctx, &PAYMENT, id).await?;
    // a void and an edit of the invoice take turns; an edit that went first has moved the
    // payment to the new version, which is then the one to hold
    let mut held = None;
    while let Some(inv) = st::uuid_of(&r, "invoice")
        && held != Some(inv)
    {
        sarbast_posting::sql::hold_rows(ctx, &[format!("invoice:{inv}")]).await?;
        held = Some(inv);
        r = records::get(ctx, &PAYMENT, id).await?;
    }
    let state = st::str_of(&r, "state").unwrap_or("");
    if !matches!(state, "posted" | "pending") {
        return Err(Code::BadTransition.with(
            "only a posted payment can be voided",
            &[("from", state.to_string()), ("to", "void".into())],
        ));
    }
    crate::instalments::guard_void(ctx, id).await?;
    if let Some(e) = st::uuid_of(&r, "journal_entry") {
        let memo = match reason {
            Some(r) => format!("void: {r}"),
            None => "void".to_string(),
        };
        reverse(ctx, e, date, Some(&memo)).await?;
    }
    records::update(
        ctx,
        &PAYMENT,
        id,
        st::version_of(&r),
        st::rec(json!({ "state": "void" })),
    )
    .await?;
    // an instalment receipt also carried interest or a fee: take that back and reopen the line
    let principal = crate::instalments::reopen(ctx, id, date).await?;
    if let Some(inv) = st::uuid_of(&r, "invoice") {
        let settled = principal
            .or_else(|| Some(st::minor_of(&r, "settled_minor")).filter(|s| *s > 0))
            .unwrap_or_else(|| st::minor_of(&r, "amount_minor"));
        bump_paid(ctx, inv, -settled).await?;
        // a reopened line may take what a return could not reach before
        if principal.is_some() {
            Box::pin(crate::instalments::rebalance(ctx, inv)).await?;
        }
    }
    Ok(())
}

/// `sb_money.transfer.save`: move money between two cash or bank accounts (Dr to / Cr from).
/// Different units are a currency exchange and need `to_amount_minor`.
pub async fn transfer_save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let from = cash_acc(ctx, in_uuid(input, "from_account_id"), "from_account_id").await?;
    let to = cash_acc(ctx, in_uuid(input, "to_account_id"), "to_account_id").await?;
    let amount = need_amount(input)?;
    let date = in_date(ctx, input, "date").await?;
    // correcting a transfer: the old one is reversed in the same unit of work
    if let Some(old) = in_uuid(input, "replaces") {
        let r = records::get(ctx, &TRANSFER, old).await?;
        let day = sarbast_posting::reversal_day(ctx, st::str_of(&r, "date").unwrap_or("")).await?;
        transfer_void(ctx, &json!({ "id": old.to_string(), "date": day })).await?;
    }
    let fl = from.ledger_or("from_account_id")?;
    let tl = to.ledger_or("to_account_id")?;
    // One chart account may carry two units; it is the same money only when the unit matches too.
    if from.id == to.id || (fl == tl && from.unit_id == to.unit_id) {
        return Err(field_err(
            Code::Validation,
            "to_account_id",
            "money.same_account",
            "choose two different accounts",
        ));
    }
    let (fu, tu) = (from.unit_or()?, to.unit_or()?);
    let base = base_unit(ctx).await?;
    let to_amount = if fu == tu {
        None
    } else {
        match in_minor(input, "to_amount_minor").filter(|v| *v > 0) {
            Some(v) => Some(v),
            None => {
                return Err(field_err(
                    Code::Validation,
                    "to_amount_minor",
                    "money.to_amount_required",
                    "give the amount received",
                ));
            }
        }
    };
    let memo = in_str(input, "memo").unwrap_or("");
    let mut draft = st::rec(json!({
        "date": date,
        "from_account": from.id.to_string(),
        "to_account": to.id.to_string(),
        "unit": fu.to_string(),
        "amount_minor": st::minor_json(amount),
    }));
    if !memo.is_empty() {
        draft.insert("memo".into(), json!(memo));
    }
    if let Some(v) = to_amount {
        draft.insert("to_unit".into(), json!(tu.to_string()));
        draft.insert("to_amount_minor".into(), st::minor_json(v));
    }
    let fee = in_minor(input, "fee_minor").filter(|v| *v > 0).unwrap_or(0);
    if fee > 0 && (to_amount.is_some() || base != Some(fu)) {
        return Err(field_err(
            Code::Validation,
            "fee_minor",
            "money.fee_base_only",
            "a fee is only taken on a transfer in the base currency",
        ));
    }
    let mut transfer_rate = None;
    let mut fee_to = None;
    let lines = match to_amount {
        None => {
            let fz = crate::rates::resolve(ctx, input, fu, &from.unit, base, amount).await?;
            transfer_rate = fz.doc_rate(&from.unit);
            let mut base_minor = fz.base_minor;
            // the same foreign unit moving between two boxes carries its cost, not today's value
            if base != Some(fu)
                && fu == tu
                && let Some(c) = exchange::cost_of(ctx, fl, fu, amount, base_minor).await?
            {
                base_minor = c;
            }
            sarbast_posting::limits::check_amount(ctx, base_minor).await?;
            let mut lines = vec![
                LineDraft::dr(AccountRef::Id(tl), &to.unit, amount).with_base(base_minor),
                LineDraft::cr(AccountRef::Id(fl), &from.unit, amount).with_base(base_minor),
            ];
            if fee > 0 {
                let fee_acc = match in_uuid(input, "fee_account_id") {
                    Some(id) => {
                        let a = st::get(ctx, "ledger", "account", id).await?;
                        if st::str_of(&a, "type") != Some("expense") {
                            return Err(field_err(
                                Code::Validation,
                                "fee_account_id",
                                "validation",
                                "the fee goes to an expense account",
                            ));
                        }
                        id
                    }
                    None => crate::expense::general_account(ctx, "expense").await?,
                };
                fee_to = Some(fee_acc);
                lines.push(LineDraft::dr(AccountRef::Id(fee_acc), &from.unit, fee).with_base(fee));
                lines.push(LineDraft::cr(AccountRef::Id(fl), &from.unit, fee).with_base(fee));
            }
            lines
        }
        Some(received) => {
            let base_code = match base {
                Some(u) => Units::default().code(ctx, u).await?,
                None => String::new(),
            };
            exchange::lines(
                ctx,
                exchange::Leg {
                    account: fl,
                    unit: fu,
                    code: &from.unit,
                    amount,
                },
                exchange::Leg {
                    account: tl,
                    unit: tu,
                    code: &to.unit,
                    amount: received,
                },
                base,
                &base_code,
                in_minor(input, "base_minor"),
            )
            .await?
        }
    };
    if let Some(a) = fee_to {
        draft.insert("fee_minor".into(), st::minor_json(fee));
        draft.insert("fee_account".into(), json!(a.to_string()));
    }
    let rec = records::create(ctx, &TRANSFER, draft)
        .await
        .map_err(map_store)?;
    let id = st::id_of(&rec)?;
    let number = match next_number(ctx, "transfer").await {
        Ok(n) => n,
        Err(e) => {
            discard(ctx, "transfer", &rec).await;
            return Err(e);
        }
    };
    let entry = match post(
        ctx,
        EntryDraft {
            date,
            memo: if memo.is_empty() {
                format!("transfer {number}")
            } else {
                memo.to_string()
            },
            source_kind: "money.transfer".into(),
            source_id: id.to_string(),
            purpose: "transfer".into(),
            number: Some(number.clone()),
            lines,
            rate: transfer_rate,
        },
    )
    .await
    {
        Ok(e) => e,
        Err(e) => {
            discard(ctx, "transfer", &rec).await;
            return Err(e);
        }
    };
    records::update(
        ctx,
        &TRANSFER,
        id,
        st::version_of(&rec),
        st::rec(json!({
            "number": number,
            "state": sarbast_posting::posting::doc_state(&entry),
            "journal_entry": entry.id.to_string(),
        })),
    )
    .await?;
    Ok(json!({ "id": id, "number": number }))
}

/// `sb_money.transfer.void`: reverse a posted transfer.
pub async fn transfer_void(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::limits::check_reversal(ctx).await?;
    let id = need_uuid(input, "id")?;
    let date = in_date(ctx, input, "date").await?;
    let r = records::get(ctx, &TRANSFER, id).await?;
    let state = st::str_of(&r, "state").unwrap_or("");
    if !matches!(state, "posted" | "pending") {
        return Err(Code::BadTransition.with(
            "only a posted transfer can be voided",
            &[("from", state.to_string()), ("to", "void".into())],
        ));
    }
    if let Some(e) = st::uuid_of(&r, "journal_entry") {
        let memo = sarbast_posting::strict::void_memo("transfer", st::str_of(&r, "number"), input);
        reverse(ctx, e, &date, Some(&memo)).await?;
    }
    records::update(
        ctx,
        &TRANSFER,
        id,
        st::version_of(&r),
        st::rec(json!({ "state": "void" })),
    )
    .await?;
    Ok(json!({ "ok": true }))
}
