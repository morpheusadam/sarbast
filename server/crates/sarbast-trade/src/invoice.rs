//! Sales and purchase invoices (and their returns): save as draft or posted, list, read, void.
//!
//! A posted invoice moves stock through `sarbast_stock::moves` (source `trade.invoice`, one move per
//! line, `source_id = <invoice id>:<seq>`) and posts one journal entry through
//! `sarbast_posting::post` (source `trade.invoice`, `source_id = <invoice id>`, purpose = kind).
//! Voiding a posted invoice reverses both. See `docs/decisions/trade.md`.

use std::collections::{BTreeMap, HashMap};

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_party::util::{
    base_unit_code, date_part, dec_input, dec_of, dec_str, money, next_code,
};
use sarbast_posting::errors::params_of;
use sarbast_posting::records::{self, INVOICE, INVOICE_LINE};
use sarbast_posting::tax::{line_tax_checked, tax_rate};
use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, Mode, keys, numbering, st};
use sarbast_stock::item::{on_hand, on_hand_in, tracked, ui_unit};
use sarbast_stock::moves::{self, Move};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, FieldError, Result};
use uuid::Uuid;

mod returns;

/// The YAML app that holds the invoice models.
pub const APP: &str = "trade";
/// `source_kind` of the stock moves and the journal entry of a posted invoice.
pub const SOURCE: &str = "trade.invoice";
/// `source_kind` of the stock moves that undo a voided (or failed) invoice.
pub const VOID_SOURCE: &str = "trade.invoice.void";
/// Code of the party that stands for unnamed customers.
pub const WALK_IN: &str = "WALKIN";
/// The invoice kinds.
pub const KINDS: [&str; 4] = ["sale", "purchase", "sale_return", "purchase_return"];
/// Upper bound of a unit price or discount in minor units.
const MAX_MINOR: i128 = 1_000_000_000_000_000;

/// True for the kinds that take stock out (sale, purchase return).
fn issues_stock(kind: &str) -> bool {
    kind == "sale" || kind == "purchase_return"
}

pub(crate) fn field_err(code: Code, path: &str, issue: &str, msg: &str) -> Error {
    code.error()
        .detail(msg.to_string())
        .with_errors(vec![FieldError::new(path, issue, msg)])
}

pub(crate) fn is_code(e: &Error, c: Code) -> bool {
    e.code.as_str() == c.as_str()
}

pub(crate) fn in_str<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub(crate) fn in_uuid(v: &Value, k: &str) -> Option<Uuid> {
    in_str(v, k).and_then(|s| Uuid::parse_str(s).ok())
}

/// A minor-unit amount of a line: `Ok(None)` when absent or blank, `Err(())` when malformed or
/// outside `0..=MAX_MINOR`.
fn line_minor(v: &Value, k: &str) -> std::result::Result<Option<i128>, ()> {
    let n = match v.get(k) {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => return Ok(None),
        Some(Value::String(s)) => s.trim().parse::<i128>().map_err(|_| ())?,
        Some(Value::Number(n)) => n.as_i64().map(i128::from).ok_or(())?,
        Some(_) => return Err(()),
    };
    if (0..=MAX_MINOR).contains(&n) {
        Ok(Some(n))
    } else {
        Err(())
    }
}

/// The base unit of the books (`setup.company.base_unit`), if setup has set one.
pub(crate) async fn base_unit(ctx: &Ctx) -> Result<Option<Uuid>> {
    Ok(st::list(ctx, "setup", "company", None, &[], 1)
        .await?
        .first()
        .and_then(|c| st::uuid_of(c, "base_unit")))
}

/// Names (and `uom` for items) of records by id, read once per call.
pub(crate) async fn by_id(
    ctx: &Ctx,
    app: &str,
    model: &str,
    ids: &[Uuid],
) -> Result<HashMap<Uuid, Record>> {
    Ok(st::by_ids(ctx, app, model, ids)
        .await?
        .into_iter()
        .filter_map(|r| st::id_of(&r).ok().map(|id| (id, r)))
        .collect())
}

fn name_of(m: &HashMap<Uuid, Record>, id: Option<Uuid>) -> String {
    id.and_then(|i| m.get(&i))
        .and_then(|r| st::str_of(r, "name"))
        .unwrap_or("")
        .to_string()
}

/// Drop an invoice whose lines or posting failed (best effort; the number stays used).
async fn discard(ctx: &Ctx, id: Uuid) {
    let Ok(cur) = st::get(ctx, APP, "invoice", id).await else {
        return;
    };
    let Ok(store) = st::store(ctx) else { return };
    let _ = store
        .delete(
            &ctx.principal,
            &st::model(APP, "invoice"),
            id,
            st::version_of(&cur),
            &st::access(ctx, &[]),
        )
        .await;
}

/// One checked line of a draft.
pub(crate) struct Line {
    /// None = a line told in words only (delivery, a one-off job): no stock behind it.
    item: Option<Uuid>,
    name: String,
    /// What was typed for an item instead of its own name; kept for the paper.
    told: Option<String>,
    tracked: bool,
    qty: Decimal,
    price: i128,
    discount: i128,
    total: i128,
    tax: i128,
    /// When this line is to be settled (TP-042); none = the invoice due date.
    settle: Option<String>,
    /// Who sold this line (TP-072): a party of the kind `employee`.
    seller: Option<Uuid>,
    /// Where the goods leave or arrive; none = the warehouse of the invoice.
    warehouse: Option<Uuid>,
    /// VAT percent of this line.
    tax_rate: Decimal,
    /// The share of the whole-invoice discount inside `discount`.
    spread: i128,
    /// Sold by the pack: its name, size and price. `qty` and `price` stay per single unit.
    pack: Option<Pack>,
    /// The same line in the document currency, when the invoice is owed in it.
    doc: Option<DocLine>,
    /// On a line of a return: the `seq` of the invoice line it gives back.
    return_seq: Option<i64>,
}

struct Pack {
    label: String,
    size: Decimal,
    price: i128,
}

/// Amounts of a line in minor units of the document currency.
struct DocLine {
    price: i128,
    discount: i128,
    total: i128,
}

/// A checked `InvoiceDraft`.
pub(crate) struct Draft {
    pub(crate) kind: String,
    pub(crate) party: Uuid,
    pub(crate) date: String,
    due_date: Option<String>,
    notes: Option<String>,
    /// A document number typed by the user instead of the series (TP-260).
    pub(crate) manual_number: Option<String>,
    pub(crate) post: bool,
    /// Money side agreed, goods not handed over yet (TP-040).
    delivery_pending: bool,
    /// The invoice a return takes back, when it names one.
    return_of: Option<Uuid>,
    /// The older version this one replaces.
    replaces: Option<Uuid>,
    lines: Vec<Line>,
    subtotal: i128,
    discount: i128,
    tax: i128,
    /// What the party owes: lines less discounts, plus tax.
    pub(crate) total: i128,
    /// The discount given on the whole invoice, already spread over the lines.
    spread: i128,
    /// Where goods move unless a line says otherwise; none = the main warehouse.
    warehouse: Option<Uuid>,
    /// Club points spent as a discount on this sale (already spread over the line discounts).
    club_redeem: i128,
    /// The share of that club discount taken from each line, in line order.
    club_takes: Vec<i128>,
    /// The document currency and frozen rate, when the invoice is told in a foreign currency.
    pub(crate) doc: Option<DocCur>,
    /// Comes from another program (see [`take_over`]): a free invoice is allowed.
    taken_over: bool,
    /// Freight, duty and the like of a purchase: part of what the goods cost.
    extra: Option<crate::extra::Extra>,
}

/// The currency a document is told in when it is not the base one: the rate is frozen on the
/// invoice head and the journal entry; every amount of the books stays in the base unit.
pub(crate) struct DocCur {
    pub(crate) unit: Uuid,
    rate: sarbast_posting::DocRate,
    /// The invoice total in minor units of the document currency.
    pub(crate) total_minor: i128,
    /// Set when the party owes the document currency itself, not its base value.
    pub(crate) owed: Option<Owed>,
}

/// The parts of an owed total, in minor units of the document currency.
pub(crate) struct Owed {
    subtotal: i128,
    discount: i128,
    tax: i128,
}

impl DocCur {
    pub(crate) fn rate_text(&self) -> &str {
        &self.rate.rate
    }
}

/// Hold the invoice until the unit ends: an edit, a void, a conversion and a receipt of one
/// invoice take turns. Read it only after this.
pub(crate) async fn hold(ctx: &Ctx, id: Uuid) -> Result<()> {
    sarbast_posting::sql::hold_rows(ctx, &[format!("invoice:{id}")]).await
}

impl Draft {
    /// The items on the lines.
    pub(crate) fn items(&self) -> impl Iterator<Item = Uuid> + '_ {
        self.lines.iter().filter_map(|l| l.item)
    }

    /// More owed in the document currency, on top of the lines: added to the document total and,
    /// at the invoice's rate, to the base one. Returns the base amount.
    pub(crate) async fn add_owed(&mut self, ctx: &Ctx, typed: i128) -> Result<i128> {
        let c = self.doc.as_mut().ok_or_else(Error::internal)?;
        let us = sarbast_money::rates::scale_of(ctx, c.unit).await?;
        let base = base_unit(ctx).await?.ok_or_else(Error::internal)?;
        let bs = sarbast_money::rates::scale_of(ctx, base).await?;
        let rate: Decimal = c.rate.rate.parse().map_err(|_| Error::internal())?;
        let v = sarbast_money::rates::convert(typed, us, rate, bs).ok_or_else(Error::internal)?;
        c.total_minor += typed;
        self.total += v;
        Ok(v)
    }
}

/// Turn a draft priced in its document currency into base amounts at the frozen rate, keeping
/// the document amounts beside them. The base total is the sum of the converted lines.
async fn owe_in_doc(ctx: &Ctx, d: &mut Draft, mut c: DocCur) -> Result<DocCur> {
    let us = sarbast_money::rates::scale_of(ctx, c.unit).await?;
    let base = base_unit(ctx).await?.ok_or_else(Error::internal)?;
    let bs = sarbast_money::rates::scale_of(ctx, base).await?;
    let rate: Decimal = c.rate.rate.parse().map_err(|_| Error::internal())?;
    let to = |v: i128| {
        if v == 0 {
            return Ok(0);
        }
        sarbast_money::rates::convert(v, us, rate, bs).ok_or_else(|| {
            field_err(
                Code::Validation,
                "doc_unit",
                "validation",
                "the amount is too large",
            )
        })
    };
    c.total_minor = d.total;
    c.owed = Some(Owed {
        subtotal: d.subtotal,
        discount: d.discount,
        tax: d.tax,
    });
    for l in &mut d.lines {
        l.doc = Some(DocLine {
            price: l.price,
            discount: l.discount,
            total: l.total,
        });
        l.price = to(l.price)?;
        l.discount = to(l.discount)?;
        l.total = to(l.total)?;
        l.tax = to(l.tax)?;
    }
    d.discount = d.lines.iter().map(|l| l.discount).sum();
    d.subtotal = d.lines.iter().map(|l| l.total + l.discount).sum();
    d.tax = d.lines.iter().map(|l| l.tax).sum();
    d.total = d.subtotal - d.discount + d.tax;
    Ok(c)
}

/// Cut `amount` over `parts` in proportion to their size; the running total is what gets
/// rounded, so the shares always add up.
fn spread_over(amount: i128, parts: &[i128]) -> Vec<i128> {
    let whole: i128 = parts.iter().sum();
    let (mut seen, mut given) = (0i128, 0i128);
    parts
        .iter()
        .map(|p| {
            seen += p;
            let upto = if whole > 0 { amount * seen / whole } else { 0 };
            let share = upto - given;
            given = upto;
            share
        })
        .collect()
}

/// What a line is told apart by on a return: its item, else its words.
fn line_key(item: Option<Uuid>, words: &str) -> String {
    item.map_or_else(|| format!("text:{}", words.trim()), |i| i.to_string())
}

fn key_of(l: &Record) -> String {
    line_key(
        st::uuid_of(l, "item"),
        st::str_of(l, "description").unwrap_or(""),
    )
}

/// The one party that stands for customers nobody names; made on first use. It never carries a
/// balance: a document in its name must be settled when it is posted.
pub async fn walk_in(ctx: &Ctx) -> Result<Uuid> {
    let find = || st::find_one(ctx, "party", "party", json!({ "code": WALK_IN }));
    if let Some(p) = find().await? {
        return st::id_of(&p);
    }
    let name =
        sarbast_money::common::system_name(ctx, "walk_in_customer", "Walk-in customer").await;
    let r = st::rec(json!({ "code": WALK_IN, "name": name, "kind": "customer", "active": true }));
    match st::create(ctx, "party", "party", &r, &[]).await {
        Ok(p) => st::id_of(&p),
        Err(e) if st::is_duplicate(&e) => st::id_of(&find().await?.ok_or(e)?),
        Err(e) => Err(e),
    }
}

/// The document currency of a save (`doc_unit` code, then `rate`, `rate_source`, `rate_at`,
/// `accept_stale` as the money documents take them): `None` for the base unit or no choice. The
/// rate comes from the input, a live fetch (`live_rate`) or the company table of the date.
async fn doc_currency(ctx: &Ctx, input: &Value, date: &str, total: i128) -> Result<Option<DocCur>> {
    let Some(raw) = in_str(input, "doc_unit") else {
        return Ok(None);
    };
    let bad = || {
        field_err(
            Code::Validation,
            "doc_unit",
            "validation",
            "unknown document currency",
        )
    };
    let code = raw.to_uppercase();
    let unit = st::find_one(ctx, "ledger", "unit", json!({ "code": code }))
        .await?
        .ok_or_else(bad)?;
    let unit_id = st::id_of(&unit)?;
    let Some(base) = base_unit(ctx).await?.filter(|b| *b != unit_id) else {
        return Ok(None);
    };
    let us = sarbast_money::rates::scale_of(ctx, unit_id).await?;
    let bs = sarbast_money::rates::scale_of(ctx, base).await?;
    let mut rated = input.clone();
    rated["date"] = json!(date);
    if let Some(o) = rated.as_object_mut() {
        o.remove("base_minor");
    }
    let one = 10_i128.pow(us);
    let frozen =
        sarbast_money::rates::resolve(ctx, &rated, unit_id, &code, Some(base), one).await?;
    let rate = frozen.rate.filter(|r| *r > Decimal::ZERO).ok_or_else(|| {
        field_err(
            Code::Validation,
            "rate",
            "money.rate_positive",
            "the rate must be a number above zero",
        )
    })?;
    let doc_rate = frozen.doc_rate(&code).ok_or_else(bad)?;
    let base_major = Decimal::try_from_i128_with_scale(total, bs).map_err(|_| {
        field_err(
            Code::Validation,
            "doc_unit",
            "validation",
            "the total is too large",
        )
    })?;
    let total_minor = (base_major / rate * Decimal::from(one))
        .round_dp_with_strategy(0, rust_decimal::RoundingStrategy::MidpointAwayFromZero)
        .to_i128()
        .ok_or_else(bad)?;
    Ok(Some(DocCur {
        unit: unit_id,
        rate: doc_rate,
        total_minor,
        owed: None,
    }))
}

/// True for the two return kinds.
fn is_return(kind: &str) -> bool {
    kind == "sale_return" || kind == "purchase_return"
}

pub(crate) async fn lines_of(ctx: &Ctx, invoice: Uuid) -> Result<Vec<Record>> {
    st::list_all(
        ctx,
        APP,
        "invoice_line",
        Some(json!({ "invoice": invoice.to_string() })),
        &["seq"],
    )
    .await
}

/// The returns (draft or posted, never void) that name `original`.
pub(crate) async fn returns_of(ctx: &Ctx, original: Uuid) -> Result<Vec<Record>> {
    let rows = st::list_all(
        ctx,
        APP,
        "invoice",
        Some(json!({ "return_of": original.to_string() })),
        &["date", "number"],
    )
    .await?;
    Ok(rows
        .into_iter()
        .filter(|r| st::str_of(r, "state") != Some("void"))
        .collect())
}

/// What is left to give back of each item of `original`: its quantity less every return of it
/// except `exclude`.
async fn returnable(
    ctx: &Ctx,
    original: Uuid,
    exclude: Option<Uuid>,
) -> Result<Vec<(String, Decimal)>> {
    let mut left: Vec<(String, Decimal)> = Vec::new();
    for l in lines_of(ctx, original).await? {
        let key = key_of(&l);
        match left.iter_mut().find(|(k, _)| *k == key) {
            Some(n) => n.1 += dec_of(&l, "qty"),
            None => left.push((key, dec_of(&l, "qty"))),
        }
    }
    for r in returns_of(ctx, original).await? {
        let id = st::id_of(&r)?;
        if Some(id) == exclude {
            continue;
        }
        for l in lines_of(ctx, id).await? {
            let key = key_of(&l);
            if let Some(n) = left.iter_mut().find(|(k, _)| *k == key) {
                n.1 -= dec_of(&l, "qty");
            }
        }
    }
    Ok(left)
}

/// A return that names an invoice takes back only what that invoice moved: a posted invoice of
/// the matching kind and the same party, and no item above what is left of it.
async fn check_return(
    ctx: &Ctx,
    kind: &str,
    party: Option<Uuid>,
    original: Uuid,
    lines: &[(usize, String, Decimal)],
    exclude: Option<Uuid>,
) -> Result<Vec<FieldError>> {
    let wrong = || {
        vec![FieldError::new(
            "return_of",
            "invoice.return.original",
            "only a posted invoice of the matching kind can be returned",
        )]
    };
    let inv = match st::get(ctx, APP, "invoice", original).await {
        Ok(r) => r,
        Err(e) if is_code(&e, Code::NotFound) => return Ok(wrong()),
        Err(e) => return Err(e),
    };
    let wanted = match kind {
        "sale_return" => "sale",
        "purchase_return" => "purchase",
        _ => return Ok(wrong()),
    };
    if st::str_of(&inv, "kind") != Some(wanted) || st::str_of(&inv, "state") != Some("posted") {
        return Ok(wrong());
    }
    if party.is_some() && st::uuid_of(&inv, "party") != party {
        return Ok(vec![FieldError::new(
            "party_id",
            "invoice.return.party",
            "a return goes back to the party of its invoice",
        )]);
    }
    let mut left = returnable(ctx, original, exclude).await?;
    let mut errs = Vec::new();
    for (i, key, qty) in lines {
        match left.iter_mut().find(|(k, _)| k == key) {
            Some(n) if n.1 >= *qty => n.1 -= *qty,
            _ => errs.push(FieldError::new(
                format!("lines.{i}.qty"),
                "invoice.return.qty",
                "more than what is left to return of this invoice",
            )),
        }
    }
    Ok(errs)
}

/// A customer with a return period brings goods back within that many days of the sale (TP-268).
async fn check_return_period(
    ctx: &Ctx,
    party: Uuid,
    original: Uuid,
    date: &str,
) -> Result<Option<FieldError>> {
    let Some(days) = st::get(ctx, "party", "party", party)
        .await?
        .get("return_days")
        .and_then(Value::as_i64)
    else {
        return Ok(None);
    };
    let Ok(sale) = st::get(ctx, APP, "invoice", original).await else {
        return Ok(None); // `check_return` reports the missing invoice
    };
    let day = |s: &str| {
        let format = time::macros::format_description!("[year]-[month]-[day]");
        time::Date::parse(s, &format).ok()
    };
    let (Some(from), Some(to)) = (day(&date_part(&sale, "date")), day(date)) else {
        return Ok(None);
    };
    Ok(((to - from).whole_days() > days).then(|| {
        FieldError::new(
            "return_of",
            "invoice.return.period",
            "the return period of this customer has passed",
        )
    }))
}

/// The number of this document in the party's own count, when the party starts one (TP-269).
async fn party_number(ctx: &Ctx, party: Uuid) -> Result<Option<String>> {
    let Some(start) = st::get(ctx, "party", "party", party)
        .await?
        .get("doc_start")
        .and_then(Value::as_i64)
    else {
        return Ok(None);
    };
    let key = format!("party:{party}");
    match st::find_one(ctx, "setup", "number_series", json!({ "key": key })).await? {
        None => {
            let series = json!({ "key": key, "prefix": "", "padding": 0, "next": start });
            match st::create(ctx, "setup", "number_series", &st::rec(series), &[]).await {
                Ok(_) => {}
                Err(e) if st::is_duplicate(&e) => {}
                Err(e) => return Err(e),
            }
        }
        // a start raised later moves the count forward, never back
        Some(r) if r.get("next").and_then(Value::as_i64).unwrap_or(1) < start => {
            st::update(
                ctx,
                "setup",
                "number_series",
                st::id_of(&r)?,
                st::version_of(&r),
                &st::rec(json!({ "next": start })),
                &[],
            )
            .await?;
        }
        Some(_) => {}
    }
    take(ctx, &key).await
}

/// Cut `value` out of the lines, in order; what was taken from each.
fn take_from(lines: &mut [Line], value: i128) -> Vec<i128> {
    let mut left = value;
    lines
        .iter_mut()
        .map(|l| {
            let take = left.min(l.total);
            l.discount += take;
            l.total -= take;
            left -= take;
            take
        })
        .collect()
}

/// Check an `InvoiceDraft`; every field issue is reported in one `validation` error.
async fn parse(ctx: &Ctx, input: &Value) -> Result<Draft> {
    let mut errs: Vec<FieldError> = Vec::new();
    let kind = in_str(input, "kind").unwrap_or("").to_string();
    if !KINDS.contains(&kind.as_str()) {
        errs.push(FieldError::new(
            "kind",
            "validation",
            "kind must be sale, purchase, sale_return or purchase_return",
        ));
    }
    let party = match in_uuid(input, "party_id") {
        Some(p) => match st::get(ctx, "party", "party", p).await {
            Ok(_) => Some(p),
            Err(e) if is_code(&e, Code::NotFound) => None,
            Err(e) => return Err(e),
        },
        None if input.get("walk_in").and_then(Value::as_bool) == Some(true) => {
            Some(walk_in(ctx).await?)
        }
        None => None,
    };
    let owed = input.get("owed_in_doc").and_then(Value::as_bool) == Some(true);
    let warehouse = warehouse_input(ctx, input, "warehouse_id", "warehouse_id", &mut errs).await?;
    let exempt = input.get("tax_exempt").and_then(Value::as_bool) == Some(true);
    let company_rate = if exempt {
        Decimal::ZERO
    } else {
        tax_rate(ctx).await?
    };
    if party.is_none() {
        errs.push(FieldError::new(
            "party_id",
            "party.required",
            "choose a contact",
        ));
    }
    let date = match in_str(input, "date") {
        Some(d) => match sarbast_posting::posting::check_date(d) {
            Ok(d) => d,
            Err(_) => {
                errs.push(FieldError::new(
                    "date",
                    "validation",
                    "date must be YYYY-MM-DD",
                ));
                sarbast_posting::clock::today(ctx).await?
            }
        },
        None => sarbast_posting::clock::today(ctx).await?,
    };
    let due_date = match in_str(input, "due_date") {
        Some(d) => match sarbast_posting::posting::check_date(d) {
            Ok(d) if d.as_str() < date.as_str() => {
                errs.push(FieldError::new(
                    "due_date",
                    "validation",
                    "the due date cannot be before the invoice date",
                ));
                None
            }
            Ok(d) => Some(d),
            Err(_) => {
                errs.push(FieldError::new(
                    "due_date",
                    "validation",
                    "due_date must be YYYY-MM-DD",
                ));
                None
            }
        },
        None => None,
    };
    let raw = input
        .get("lines")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if raw.is_empty() {
        errs.push(FieldError::new(
            "lines",
            "invoice.lines_required",
            "add at least one line",
        ));
    }
    let ids: Vec<Uuid> = raw.iter().filter_map(|l| in_uuid(l, "item_id")).collect();
    let items = by_id(ctx, "stock", "item", &ids).await?;
    let replaces = in_uuid(input, "replaces");
    // words-only lines and returns priced from their original belong to Sales & Inventory
    let shop = sarbast_posting::shop_roles::shop_edition(ctx).await?;
    // what a return brings back is priced, and put where, as the invoice it takes back told
    let origin = match in_uuid(input, "return_of").filter(|_| is_return(&kind)) {
        Some(id) => {
            // two returns, or a return and a void, of one invoice take turns
            hold(ctx, id).await?;
            returns::Origin::load(ctx, id, replaces, shop).await?
        }
        None => None,
    };
    let warehouse = warehouse.or_else(|| origin.as_ref().and_then(|o| o.warehouse()));
    let mut lines = Vec::new();
    let mut asked: Vec<(usize, String, Decimal)> = Vec::new();
    // the shop may require a seller on every sale line (TP-072)
    let need_seller = kind == "sale"
        && st::list(ctx, "setup", "company", None, &[], 1)
            .await?
            .first()
            .is_some_and(|c| st::bool_of(c, "seller_required"));
    for (i, l) in raw.iter().enumerate() {
        let item = in_uuid(l, "item_id").and_then(|id| items.get(&id).map(|r| (id, r)));
        // a line may be told in words alone, but an item that is named must exist
        let told = in_str(l, "description")
            .map(|w| w.chars().take(300).collect::<String>())
            .filter(|_| shop);
        let words = told.clone().filter(|_| in_str(l, "item_id").is_none());
        if item.is_none() && words.is_none() {
            errs.push(FieldError::new(
                format!("lines.{i}.item_id"),
                "invoice.line.item_required",
                "choose an item",
            ));
        }
        let qty_path = format!("lines.{i}.qty");
        let qty = match dec_input(l, "qty", &qty_path) {
            Ok(Some(q)) if q > Decimal::ZERO && q <= Decimal::from(1_000_000_000u64) => {
                if q.normalize().scale() > 3 {
                    errs.push(FieldError::new(
                        qty_path.as_str(),
                        "validation",
                        "at most three decimals",
                    ));
                }
                Some(q)
            }
            Ok(Some(q)) if q > Decimal::ZERO => {
                errs.push(FieldError::new(
                    qty_path.as_str(),
                    "validation",
                    "the quantity is too large",
                ));
                None
            }
            Ok(_) => {
                errs.push(FieldError::new(
                    qty_path.as_str(),
                    "invoice.line.qty_positive",
                    "the quantity must be above zero",
                ));
                None
            }
            Err(e) => {
                errs.extend(e.errors);
                None
            }
        };
        let price = match line_minor(l, "unit_price_minor") {
            Ok(p) => p,
            Err(()) => {
                errs.push(FieldError::new(
                    format!("lines.{i}.unit_price_minor"),
                    "validation",
                    "the unit price must be a whole number of minor units, zero or more",
                ));
                Some(0)
            }
        };
        let discount = match line_minor(l, "discount_minor") {
            Ok(d) => d.unwrap_or(0),
            Err(()) => {
                errs.push(FieldError::new(
                    format!("lines.{i}.discount_minor"),
                    "validation",
                    "the discount must be a whole number of minor units, zero or more",
                ));
                0
            }
        };
        let settle = match in_str(l, "settle_date") {
            Some(d) => match sarbast_posting::posting::check_date(d) {
                Ok(d) => Some(d),
                Err(_) => {
                    errs.push(FieldError::new(
                        format!("lines.{i}.settle_date"),
                        "validation",
                        "settle_date must be YYYY-MM-DD",
                    ));
                    None
                }
            },
            None => None,
        };
        let seller = match in_str(l, "seller_id") {
            Some(s) => match Uuid::parse_str(s) {
                Ok(id) => match st::get(ctx, "party", "party", id).await {
                    Ok(p) if st::str_of(&p, "kind") == Some("employee") => Some(id),
                    _ => {
                        errs.push(FieldError::new(
                            format!("lines.{i}.seller_id"),
                            "validation",
                            "the seller must be a staff member",
                        ));
                        None
                    }
                },
                Err(_) => {
                    errs.push(FieldError::new(
                        format!("lines.{i}.seller_id"),
                        "validation",
                        "seller_id is not an id",
                    ));
                    None
                }
            },
            None => None,
        };
        if need_seller && seller.is_none() {
            errs.push(FieldError::new(
                format!("lines.{i}.seller_id"),
                "required",
                "choose who sold this line",
            ));
        }
        let path = format!("lines.{i}.warehouse_id");
        let mut place = warehouse_input(ctx, l, "warehouse_id", &path, &mut errs).await?;
        let line_rate = match dec_input(l, "tax_rate", &format!("lines.{i}.tax_rate")) {
            Ok(Some(r)) if r < Decimal::ZERO || r > Decimal::ONE_HUNDRED => {
                errs.push(FieldError::new(
                    format!("lines.{i}.tax_rate"),
                    "validation",
                    "the tax percent is between 0 and 100",
                ));
                None
            }
            Ok(r) => r,
            Err(e) => {
                errs.extend(e.errors);
                None
            }
        };
        let Some(mut qty) = qty else { continue };
        let rec = item.map(|(_, r)| r);
        if rec.is_none() && words.is_none() {
            continue;
        }
        if price.is_none() && origin.is_none() && (rec.is_none() || owed) {
            errs.push(FieldError::new(
                format!("lines.{i}.unit_price_minor"),
                "required",
                "enter the price of this line",
            ));
            continue;
        }
        // an item priced in another currency has no base-currency default: the line must carry a price
        let own_unit = if kind == "sale" || kind == "sale_return" {
            "price_unit"
        } else {
            "cost_unit"
        };
        if price.is_none()
            && origin.is_none()
            && rec.is_some_and(|r| st::str_of(r, own_unit).is_some_and(|u| !u.is_empty()))
        {
            errs.push(FieldError::new(
                format!("lines.{i}.unit_price_minor"),
                "required",
                "this item is priced in another currency: enter the line price",
            ));
            continue;
        }
        // no price given: the item's sale price for sales, its current cost for purchases
        let mut price = price.unwrap_or_else(|| {
            let field = if kind == "sale" || kind == "sale_return" {
                "sale_price_minor"
            } else {
                "cost_minor"
            };
            rec.map_or(0, |r| st::minor_of(r, field))
        });
        let gross = qty
            .checked_mul(Decimal::from_i128_with_scale(price, 0))
            .map(|g| {
                g.round_dp_with_strategy(0, rust_decimal::RoundingStrategy::MidpointAwayFromZero)
            })
            .and_then(|g| g.to_i128())
            .unwrap_or(i128::MAX);
        if gross > MAX_MINOR * 1000 {
            errs.push(FieldError::new(
                format!("lines.{i}.unit_price_minor"),
                "validation",
                "the line amount is too large",
            ));
            continue;
        }
        if discount > gross {
            errs.push(FieldError::new(
                format!("lines.{i}.discount_minor"),
                "validation",
                "the discount cannot be more than the line amount",
            ));
            continue;
        }
        // by the pack: the quantity and the price were told per pack; the books keep single units
        let mut pack = None;
        if l.get("pack").and_then(Value::as_bool) == Some(true) {
            let size = match dec_input(l, "pack_size", &format!("lines.{i}.pack_size")) {
                Ok(Some(s)) => s,
                _ => rec.map_or(Decimal::ZERO, |r| dec_of(r, "pack_size")),
            };
            let units = qty
                .checked_mul(size)
                .filter(|u| *u > Decimal::ZERO && u.normalize().scale() <= 3);
            let Some(units) = units else {
                errs.push(FieldError::new(
                    qty_path.as_str(),
                    "invoice.line.no_pack",
                    "this item has no pack",
                ));
                continue;
            };
            pack = Some(Pack {
                label: in_str(l, "pack_label")
                    .or_else(|| rec.and_then(|r| st::str_of(r, "pack_label")))
                    .unwrap_or("")
                    .chars()
                    .take(40)
                    .collect(),
                size,
                price,
            });
            qty = units;
            price = sarbast_posting::num::div_round_decimal(
                Decimal::from_i128_with_scale(gross, 0),
                units,
                0,
                Mode::HalfUp,
            )
            .and_then(|p| p.to_i128())
            .unwrap_or(0);
        }
        let item = item.map(|(id, _)| id);
        let return_seq = origin
            .as_ref()
            .and_then(|_| l.get("return_seq").and_then(Value::as_i64));
        if place.is_none() && in_str(input, "warehouse_id").is_none() {
            place = origin
                .as_ref()
                .and_then(|o| o.warehouse_of(item, words.as_deref().unwrap_or(""), return_seq));
        }
        let name = rec
            .and_then(|r| st::str_of(r, "name"))
            .map(str::to_string)
            .or(words)
            .unwrap_or_default();
        asked.push((i, line_key(item, &name), qty));
        lines.push(Line {
            item,
            name,
            told,
            tracked: rec.is_some_and(tracked),
            qty,
            price,
            discount,
            total: gross - discount,
            tax: 0,
            settle,
            seller,
            warehouse: place,
            tax_rate: if exempt {
                Decimal::ZERO
            } else {
                line_rate
                    .or_else(|| rec.filter(|r| has_rate(r)).map(|r| dec_of(r, "tax_rate")))
                    .unwrap_or(company_rate)
            },
            spread: 0,
            pack,
            doc: None,
            return_seq,
        });
    }
    // a discount on the whole invoice is cut over the lines, so tax and returns stay exact
    let spread = line_minor(input, "discount_minor").map_or(-1, |d| d.unwrap_or(0));
    let parts: Vec<i128> = lines.iter().map(|l| l.total).collect();
    if spread < 0 || spread > parts.iter().sum() {
        errs.push(FieldError::new(
            "discount_minor",
            "validation",
            "the discount cannot be more than the invoice",
        ));
    } else {
        for (l, share) in lines.iter_mut().zip(spread_over(spread, &parts)) {
            l.spread = share;
            l.discount += share;
            l.total -= share;
        }
    }
    let return_of = match in_str(input, "return_of") {
        Some(s) => {
            let id = Uuid::parse_str(s).unwrap_or_else(|_| Uuid::nil());
            errs.extend(check_return(ctx, &kind, party, id, &asked, replaces).await?);
            if kind == "sale_return"
                && let Some(p) = party
                && let Some(e) = check_return_period(ctx, p, id, &date).await?
            {
                errs.push(e);
            }
            Some(id)
        }
        None => None,
    };
    let post = input.get("post").and_then(Value::as_bool).unwrap_or(false);
    // a changed sale keeps the discount its points bought
    let mut carried: Vec<i128> = Vec::new();
    let mut club_redeem: i128 = 0;
    if let (None, Some(old), Some(p)) = (club_points_input(input), replaces, party)
        && kind == "sale"
        && post
        && !owed
    {
        let (points, takes) = sarbast_party::club::redeemed(ctx, p, old).await?;
        let worth: i128 = takes.iter().sum();
        let value = worth.min(lines.iter().map(|l| l.total).sum());
        if value > 0 {
            // a smaller invoice takes back only the points its discount still uses
            club_redeem = (points * value + worth - 1) / worth;
            carried = take_from(&mut lines, value);
        }
    }
    if let Some(pts) = club_points_input(input) {
        match party {
            Some(p) if kind == "sale" && post && !owed => {
                let value = sarbast_party::club::redeem_value(ctx, p, pts).await?;
                let cap: i128 = lines.iter().map(|l| l.total).sum();
                if value > cap {
                    errs.push(FieldError::new(
                        "club_redeem_points",
                        "validation",
                        "the points are worth more than the invoice",
                    ));
                } else {
                    carried = take_from(&mut lines, value);
                    club_redeem = pts;
                }
            }
            _ => errs.push(FieldError::new(
                "club_redeem_points",
                "validation",
                "points can only be used on a posted sale with a party",
            )),
        }
    }
    for l in &mut lines {
        l.tax = line_tax_checked(l.total, l.tax_rate)?;
    }
    let mut doc = None;
    if errs.is_empty()
        && let Some(o) = &origin
    {
        doc = o.price(ctx, input, &raw, &mut lines, &mut errs).await?;
    }
    let subtotal: i128 = lines.iter().map(|l| l.total + l.discount).sum();
    let discount: i128 = lines.iter().map(|l| l.discount).sum();
    let tax: i128 = lines.iter().map(|l| l.tax).sum();
    let total = subtotal - discount + tax;
    if errs.is_empty() && post && total <= 0 {
        errs.push(FieldError::new(
            "lines",
            "validation",
            "a posted invoice needs a total above zero",
        ));
    }
    if !errs.is_empty() {
        let mut e = Code::Validation
            .error()
            .detail("the invoice has problems".to_string());
        e.errors = errs;
        return Err(e);
    }
    Ok(Draft {
        kind,
        party: party.unwrap_or_default(),
        date,
        due_date,
        notes: in_str(input, "notes").map(str::to_string),
        manual_number: in_str(input, "number")
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty()),
        post,
        // a return moves goods back at once, so it cannot be waiting for delivery
        delivery_pending: input.get("delivery_pending").and_then(Value::as_bool) == Some(true)
            && return_of.is_none()
            && !input
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("")
                .ends_with("_return"),
        return_of,
        replaces,
        lines,
        subtotal,
        discount,
        tax,
        total,
        spread,
        warehouse,
        club_redeem,
        club_takes: carried,
        taken_over: false,
        doc,
        extra: None,
    })
}

/// An item with a VAT percent of its own (zero counts, empty does not).
fn has_rate(r: &Record) -> bool {
    !matches!(r.get("tax_rate"), None | Some(Value::Null))
}

/// An optional warehouse input; one that does not exist is a field error at `path`.
async fn warehouse_input(
    ctx: &Ctx,
    v: &Value,
    k: &str,
    path: &str,
    errs: &mut Vec<FieldError>,
) -> Result<Option<Uuid>> {
    if in_str(v, k).is_none() {
        return Ok(None);
    }
    let id = in_uuid(v, k).unwrap_or_default();
    match st::get(ctx, "stock", "warehouse", id).await {
        Ok(_) => Ok(Some(id)),
        Err(e) if is_code(&e, Code::NotFound) => {
            errs.push(FieldError::new(path, "not_found", "no such warehouse"));
            Ok(None)
        }
        Err(e) => Err(e),
    }
}

/// `club_redeem_points` of a request: a positive whole number, or none.
fn club_points_input(input: &Value) -> Option<i128> {
    let n = match input.get("club_redeem_points") {
        Some(Value::String(s)) if s.trim().is_empty() => return None,
        Some(Value::String(s)) => s.trim().parse::<i128>().unwrap_or(-1),
        Some(Value::Number(n)) => n.as_i64().map_or(-1, i128::from),
        _ => return None,
    };
    (n != 0).then_some(n)
}
/// After a sale or a sale return is posted: book the club points (best effort, never fails the
/// invoice, every move an appended ledger row).
async fn club_after_post(ctx: &Ctx, id: Uuid, d: &Draft) {
    if d.party.is_nil() {
        return;
    }
    if d.kind == "sale" {
        let _ = sarbast_party::club::award_for_invoice(ctx, d.party, id, &d.date, d.total).await;
    } else if d.kind == "sale_return"
        && let Some(o) = d.return_of
        && let Ok(orig) = st::get(ctx, APP, "invoice", o).await
    {
        let _ = sarbast_party::club::award_for_return(
            ctx,
            d.party,
            o,
            id,
            &d.date,
            d.total,
            st::minor_of(&orig, "total_minor"),
        )
        .await;
    }
}

/// Before anything is written: enough stock for every tracked item a sale or purchase return
/// takes out (`insufficient_stock` on the first line of the item).
async fn check_stock(ctx: &Ctx, d: &Draft) -> Result<()> {
    if !issues_stock(&d.kind) || moves::negative_allowed(ctx).await? {
        return Ok(());
    }
    let main = match d.warehouse {
        Some(w) => w,
        None => moves::main_warehouse(ctx).await?,
    };
    let mut need: Vec<((Uuid, Uuid), usize, Decimal)> = Vec::new();
    for (i, l) in d.lines.iter().enumerate().filter(|(_, l)| l.tracked) {
        let Some(item) = l.item else { continue };
        let at = (item, l.warehouse.unwrap_or(main));
        match need.iter_mut().find(|(k, _, _)| *k == at) {
            Some(n) => n.2 += l.qty,
            None => need.push((at, i, l.qty)),
        }
    }
    for ((item, place), first, qty) in need {
        let have = on_hand_in(ctx, item, place).await?;
        if have < qty {
            let rec = st::get(ctx, "stock", "item", item).await?;
            let code = st::str_of(&rec, "code").unwrap_or("").to_string();
            let msg = format!(
                "only {} of item `{code}` in stock, {} requested",
                dec_str(have),
                dec_str(qty)
            );
            let mut e = Code::InsufficientStock.with(
                msg.clone(),
                &[
                    ("item", code),
                    ("on_hand", dec_str(have)),
                    ("requested", dec_str(qty)),
                ],
            );
            // the line error comes first so the form shows it on the line
            e.errors.insert(
                0,
                FieldError::new(
                    format!("lines.{first}.qty"),
                    Code::InsufficientStock.as_str(),
                    msg,
                ),
            );
            return Err(e);
        }
    }
    Ok(())
}

/// The next invoice number: the series named after the kind, else the `invoice` series. Without
/// either, a series for the kind (`S-`/`P-`/`SR-`/`PR-`, six digits) is created after the highest
/// number of that kind, so concurrent saves count through one row too.
async fn number_for(ctx: &Ctx, kind: &str) -> Result<String> {
    for key in [kind, "invoice"] {
        if let Some(n) = take(ctx, key).await? {
            return Ok(n);
        }
    }
    let prefix = match kind {
        "sale" => "S-",
        "purchase" => "P-",
        "sale_return" => "SR-",
        _ => "PR-",
    };
    let rows = st::list_all(ctx, APP, "invoice", Some(json!({ "kind": kind })), &[]).await?;
    let first = next_code(
        prefix,
        6,
        rows.iter().filter_map(|r| st::str_of(r, "number")),
    );
    let next: i64 = first
        .strip_prefix(prefix)
        .and_then(|n| n.parse().ok())
        .unwrap_or(1);
    let series = json!({ "key": kind, "prefix": prefix, "padding": 6, "next": next });
    match st::create(ctx, "setup", "number_series", &st::rec(series), &[]).await {
        Ok(_) => {}
        Err(e) if st::is_duplicate(&e) => {} // a parallel save created it
        Err(e) => return Err(e),
    }
    take(ctx, kind)
        .await?
        .ok_or_else(sotun_types::Error::internal)
}

/// A number typed by the user: at most 60 characters and not yet used by another invoice of the kind.
async fn manual_number(ctx: &Ctx, kind: &str, n: &str) -> Result<String> {
    if n.chars().count() > 60 {
        return Err(field_err(
            Code::Validation,
            "number",
            "number.too_long",
            "the document number is at most 60 characters",
        ));
    }
    let used = st::list_all(
        ctx,
        APP,
        "invoice",
        Some(json!({ "kind": kind, "number": n })),
        &[],
    )
    .await?;
    if !used.is_empty() {
        return Err(field_err(
            Code::Validation,
            "number",
            "number.duplicate",
            "this document number is already used",
        ));
    }
    Ok(n.to_string())
}

/// The next number of the series `key`, or `None` when there is no such series.
async fn take(ctx: &Ctx, key: &str) -> Result<Option<String>> {
    match numbering::next(ctx, key).await {
        Ok(n) => Ok(Some(n.text)),
        Err(e)
            if is_code(&e, Code::NotFound) && params_of(&e).iter().any(|(k, _)| k == "series") =>
        {
            Ok(None)
        }
        Err(e) => Err(e),
    }
}

/// `sb_trade.invoice.save` (`core.invoice.save`): `InvoiceDraft` -> `{id, number}`.
pub async fn save(ctx: &Ctx, input: Value) -> Result<Value> {
    // one transaction: the number, head, lines, stock moves, entry and the posted state commit
    // together or not at all (no archived head with a posted entry, no orphan moves)
    sotun_engine::unit(ctx, boxed_save(ctx, input)).await
}

// The big futures below are built in these small functions and moved to the heap, so the frame that
// held them is gone before they are polled (a debug build keeps every temporary of a frame alive,
// and a worker thread stack is small).

#[inline(never)]
fn boxed_save<'a>(
    ctx: &'a Ctx,
    input: Value,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value>> + Send + 'a>> {
    Box::pin(save_in_unit(ctx, input))
}

/// The invoice an earlier save created under the caller's idempotency key, as `{id, number}`.
/// Looked up before anything is parsed or checked, so a retry gets the first answer even when stock
/// or a credit limit has moved since. The store is per tenant, so a key never crosses tenants.
async fn replay(ctx: &Ctx) -> Result<Option<Value>> {
    let Some(key) = ctx.idempotency_key.as_deref().filter(|k| !k.is_empty()) else {
        return Ok(None);
    };
    let found = st::find_one(ctx, "trade", "invoice", json!({ "idem_key": key })).await?;
    found
        .map(|r| {
            Ok(json!({
                "id": st::id_of(&r)?.to_string(),
                "number": st::str_of(&r, "number").unwrap_or(""),
            }))
        })
        .transpose()
}

async fn save_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    if let Some(done) = replay(ctx).await? {
        return Ok(done);
    }
    let mut d = parse(ctx, &input).await?;
    check_sales_side(ctx, &d.kind)?;
    if let Some(old) = in_uuid(&input, "replaces") {
        let (_, old) = load(ctx, &json!({ "id": old.to_string() })).await?;
        if st::str_of(&old, "state") != Some("draft") {
            check_may_undo(ctx)?;
        }
    }
    // a return of a foreign debt comes priced in its currency already
    let priced = d.doc.is_some();
    let owed = !priced && input.get("owed_in_doc").and_then(Value::as_bool) == Some(true);
    let extra = crate::extra::Extra::parse(ctx, &input, &d.kind).await?;
    if let Some(e) = &extra {
        e.check(d.lines.iter().any(|l| l.tracked))?;
        if !owed && e.account.is_none() {
            d.total += e.minor;
        }
    }
    if !priced {
        d.doc = match doc_currency(ctx, &input, &d.date, d.total).await? {
            Some(c) if owed => Some(owe_in_doc(ctx, &mut d, c).await?),
            other => other,
        };
    }
    if let Some(mut e) = extra {
        if owed && e.account.is_none() {
            e.owe(ctx, &mut d).await?;
        }
        d.extra = Some(e);
    }
    let edit = match in_uuid(&input, "replaces") {
        Some(old) => Some(crate::invoice_edit::start(ctx, old, &d).await?),
        None => None,
    };
    let over_ok = input.get("over_limit_ok").and_then(Value::as_bool) == Some(true);
    let mut payments = crate::invoice_edit::payments_input(&input, d.post)?;
    // a passer-by has no account to be owed on: goods brought back are paid back there and then
    if let Some(sale) = d.return_of
        && d.post
        && d.kind == "sale_return"
        && payments.is_empty()
    {
        let (unit, amount) = match &d.doc {
            Some(doc) if doc.owed.is_some() => (Some(doc.unit), doc.total_minor),
            _ => (base_unit(ctx).await?, d.total),
        };
        let chosen = in_uuid(&input, "refund_account_id");
        payments =
            crate::invoice_edit::walk_in_refund(ctx, d.party, sale, unit, amount, chosen).await?;
    }
    let settled_later = edit.is_some() || !payments.is_empty();
    sarbast_posting::limits::check_amount(ctx, d.total).await?;
    sarbast_posting::limits::check_discount(ctx, d.subtotal, d.discount).await?;
    sarbast_posting::limits::check_lines(ctx, d.lines.len()).await?;
    for l in &d.lines {
        sarbast_posting::limits::check_line_discount(ctx, l.total + l.discount, l.discount).await?;
    }
    if d.post {
        // the old version goes first: its goods are free again for the new lines, and a corrected
        // price reaches the units already sold. The new version is checked before the unit ends.
        if let Some(e) = &edit {
            e.release(ctx).await?;
        }
        check_stock(ctx, &d).await?;
        // with money taken now, or an older version undone below, the limit is checked at the end
        if d.kind == "sale"
            && !over_ok
            && !settled_later
            && sarbast_party::party::over_credit_limit(ctx, d.party, d.total).await?
        {
            return Err(field_err(
                Code::Validation,
                "party_id",
                "party.credit_limit_exceeded",
                "this sale takes the party above its credit limit",
            ));
        }
    }
    let kept = edit.as_ref().and_then(|e| e.keeps_number(&d));
    sarbast_posting::limits::check_doc_number(ctx, kept.is_none() && d.manual_number.is_some())
        .await?;
    let number = match (kept, &d.manual_number) {
        (Some(n), _) => n,
        (None, Some(n)) => manual_number(ctx, &d.kind, n).await?,
        (None, None) => number_for(ctx, &d.kind).await?,
    };
    let id = store(ctx, &d, &number, edit.as_ref().map(|e| (e.id, e.edits + 1))).await?;
    if d.post
        && d.club_redeem > 0
        && let Err(e) = sarbast_party::club::spend_for_invoice(
            ctx,
            d.party,
            id,
            &d.date,
            d.club_redeem,
            &d.club_takes,
        )
        .await
    {
        discard(ctx, id).await;
        return Err(e);
    }
    if d.post
        && let Err(e) = post_invoice(ctx, id, &number, &d).await
    {
        if d.club_redeem > 0 {
            let src = format!("invoice:{id}");
            let _ = sarbast_party::club::reverse_source(ctx, d.party, &src, &d.date).await;
        }
        discard(ctx, id).await;
        return Err(e);
    }
    if d.post {
        club_after_post(ctx, id, &d).await;
    }
    if let Some(e) = &edit {
        e.finish(ctx, id, &d).await?;
    }
    if d.post {
        crate::invoice_edit::settle(ctx, id, &d, &payments).await?;
        if let Some(e) = &edit {
            e.clear_residue(ctx, id, &d).await?;
        }
        clear_return_residue(ctx, id, &d).await?;
        if d.kind == "sale"
            && !over_ok
            && settled_later
            && sarbast_party::party::above_credit_limit(ctx, d.party).await?
        {
            return Err(field_err(
                Code::Validation,
                "party_id",
                "party.credit_limit_exceeded",
                "this sale takes the party above its credit limit",
            ));
        }
        follow_return(ctx, &d.kind, d.return_of).await?;
    }
    Ok(json!({ "id": id.to_string(), "number": number }))
}

/// After a sale return is posted or voided: the instalment plan of its sale follows.
async fn follow_return(ctx: &Ctx, kind: &str, sale: Option<Uuid>) -> Result<()> {
    if kind == "sale_return"
        && let Some(sale) = sale
    {
        Box::pin(sarbast_money::instalments::rebalance(ctx, sale)).await?;
    }
    Ok(())
}

/// Write the head and the lines of a checked draft, in the state `draft`; returns its id.
async fn store(ctx: &Ctx, d: &Draft, number: &str, replaces: Option<(Uuid, i64)>) -> Result<Uuid> {
    let warehouse = match d.warehouse {
        Some(w) => w,
        None => moves::main_warehouse(ctx).await?,
    };
    let mut head = json!({
        "number": number,
        "kind": d.kind,
        "party": d.party.to_string(),
        "date": d.date,
        "warehouse": warehouse.to_string(),
        "state": "draft",
        "subtotal_minor": d.subtotal.to_string(),
        "discount_minor": d.discount.to_string(),
        "tax_minor": d.tax.to_string(),
        "rounding_minor": "0",
        "total_minor": d.total.to_string(),
        "paid_minor": "0",
        "delivery_pending": d.delivery_pending,
        "spread_minor": d.spread.to_string(),
    });
    if let Some((old, edits)) = replaces {
        head["replaces"] = json!(old.to_string());
        head["edits"] = json!(edits);
    }
    if let Some(u) = base_unit(ctx).await? {
        head["unit"] = json!(u.to_string());
    }
    if let Some(e) = &d.extra {
        e.store(&mut head);
    }
    if let Some(c) = &d.doc {
        head["doc_unit"] = json!(c.unit.to_string());
        head["rate"] = json!(c.rate.rate);
        head["rate_source"] = json!(c.rate.source);
        head["doc_total_minor"] = json!(c.total_minor.to_string());
        if let Some(o) = &c.owed {
            head["owed_unit"] = json!(c.unit.to_string());
            head["doc_subtotal_minor"] = json!(o.subtotal.to_string());
            head["doc_discount_minor"] = json!(o.discount.to_string());
            head["doc_tax_minor"] = json!(o.tax.to_string());
        }
        if let Some(x) = &c.rate.date {
            head["rate_date"] = json!(x);
        }
        if let Some(x) = &c.rate.at {
            head["rate_at"] = json!(x);
        }
    }
    if let Some(k) = ctx.idempotency_key.as_deref().filter(|k| !k.is_empty()) {
        head["idem_key"] = json!(k);
    }
    if let Some(due) = &d.due_date {
        head["due_date"] = json!(due);
    }
    if let Some(n) = &d.notes {
        head["notes"] = json!(n);
    }
    if let Some(o) = d.return_of {
        head["return_of"] = json!(o.to_string());
    }
    if let Some(n) = party_number(ctx, d.party).await? {
        head["party_no"] = json!(n);
    }
    let inv = records::create(ctx, &INVOICE, st::rec(head)).await?;
    let id = st::id_of(&inv)?;
    for (i, l) in d.lines.iter().enumerate() {
        let desc = l.told.as_ref().unwrap_or(&l.name);
        let desc: String = desc.chars().take(300).collect();
        let line = json!({
            "invoice": id.to_string(),
            "seq": i + 1,
            "item": l.item.map(|i| i.to_string()),
            "description": desc,
            "qty": l.qty.to_string(),
            "unit_price_minor": l.price.to_string(),
            "discount_minor": l.discount.to_string(),
            "tax_minor": l.tax.to_string(),
            "line_total_minor": l.total.to_string(),
            "tax_rate": l.tax_rate.to_string(),
            "spread_minor": l.spread.to_string(),
        });
        let mut line = line;
        if let Some(w) = l.warehouse {
            line["warehouse"] = json!(w.to_string());
        }
        if let Some(p) = &l.pack {
            line["pack_label"] = json!(p.label);
            line["pack_size"] = json!(p.size.to_string());
            line["pack_price_minor"] = json!(p.price.to_string());
        }
        if let Some(c) = &l.doc {
            line["doc_price_minor"] = json!(c.price.to_string());
            line["doc_discount_minor"] = json!(c.discount.to_string());
            line["doc_total_minor"] = json!(c.total.to_string());
        }
        if let Some(d) = &l.settle {
            line["settle_date"] = json!(d);
        }
        if let Some(s) = l.seller {
            line["seller"] = json!(s.to_string());
        }
        if let Some(n) = l.return_seq {
            line["return_seq"] = json!(n);
        }
        if let Err(e) = records::create(ctx, &INVOICE_LINE, st::rec(line)).await {
            discard(ctx, id).await;
            return Err(e);
        }
    }
    Ok(id)
}

/// Add a signed line: a positive amount is a debit, a negative one a credit, zero is skipped.
fn add(v: &mut Vec<LineDraft>, unit: &str, key: &str, amount: i128, party: Option<Uuid>) {
    if amount == 0 {
        return;
    }
    let mut l = if amount > 0 {
        LineDraft::dr(AccountRef::key(key), unit, amount)
    } else {
        LineDraft::cr(AccountRef::key(key), unit, -amount)
    };
    if let Some(p) = party {
        l = l.party(p);
    }
    v.push(l);
}

/// The party side of an invoice, one journal line per settlement date (TP-042). A line without a
/// date of its own is due on the invoice due date, else on the invoice date.
fn add_party(v: &mut Vec<LineDraft>, unit: &str, key: &str, d: &Draft, sign: i128) {
    let base = d.due_date.clone().unwrap_or_else(|| d.date.clone());
    if let Some(c) = d.doc.as_ref().filter(|c| c.owed.is_some()) {
        // the debt is kept in the document currency; the clearing account carries it to the base
        let side = |key: &str, unit: &str, amount: i128, debit: bool| {
            if debit {
                LineDraft::dr(AccountRef::key(key), unit, amount)
            } else {
                LineDraft::cr(AccountRef::key(key), unit, amount)
            }
        };
        let doc = c.rate.doc_unit.as_str();
        let debit = sign > 0;
        v.push(
            side(key, doc, c.total_minor, debit)
                .with_base(d.total)
                .party(d.party)
                .value_date(&base),
        );
        v.push(side(keys::FX_CLEARING, doc, c.total_minor, !debit).with_base(d.total));
        v.push(side(keys::FX_CLEARING, unit, d.total, debit));
        return;
    }
    let mut by_date: BTreeMap<&str, i128> = BTreeMap::new();
    let mut rest = d.total;
    for l in &d.lines {
        if let Some(day) = l.settle.as_deref().filter(|day| *day != base) {
            *by_date.entry(day).or_default() += l.total + l.tax;
            rest -= l.total + l.tax;
        }
    }
    *by_date.entry(base.as_str()).or_default() += rest;
    for (day, amount) in by_date {
        let before = v.len();
        add(v, unit, key, sign * amount, Some(d.party));
        if let Some(l) = v.get_mut(before) {
            l.value_date = Some(day.to_string());
        }
    }
}

/// Undo the stock moves already made for a failed posting (best effort).
async fn undo_moves(ctx: &Ctx, done: &[Record], date: &str) {
    for mv in done.iter().rev() {
        let _ = moves::reverse_move(ctx, mv, VOID_SOURCE, date).await;
    }
}

/// The unit cost `item` left the stock at on a sale, averaged over its lines by quantity.
fn sold_cost(sold: &[Record], item: Uuid) -> Option<i128> {
    let (mut qty, mut value) = (Decimal::ZERO, Decimal::ZERO);
    for mv in sold.iter().filter(|m| st::uuid_of(m, "item") == Some(item)) {
        let q = sarbast_party::util::dec_of(mv, "qty").abs();
        let cost =
            Decimal::try_from_i128_with_scale(st::minor_of(mv, "unit_cost_minor"), 0).ok()?;
        qty = qty.checked_add(q)?;
        value = value.checked_add(q.checked_mul(cost)?)?;
    }
    sarbast_posting::num::div_round_decimal(value, qty, 0, Mode::HalfUp)?.to_i128()
}

/// A return comes off a foreign debt at its invoice's rate, not at the debt's average: when that
/// pays the debt off, no base value stays behind.
async fn clear_return_residue(ctx: &Ctx, id: Uuid, d: &Draft) -> Result<()> {
    if d.return_of.is_some()
        && let Some(c) = d.doc.as_ref().filter(|c| c.owed.is_some())
    {
        let source = format!("return:{id}");
        sarbast_money::exchange::clear_residue(ctx, d.party, c.unit, &d.date, &source).await?;
    }
    Ok(())
}

/// Move the stock, post the journal entry and mark the invoice posted.
async fn post_invoice(ctx: &Ctx, id: Uuid, number: &str, d: &Draft) -> Result<()> {
    let unit = base_unit_code(ctx).await?;
    if d.doc.as_ref().is_some_and(|c| c.owed.is_some()) {
        sarbast_money::exchange::fx_clearing(ctx).await?; // made on first use
    }
    let mut done: Vec<Record> = Vec::new();
    let mut value: i128 = 0;
    let sold = match d.return_of {
        Some(original) if d.kind == "sale_return" => moves::moves_of(ctx, SOURCE, original).await?,
        _ => Vec::new(),
    };
    // a changed document gives the same goods out again at what they left at before
    let was = match d.replaces {
        Some(old) if issues_stock(&d.kind) => moves::moves_of(ctx, SOURCE, old).await?,
        _ => Vec::new(),
    };
    let mut used: Vec<(Uuid, Decimal)> = Vec::new();
    moves::lock(ctx, &d.items().collect::<Vec<_>>()).await?;
    let extra = d.extra.as_ref().map_or(0, |e| e.minor);
    // freight and the like go into the stock cost, over the lines by value
    let shares = spread_over(
        extra,
        &d.lines
            .iter()
            .map(|l| if l.tracked { l.total } else { 0 })
            .collect::<Vec<_>>(),
    );
    for (i, l) in d.lines.iter().enumerate().filter(|(_, l)| l.tracked) {
        let Some(item) = l.item else { continue };
        let source_id = format!("{id}:{}", i + 1);
        let unit_cost = match d.kind.as_str() {
            // a purchase is stocked at its net line price per unit
            "purchase" => sarbast_posting::num::div_round_decimal(
                Decimal::from_i128_with_scale(l.total + shares[i], 0),
                l.qty,
                0,
                Mode::HalfUp,
            )
            .and_then(|c| c.to_i128())
            .ok_or_else(|| {
                Error::bad_request("invoice.cost_overflow")
                    .detail("this line is too large to work out its unit cost")
            })?,
            // a sale return comes back at the cost it was sold at; without the original sale (or
            // a move of this item on it) the item's current cost is the best known one
            "sale_return" => match sold_cost(&sold, item) {
                Some(c) => c,
                None => st::minor_of(&st::get(ctx, "stock", "item", item).await?, "cost_minor"),
            },
            _ => 0,
        };
        let m = Move {
            date: &d.date,
            item,
            qty: l.qty,
            unit_cost_minor: unit_cost,
            source_kind: SOURCE,
            source_id: &source_id,
            doc_no: number,
            warehouse: l.warehouse.or(d.warehouse),
        };
        let res = if issues_stock(&d.kind) {
            let before: Decimal = was
                .iter()
                .filter(|mv| st::uuid_of(mv, "item") == Some(item))
                .map(|mv| dec_of(mv, "qty"))
                .sum();
            let taken: Decimal = used.iter().filter(|u| u.0 == item).map(|u| u.1).sum();
            let covered = l.qty.min(before - taken).max(Decimal::ZERO);
            used.push((item, covered));
            let old_cost = sold_cost(&was, item).unwrap_or(0);
            moves::issue_again(ctx, &m, covered, old_cost).await
        } else {
            moves::receive(ctx, &m).await
        };
        match res {
            Ok(mv) => {
                value += mv.value_minor;
                if let Some(r) = mv.record {
                    done.push(r);
                }
            }
            Err(e) => {
                undo_moves(ctx, &done, &d.date).await;
                return Err(e);
            }
        }
    }
    let tracked_total: i128 = d.lines.iter().filter(|l| l.tracked).map(|l| l.total).sum();
    let other_total: i128 = d.lines.iter().filter(|l| !l.tracked).map(|l| l.total).sum();
    let mut v = Vec::new();
    match d.kind.as_str() {
        "sale" => {
            add_party(&mut v, &unit, keys::AR, d, 1);
            add(&mut v, &unit, keys::SALES, d.tax - d.total, None);
            add(&mut v, &unit, keys::TAX_PAYABLE, -d.tax, None);
            add(&mut v, &unit, keys::COGS, value, None);
            add(&mut v, &unit, keys::INVENTORY, -value, None);
        }
        "purchase" => {
            add(&mut v, &unit, keys::INVENTORY, value, None);
            add(&mut v, &unit, keys::PURCHASES, other_total, None);
            add(
                &mut v,
                &unit,
                keys::ROUNDING,
                tracked_total + extra - value,
                None,
            );
            add(&mut v, &unit, keys::TAX_RECEIVABLE, d.tax, None);
            add_party(&mut v, &unit, keys::AP, d, -1);
            if let Some(line) = d.extra.as_ref().and_then(|e| e.paid_from(&unit)) {
                v.push(line);
            }
        }
        "sale_return" => {
            add(&mut v, &unit, keys::SALES_RETURNS, d.total - d.tax, None);
            add(&mut v, &unit, keys::TAX_PAYABLE, d.tax, None);
            add_party(&mut v, &unit, keys::AR, d, -1);
            add(&mut v, &unit, keys::INVENTORY, value, None);
            add(&mut v, &unit, keys::COGS, -value, None);
        }
        _ => {
            add_party(&mut v, &unit, keys::AP, d, 1);
            add(&mut v, &unit, keys::TAX_RECEIVABLE, -d.tax, None);
            add(&mut v, &unit, keys::INVENTORY, -value, None);
            add(&mut v, &unit, keys::PURCHASES, -other_total, None);
            add(
                &mut v,
                &unit,
                keys::STOCK_ADJUSTMENT,
                value - tracked_total,
                None,
            );
        }
    }
    if v.is_empty() && d.taken_over {
        let posted = |_: &Record| st::rec(json!({ "state": "posted" }));
        records::modify(ctx, &INVOICE, id, posted).await?;
        return Ok(());
    }
    let entry = sarbast_posting::post(
        ctx,
        EntryDraft {
            date: d.date.clone(),
            memo: format!("{} {number}", d.kind),
            source_kind: SOURCE.into(),
            source_id: id.to_string(),
            purpose: d.kind.clone(),
            number: Some(number.to_string()),
            lines: v,
            rate: d.doc.as_ref().map(|c| c.rate.clone()),
        },
    )
    .await;
    let entry = match entry {
        Ok(e) => e,
        Err(e) => {
            undo_moves(ctx, &done, &d.date).await;
            return Err(e);
        }
    };
    let eid = entry.id.to_string();
    records::modify(ctx, &INVOICE, id, |_| {
        st::rec(
            json!({ "state": sarbast_posting::posting::doc_state(&entry), "journal_entry": eid }),
        )
    })
    .await?;
    Ok(())
}

/// A restricted shop role works with sales and their returns only: a purchase shows what goods cost.
pub(crate) fn check_sales_side(ctx: &Ctx, kind: &str) -> Result<()> {
    if sarbast_posting::shop_roles::restricted(ctx) && !matches!(kind, "sale" | "sale_return") {
        return Err(Code::Forbidden.with("your role works with sales only", &[]));
    }
    Ok(())
}

/// Replacing or taking back a posted invoice reverses it in the books: a void under another name,
/// so not for a restricted shop role.
fn check_may_undo(ctx: &Ctx) -> Result<()> {
    if sarbast_posting::shop_roles::restricted(ctx) {
        return Err(Code::Forbidden.with("your role cannot change a posted invoice", &[]));
    }
    Ok(())
}

/// The invoice of an `{id}` input; a missing one is `not_found` with `invoice.not_found` on `id`.
async fn load(ctx: &Ctx, input: &Value) -> Result<(Uuid, Record)> {
    let missing = || field_err(Code::NotFound, "id", "invoice.not_found", "no such invoice");
    let id = in_uuid(input, "id").ok_or_else(missing)?;
    match st::get(ctx, APP, "invoice", id).await {
        Ok(r) => {
            check_sales_side(ctx, st::str_of(&r, "kind").unwrap_or(""))?;
            Ok((id, r))
        }
        Err(e) if is_code(&e, Code::NotFound) => Err(missing()),
        Err(e) => Err(e),
    }
}

/// `sb_trade.invoice.describe`: `{id, notes?}` -> `{ok}`. Changes the notes of an invoice in any
/// state; the text has no accounting effect, so the entry stays as it is. Empty text clears it.
pub async fn describe(ctx: &Ctx, input: Value) -> Result<Value> {
    let (id, _) = load(ctx, &input).await?;
    let notes = in_str(&input, "notes")
        .map(str::trim)
        .filter(|n| !n.is_empty());
    records::modify(ctx, &INVOICE, id, |_| st::rec(json!({ "notes": notes }))).await?;
    Ok(json!({ "ok": true }))
}

/// True when an earlier void already posted the mirror entry and marked the original reversed
/// (a void that died after that step, before the stock and the state were done): the void then
/// carries on with the stock and the state instead of failing as `bad_transition` for ever.
async fn entry_already_mirrored(ctx: &Ctx, entry: Uuid) -> Result<bool> {
    let orig = st::get(ctx, "ledger", "journal_entry", entry).await?;
    if st::str_of(&orig, "state") != Some("reversed") {
        return Ok(false);
    }
    let mirror = st::find_one(
        ctx,
        "ledger",
        "journal_entry",
        json!({ "idem_key": format!("reverse|{entry}") }),
    )
    .await?;
    Ok(mirror.is_some_and(|m| st::str_of(&m, "state") == Some("posted")))
}

/// `sb_trade.invoice.void` (`core.invoice.void`): `{id, date?, reason?, with_payments?,
/// keep_payments?}` -> `{id, number}`. `with_payments` voids the payments too; `keep_payments`
/// (Sales & Inventory) leaves them on the contact's account.
pub async fn void(ctx: &Ctx, input: Value) -> Result<Value> {
    // one transaction: the reversal, the stock moves and the state commit together or not at all
    sotun_engine::unit(ctx, boxed_void(ctx, input)).await
}

#[inline(never)]
fn boxed_void<'a>(
    ctx: &'a Ctx,
    input: Value,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value>> + Send + 'a>> {
    Box::pin(void_in_unit(ctx, input))
}

pub(crate) async fn void_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    sarbast_posting::limits::check_void(ctx).await?;
    if let Some(id) = in_uuid(&input, "id") {
        hold(ctx, id).await?;
    }
    let (id, inv) = load(ctx, &input).await?;
    let number = st::str_of(&inv, "number").unwrap_or("").to_string();
    let date = match in_str(&input, "date") {
        Some(d) => sarbast_posting::posting::check_date(d)
            .map_err(|_| field_err(Code::Validation, "date", "validation", "bad date"))?,
        None => sarbast_posting::clock::today(ctx).await?,
    };
    let state = st::str_of(&inv, "state").unwrap_or("draft").to_string();
    let bad = |why: &str| {
        Code::BadTransition.with(
            format!("a {state} invoice cannot be voided{why}"),
            &[("from", state.clone()), ("to", "void".into())],
        )
    };
    match state.as_str() {
        "draft" => {}
        // a pending invoice moved its stock already; `reverse` rejects its held entry
        "posted" | "pending" => {
            // taking back an extra cost paid from a box puts money into it again
            if st::uuid_of(&inv, "extra_account").is_some() {
                sarbast_posting::shop_roles::require_money(ctx, "sb_money.payment.void").await?;
            }
            // cancelling a paid invoice can take its payments back in the same step
            let mut inv = inv.clone();
            if input.get("with_payments").and_then(Value::as_bool) == Some(true) {
                let paid = json!({ "invoice": id.to_string(), "state": "posted" });
                let mut paid = records::list(ctx, &records::PAYMENT, Some(paid), &[]).await?;
                // newest first: the receipt that completed an instalment goes before its parts
                paid.sort_by_key(|p| std::cmp::Reverse(st::id_of(p).ok()));
                if !paid.is_empty() {
                    sarbast_posting::shop_roles::require_money(ctx, "sb_money.payment.void")
                        .await?;
                }
                for p in paid {
                    let one = json!({ "id": st::id_of(&p)?.to_string(), "date": date });
                    Box::pin(sarbast_money::payments::void_part(ctx, &one)).await?;
                }
                inv = records::get(ctx, &INVOICE, id).await?;
            }
            if input.get("keep_payments").and_then(Value::as_bool) == Some(true)
                && sarbast_posting::shop_roles::shop_edition(ctx).await?
            {
                free_payments(ctx, id, &inv).await?;
                inv = records::get(ctx, &INVOICE, id).await?;
            }
            // the payments of an edited invoice move to its new version
            let editing = input.get("editing").and_then(Value::as_bool) == Some(true);
            if st::minor_of(&inv, "paid_minor") > 0 && !editing {
                return Err(bad(": void its payments first"));
            }
            if !returns_of(ctx, id).await?.is_empty() {
                return Err(bad(": void its returns first"));
            }
            let mvs = moves::moves_of(ctx, SOURCE, id).await?;
            moves::lock(
                ctx,
                &mvs.iter()
                    .filter_map(|m| st::uuid_of(m, "item"))
                    .collect::<Vec<_>>(),
            )
            .await?;
            // taking back received stock needs it still on hand; an edit is checked at its end
            let mut need: Vec<(Uuid, Decimal)> = Vec::new();
            for mv in mvs
                .iter()
                .filter(|m| !editing && st::str_of(m, "direction") == Some("in"))
            {
                let Some(item) = st::uuid_of(mv, "item") else {
                    continue;
                };
                match need.iter_mut().find(|(i, _)| *i == item) {
                    Some(n) => n.1 += dec_of(mv, "qty"),
                    None => need.push((item, dec_of(mv, "qty"))),
                }
            }
            for (item, qty) in need {
                let have = on_hand(ctx, item).await?;
                if have < qty {
                    let rec = st::get(ctx, "stock", "item", item).await?;
                    let code = st::str_of(&rec, "code").unwrap_or("").to_string();
                    return Err(Code::InsufficientStock.with(
                        format!("the stock received for item `{code}` has already gone out"),
                        &[
                            ("item", code),
                            ("on_hand", dec_str(have)),
                            ("requested", dec_str(qty)),
                        ],
                    ));
                }
            }
            if let Some(entry) = st::uuid_of(&inv, "journal_entry")
                && !entry_already_mirrored(ctx, entry).await?
            {
                let memo = sarbast_posting::strict::void_memo("invoice", Some(&number), &input);
                sarbast_posting::reverse(ctx, entry, &date, Some(&memo)).await?;
            }
            for mv in &mvs {
                if editing {
                    moves::reverse_replaced(ctx, mv, VOID_SOURCE, &date).await?;
                } else {
                    moves::reverse_move(ctx, mv, VOID_SOURCE, &date).await?;
                }
            }
        }
        _ => return Err(bad("")),
    }
    // an edit refuses a running plan and takes a finished one along to the new version
    if input.get("editing").and_then(Value::as_bool) != Some(true) {
        sarbast_money::instalments::end_plans(ctx, id).await?;
    }
    records::modify(ctx, &INVOICE, id, |_| st::rec(json!({ "state": "void" }))).await?;
    let kind = st::str_of(&inv, "kind").unwrap_or("");
    follow_return(ctx, kind, st::uuid_of(&inv, "return_of")).await?;
    if state != "draft"
        && let Some(party) = st::uuid_of(&inv, "party")
    {
        let src = match (st::str_of(&inv, "kind"), st::uuid_of(&inv, "return_of")) {
            (Some("sale"), _) => Some(format!("invoice:{id}")),
            (Some("sale_return"), Some(o)) => Some(format!("return:{o}:{id}")),
            _ => None,
        };
        if let Some(src) = src {
            let _ = sarbast_party::club::reverse_source(ctx, party, &src, &date).await;
        }
    }
    // an edit checks this when its new version is in
    if input.get("editing").and_then(Value::as_bool) != Some(true)
        && let (Some(party), Some(unit)) =
            (st::uuid_of(&inv, "party"), st::uuid_of(&inv, "owed_unit"))
    {
        let source = format!("void:{id}");
        sarbast_money::exchange::clear_residue(ctx, party, unit, &date, &source).await?;
    }
    Ok(json!({ "id": id.to_string(), "number": number }))
}

/// Let go of the payments of an invoice about to be voided. Their entries stand on the contact's
/// account already, so once the invoice is reversed they are the contact's credit; each can still
/// be voided on its own.
async fn free_payments(ctx: &Ctx, id: Uuid, inv: &Record) -> Result<()> {
    let of = json!({ "invoice": id.to_string() });
    let mut paid = records::list(ctx, &records::PAYMENT, Some(of.clone()), &[]).await?;
    paid.retain(|p| matches!(st::str_of(p, "state"), Some("posted" | "pending")));
    if paid.is_empty() {
        return Ok(());
    }
    let party = match st::uuid_of(inv, "party") {
        Some(p) => Some(st::get(ctx, "party", "party", p).await?),
        None => None,
    };
    if party.is_none_or(|p| st::str_of(&p, "code") == Some(WALK_IN)) {
        return Err(field_err(
            Code::Validation,
            "keep_payments",
            "invoice.void.walk_in",
            "a customer without a name has no account to keep the money on; void the payments too",
        ));
    }
    // an instalment receipt also settles its plan, which ends with the invoice
    let plans = st::list_all(ctx, "money", "instalment_plan", Some(of), &[]).await?;
    if plans.iter().any(|p| st::str_of(p, "state") != Some("void")) {
        return Err(field_err(
            Code::Validation,
            "keep_payments",
            "invoice.void.plan",
            "this invoice is paid in instalments; void its receipts first",
        ));
    }
    for p in &paid {
        records::modify(ctx, &records::PAYMENT, st::id_of(p)?, |_| {
            st::rec(json!({ "invoice": null }))
        })
        .await?;
    }
    records::modify(ctx, &INVOICE, id, |_| {
        st::rec(json!({ "paid_minor": "0", "paid_doc_minor": "0" }))
    })
    .await?;
    Ok(())
}

/// `sb_trade.invoice.deliver` (`core.invoice.deliver`): `{id, date?}` -> `{id, number}`.
///
/// The goods of an invoice marked "delivery pending" have now been handed over or received.
/// Money and stock were booked with the invoice; this only records the hand-over.
pub async fn deliver(ctx: &Ctx, input: Value) -> Result<Value> {
    let (id, inv) = load(ctx, &input).await?;
    let number = st::str_of(&inv, "number").unwrap_or("").to_string();
    let state = st::str_of(&inv, "state").unwrap_or("draft").to_string();
    if state == "void" || inv.get("delivery_pending").and_then(Value::as_bool) != Some(true) {
        return Err(Code::BadTransition.with(
            "this invoice has no delivery waiting".to_string(),
            &[("from", state), ("to", "delivered".into())],
        ));
    }
    let date = match in_str(&input, "date") {
        Some(d) => sarbast_posting::posting::check_date(d)
            .map_err(|_| field_err(Code::Validation, "date", "validation", "bad date"))?,
        None => sarbast_posting::clock::today(ctx).await?,
    };
    records::modify(ctx, &INVOICE, id, |_| {
        st::rec(json!({ "delivery_pending": false, "delivered_date": date }))
    })
    .await?;
    Ok(json!({ "id": id.to_string(), "number": number }))
}

/// `sb_trade.invoice.set_receiver` (`core.invoice.set_receiver`): `{id, name}` -> `{id, number}`.
///
/// Who took the goods. A name only, so it can be set on a posted invoice; empty clears it.
pub async fn set_receiver(ctx: &Ctx, input: Value) -> Result<Value> {
    let (id, inv) = load(ctx, &input).await?;
    let number = st::str_of(&inv, "number").unwrap_or("").to_string();
    let name = in_str(&input, "name")
        .map(str::trim)
        .filter(|n| !n.is_empty());
    if name.is_some_and(|n| n.chars().count() > 100) {
        return Err(field_err(
            Code::Validation,
            "name",
            "validation",
            "at most 100 characters",
        ));
    }
    records::modify(ctx, &INVOICE, id, |_| {
        st::rec(json!({ "receiver_name": name }))
    })
    .await?;
    Ok(json!({ "id": id.to_string(), "number": number }))
}

/// What `convert` may still set on a draft: the contact of one saved without a name, the day of
/// the sale (a quotation becomes a sale of that day) and the day it is to be paid by.
async fn name_draft(ctx: &Ctx, input: &Value, id: Uuid, inv: Record) -> Result<Record> {
    let mut patch = serde_json::Map::new();
    if let Some(p) = in_str(input, "party_id") {
        let party = Uuid::parse_str(p).ok();
        let now = st::uuid_of(&inv, "party").unwrap_or_default();
        if party != Some(now) {
            let held = st::get(ctx, "party", "party", now).await?;
            let new = match party {
                Some(p) => st::get(ctx, "party", "party", p).await.ok(),
                None => None,
            };
            if st::str_of(&held, "code") != Some(WALK_IN) || new.is_none() {
                return Err(field_err(
                    Code::Validation,
                    "party_id",
                    "validation",
                    "only a draft without a name can be given a contact",
                ));
            }
            patch.insert("party".into(), json!(p));
        }
    }
    let due = date_part(&inv, "due_date");
    let mut sold_on = date_part(&inv, "date");
    if let Some(day) = in_str(input, "date") {
        sold_on = sarbast_posting::posting::check_date(day)
            .map_err(|_| field_err(Code::Validation, "date", "validation", "bad date"))?;
        if !due.is_empty() && due < sold_on {
            patch.insert("due_date".into(), json!(sold_on));
        }
        patch.insert("date".into(), json!(sold_on));
    }
    if let Some(day) = in_str(input, "due_date") {
        let day = sarbast_posting::posting::check_date(day)
            .map_err(|_| field_err(Code::Validation, "due_date", "validation", "bad date"))?;
        if day < sold_on {
            return Err(field_err(
                Code::Validation,
                "due_date",
                "validation",
                "the due date cannot be before the invoice date",
            ));
        }
        patch.insert("due_date".into(), json!(day));
    }
    if patch.is_empty() {
        return Ok(inv);
    }
    records::modify(ctx, &INVOICE, id, |_| st::rec(Value::Object(patch.clone()))).await?;
    st::get(ctx, APP, "invoice", id).await
}

/// `sb_trade.invoice.convert` (`core.invoice.convert`): `{id, over_limit_ok?}` -> `{id, number}`.
///
/// A draft (proforma) is posted as it stands. A posted invoice goes back to a proforma: it is
/// voided, the books keeping both documents, and the same lines are saved as a new draft.
pub async fn convert(ctx: &Ctx, input: Value) -> Result<Value> {
    sotun_engine::unit(ctx, boxed_convert(ctx, input)).await
}

#[inline(never)]
fn boxed_convert<'a>(
    ctx: &'a Ctx,
    input: Value,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value>> + Send + 'a>> {
    Box::pin(convert_in_unit(ctx, input))
}

async fn convert_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    if let Some(id) = in_uuid(&input, "id") {
        hold(ctx, id).await?;
    }
    let (id, inv) = load(ctx, &input).await?;
    let number = st::str_of(&inv, "number").unwrap_or("").to_string();
    let state = st::str_of(&inv, "state").unwrap_or("draft").to_string();
    let kind = st::str_of(&inv, "kind").unwrap_or("sale").to_string();
    let party = st::uuid_of(&inv, "party");
    let return_of = st::uuid_of(&inv, "return_of");
    let date = date_part(&inv, "date");
    let due = date_part(&inv, "due_date");
    let rows = lines_of(ctx, id).await?;
    if state == "posted" {
        check_may_undo(ctx)?;
        // The club discount was spread over the line discounts; the new draft starts from the
        // pre-club discounts (the void refunds the points, and they can be spent again on re-post).
        let takes = match party {
            Some(p) if kind == "sale" => sarbast_party::club::redeem_takes(ctx, p, id)
                .await
                .unwrap_or_default(),
            _ => Vec::new(),
        };
        void(ctx, json!({ "id": id.to_string() })).await?;
        let lines: Vec<Value> = rows
            .iter()
            .enumerate()
            .map(|(i, l)| {
                let back = takes.get(i).copied().unwrap_or(0);
                line_input(l, back)
            })
            .collect();
        let mut draft = json!({
            "kind": kind,
            "party_id": party.map(|p| p.to_string()),
            "date": date,
            "lines": lines,
            "post": false,
            "delivery_pending": inv.get("delivery_pending").and_then(Value::as_bool) == Some(true),
            "tax_exempt": st::minor_of(&inv, "tax_minor") == 0,
            "warehouse_id": st::uuid_of(&inv, "warehouse").map(|w| w.to_string()),
            "discount_minor": st::minor_of(&inv, "spread_minor").to_string(),
        });
        if let Some(u) = st::uuid_of(&inv, "doc_unit") {
            let u = st::get(ctx, "ledger", "unit", u).await?;
            draft["doc_unit"] = json!(st::str_of(&u, "code"));
            draft["rate"] = json!(st::str_of(&inv, "rate"));
            draft["owed_in_doc"] = json!(st::uuid_of(&inv, "owed_unit").is_some());
        }
        if !due.is_empty() {
            draft["due_date"] = json!(due);
        }
        crate::extra::Extra::input(&inv, &mut draft);
        if let Some(n) = st::str_of(&inv, "notes") {
            draft["notes"] = json!(n);
        }
        if let Some(o) = return_of {
            draft["return_of"] = json!(o.to_string());
        }
        return save(ctx, draft).await;
    }
    if state != "draft" {
        return Err(Code::BadTransition.with(
            format!("a {state} invoice cannot be converted"),
            &[("from", state.clone()), ("to", "posted".into())],
        ));
    }
    let inv = name_draft(ctx, &input, id, inv).await?;
    let mut d = stored_draft(ctx, &inv, &rows).await?;
    // a foreign-currency draft sold on another day is booked at that day's rate
    if d.doc.is_some() && (d.date != date || input.get("rate").is_some()) {
        Box::pin(rerate(ctx, &input, id, &mut d, &rows)).await?;
    }
    if d.total <= 0 {
        return Err(field_err(
            Code::Validation,
            "lines",
            "validation",
            "a posted invoice needs a total above zero",
        ));
    }
    if let Some(original) = d.return_of {
        hold(ctx, original).await?;
        let asked: Vec<(usize, String, Decimal)> = d
            .lines
            .iter()
            .enumerate()
            .map(|(i, l)| (i, line_key(l.item, &l.name), l.qty))
            .collect();
        let errs = check_return(ctx, &d.kind, party, original, &asked, Some(id)).await?;
        if let Some(first) = errs.first() {
            let mut e = Code::Validation.with(first.message.clone(), &[]);
            e.errors = errs;
            return Err(e);
        }
    }
    check_stock(ctx, &d).await?;
    let payments = crate::invoice_edit::payments_input(&input, true)?;
    let over_ok =
        input.get("over_limit_ok").and_then(Value::as_bool) == Some(true) || !payments.is_empty();
    if d.kind == "sale"
        && !over_ok
        && sarbast_party::party::over_credit_limit(ctx, d.party, d.total).await?
    {
        return Err(field_err(
            Code::Validation,
            "party_id",
            "party.credit_limit_exceeded",
            "this sale takes the party above its credit limit",
        ));
    }
    post_invoice(ctx, id, &number, &d).await?;
    club_after_post(ctx, id, &d).await;
    crate::invoice_edit::settle(ctx, id, &d, &payments).await?;
    clear_return_residue(ctx, id, &d).await?;
    if d.kind == "sale"
        && !payments.is_empty()
        && input.get("over_limit_ok").and_then(Value::as_bool) != Some(true)
        && sarbast_party::party::above_credit_limit(ctx, d.party).await?
    {
        return Err(field_err(
            Code::Validation,
            "party_id",
            "party.credit_limit_exceeded",
            "this sale takes the party above its credit limit",
        ));
    }
    Ok(json!({ "id": id.to_string(), "number": number }))
}

/// Work the base amounts of a stored foreign-currency draft out again at the rate of `d.date`
/// (typed in `input`, else the company's): the document amounts stand. Written back to the draft.
async fn rerate(ctx: &Ctx, input: &Value, id: Uuid, d: &mut Draft, rows: &[Record]) -> Result<()> {
    let Some(old) = d.doc.take() else {
        return Ok(());
    };
    let owed = old.owed.is_some();
    if owed {
        for (l, r) in d.lines.iter_mut().zip(rows) {
            l.price = st::minor_of(r, "doc_price_minor");
            l.discount = st::minor_of(r, "doc_discount_minor");
            l.total = st::minor_of(r, "doc_total_minor");
            l.tax = line_tax_checked(l.total, l.tax_rate)?;
        }
        d.subtotal = d.lines.iter().map(|l| l.total + l.discount).sum();
        d.discount = d.lines.iter().map(|l| l.discount).sum();
        d.tax = d.lines.iter().map(|l| l.tax).sum();
        d.total = d.subtotal - d.discount + d.tax;
    }
    let mut rated = input.clone();
    rated["doc_unit"] = json!(old.rate.doc_unit);
    let mut c = doc_currency(ctx, &rated, &d.date, d.total)
        .await?
        .ok_or_else(Error::internal)?;
    if owed {
        c = owe_in_doc(ctx, d, c).await?;
    }
    d.doc = Some(c);
    if owed && let Some(mut e) = d.extra.take() {
        e.owe_again(ctx, d).await?;
        d.extra = Some(e);
    }
    let c = d.doc.as_ref().ok_or_else(Error::internal)?;
    let mut head = json!({
        "subtotal_minor": d.subtotal.to_string(),
        "discount_minor": d.discount.to_string(),
        "tax_minor": d.tax.to_string(),
        "total_minor": d.total.to_string(),
        "rate": c.rate.rate,
        "rate_source": c.rate.source,
        "rate_date": c.rate.date,
        "rate_at": c.rate.at,
        "doc_total_minor": c.total_minor.to_string(),
    });
    if let Some(e) = &d.extra {
        e.store(&mut head);
    }
    records::modify(ctx, &INVOICE, id, |_| st::rec(head.clone())).await?;
    if owed {
        for (l, r) in d.lines.iter().zip(rows) {
            let patch = json!({
                "unit_price_minor": l.price.to_string(),
                "discount_minor": l.discount.to_string(),
                "tax_minor": l.tax.to_string(),
                "line_total_minor": l.total.to_string(),
            });
            records::modify(ctx, &INVOICE_LINE, st::id_of(r)?, |_| {
                st::rec(patch.clone())
            })
            .await?;
        }
    }
    Ok(())
}

/// A stored line as `sb_trade.invoice.save` takes it, in the currency it was typed in. `back` is
/// the club share of its discount, which the void has already given back as points.
fn line_input(l: &Record, back: i128) -> Value {
    let owed = !matches!(l.get("doc_total_minor"), None | Some(Value::Null));
    let (price, discount) = if owed {
        ("doc_price_minor", "doc_discount_minor")
    } else {
        ("unit_price_minor", "discount_minor")
    };
    let own = st::minor_of(l, discount) - st::minor_of(l, "spread_minor") - back;
    let size = dec_of(l, "pack_size");
    let mut out = json!({
        "item_id": st::uuid_of(l, "item").map(|i| i.to_string()),
        "description": st::str_of(l, "description"),
        "qty": dec_str(dec_of(l, "qty")),
        "unit_price_minor": st::minor_of(l, price).to_string(),
        "discount_minor": own.max(0).to_string(),
        "settle_date": st::str_of(l, "settle_date"),
        "seller_id": st::uuid_of(l, "seller").map(|i| i.to_string()),
        "warehouse_id": st::uuid_of(l, "warehouse").map(|i| i.to_string()),
        "return_seq": l.get("return_seq"),
    });
    if has_rate(l) {
        out["tax_rate"] = json!(dec_str(dec_of(l, "tax_rate")));
    }
    if size > Decimal::ZERO {
        out["pack"] = json!(true);
        out["pack_size"] = json!(dec_str(size));
        out["pack_label"] = json!(st::str_of(l, "pack_label"));
        out["qty"] = json!(dec_str((dec_of(l, "qty") / size).normalize()));
        out["unit_price_minor"] = json!(st::minor_of(l, "pack_price_minor").to_string());
    }
    out
}

/// A stored draft as it is about to be posted: the amounts stand as they were saved.
async fn stored_draft(ctx: &Ctx, inv: &Record, rows: &[Record]) -> Result<Draft> {
    let ids: Vec<Uuid> = rows.iter().filter_map(|r| st::uuid_of(r, "item")).collect();
    let items = by_id(ctx, "stock", "item", &ids).await?;
    let mut lines = Vec::new();
    for l in rows {
        let item = st::uuid_of(l, "item");
        let rec = item.and_then(|i| items.get(&i));
        if item.is_some() && rec.is_none() {
            return Err(field_err(
                Code::Validation,
                "lines",
                "invoice.line.item_required",
                "an item of this draft no longer exists",
            ));
        }
        lines.push(Line {
            item,
            name: rec
                .and_then(|r| st::str_of(r, "name"))
                .or_else(|| st::str_of(l, "description"))
                .unwrap_or("")
                .to_string(),
            told: st::str_of(l, "description").map(str::to_string),
            tracked: rec.is_some_and(tracked),
            qty: dec_of(l, "qty"),
            price: st::minor_of(l, "unit_price_minor"),
            discount: st::minor_of(l, "discount_minor"),
            total: st::minor_of(l, "line_total_minor"),
            tax: st::minor_of(l, "tax_minor"),
            settle: st::str_of(l, "settle_date").map(str::to_string),
            seller: st::uuid_of(l, "seller"),
            warehouse: st::uuid_of(l, "warehouse"),
            tax_rate: dec_of(l, "tax_rate"),
            spread: st::minor_of(l, "spread_minor"),
            pack: None,
            doc: None,
            return_seq: l.get("return_seq").and_then(Value::as_i64),
        });
    }
    let doc = match (st::uuid_of(inv, "doc_unit"), st::str_of(inv, "rate")) {
        (Some(unit), Some(rate)) => {
            let u = st::get(ctx, "ledger", "unit", unit).await?;
            Some(DocCur {
                unit,
                rate: sarbast_posting::DocRate {
                    doc_unit: st::str_of(&u, "code").unwrap_or("").to_string(),
                    rate: rate.to_string(),
                    source: st::str_of(inv, "rate_source")
                        .unwrap_or("manual")
                        .to_string(),
                    date: Some(date_part(inv, "rate_date")).filter(|d| !d.is_empty()),
                    at: st::str_of(inv, "rate_at").map(str::to_string),
                },
                total_minor: st::minor_of(inv, "doc_total_minor"),
                owed: st::uuid_of(inv, "owed_unit").map(|_| Owed {
                    subtotal: st::minor_of(inv, "doc_subtotal_minor"),
                    discount: st::minor_of(inv, "doc_discount_minor"),
                    tax: st::minor_of(inv, "doc_tax_minor"),
                }),
            })
        }
        _ => None,
    };
    let due = date_part(inv, "due_date");
    Ok(Draft {
        kind: st::str_of(inv, "kind").unwrap_or("sale").to_string(),
        party: st::uuid_of(inv, "party").unwrap_or_default(),
        date: date_part(inv, "date"),
        due_date: (!due.is_empty()).then_some(due),
        notes: None,
        manual_number: None,
        post: true,
        delivery_pending: inv.get("delivery_pending").and_then(Value::as_bool) == Some(true),
        return_of: st::uuid_of(inv, "return_of"),
        subtotal: st::minor_of(inv, "subtotal_minor"),
        discount: st::minor_of(inv, "discount_minor"),
        tax: st::minor_of(inv, "tax_minor"),
        total: st::minor_of(inv, "total_minor"),
        spread: st::minor_of(inv, "spread_minor"),
        warehouse: st::uuid_of(inv, "warehouse"),
        lines,
        club_redeem: 0,
        club_takes: Vec::new(),
        replaces: None,
        doc,
        extra: crate::extra::Extra::stored(ctx, inv).await?,
        taken_over: false,
    })
}

fn pay_status(total: i128, paid: i128) -> &'static str {
    if total > 0 && paid >= total {
        "paid"
    } else if paid > 0 {
        "partial"
    } else {
        "unpaid"
    }
}

pub(crate) fn summary(r: &Record, parties: &HashMap<Uuid, Record>, unit: &str) -> Value {
    let party = st::uuid_of(r, "party");
    let total = st::minor_of(r, "total_minor");
    let paid = st::minor_of(r, "paid_minor");
    let date = date_part(r, "date");
    let due = date_part(r, "due_date");
    json!({
        "id": r.get("id").cloned().unwrap_or(Value::Null),
        "number": st::str_of(r, "number").unwrap_or(""),
        "kind": st::str_of(r, "kind").unwrap_or(""),
        "date": date,
        "due_date": if due.is_empty() { date.clone() } else { due },
        "party_id": party.map(|p| p.to_string()).unwrap_or_default(),
        "party_name": name_of(parties, party),
        "total": money(unit, total),
        "paid": money(unit, paid),
        "status": st::str_of(r, "state").unwrap_or("draft"),
        "pay_status": pay_status(total, paid),
        "delivery_pending": r.get("delivery_pending").and_then(Value::as_bool) == Some(true),
        "delivered_date": date_part(r, "delivered_date"),
        "receiver_name": st::str_of(r, "receiver_name"),
        "party_no": st::str_of(r, "party_no"),
        "edits": r.get("edits").and_then(Value::as_i64).unwrap_or(0),
    })
}

/// `sb_trade.invoice.list` (`core.invoice.list`): `{kind?}` -> `InvoiceSummary[]`, newest first.
pub async fn list(ctx: &Ctx, input: Value) -> Result<Value> {
    let filter = match in_str(&input, "kind") {
        Some(k) if KINDS.contains(&k) => Some(json!({ "kind": k })),
        Some(_) => {
            return Err(field_err(
                Code::Validation,
                "kind",
                "validation",
                "unknown invoice kind",
            ));
        }
        None => None,
    };
    let mut rows = st::list_all(ctx, APP, "invoice", filter, &["-date", "-number"]).await?;
    rows.retain(|r| {
        st::uuid_of(r, "replaced_by").is_none()
            && check_sales_side(ctx, st::str_of(r, "kind").unwrap_or("")).is_ok()
    });
    let mut ids: Vec<Uuid> = rows
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    ids.sort();
    ids.dedup();
    let parties = by_id(ctx, "party", "party", &ids).await?;
    let unit = base_unit_code(ctx).await?;
    Ok(Value::Array(
        rows.iter().map(|r| summary(r, &parties, &unit)).collect(),
    ))
}

/// `sb_trade.invoice.get` (`core.invoice.get`): `{id}` -> `Invoice`.
pub async fn get(ctx: &Ctx, input: Value) -> Result<Value> {
    let (id, inv) = load(ctx, &input).await?;
    let unit = base_unit_code(ctx).await?;
    let parties = by_id(
        ctx,
        "party",
        "party",
        &st::uuid_of(&inv, "party").into_iter().collect::<Vec<_>>(),
    )
    .await?;
    let rows = st::list_all(
        ctx,
        APP,
        "invoice_line",
        Some(json!({ "invoice": id.to_string() })),
        &["seq"],
    )
    .await?;
    let mut item_ids: Vec<Uuid> = rows.iter().filter_map(|r| st::uuid_of(r, "item")).collect();
    item_ids.sort();
    item_ids.dedup();
    let items = by_id(ctx, "stock", "item", &item_ids).await?;
    let mut seller_ids: Vec<Uuid> = rows
        .iter()
        .filter_map(|r| st::uuid_of(r, "seller"))
        .collect();
    seller_ids.sort();
    seller_ids.dedup();
    let sellers = by_id(ctx, "party", "party", &seller_ids).await?;
    let head_place = st::uuid_of(&inv, "warehouse");
    let mut place_ids: Vec<Uuid> = rows
        .iter()
        .filter_map(|r| st::uuid_of(r, "warehouse"))
        .chain(head_place)
        .collect();
    place_ids.sort();
    place_ids.dedup();
    let places = by_id(ctx, "stock", "warehouse", &place_ids).await?;
    let owed_code = match st::uuid_of(&inv, "owed_unit") {
        Some(u) => {
            st::str_of(&st::get(ctx, "ledger", "unit", u).await?, "code").map(str::to_string)
        }
        None => None,
    };
    let takes = match st::uuid_of(&inv, "party") {
        Some(p) if st::str_of(&inv, "kind") == Some("sale") => {
            sarbast_party::club::redeem_takes(ctx, p, id)
                .await
                .unwrap_or_default()
        }
        _ => Vec::new(),
    };
    let lines: Vec<Value> = rows
        .iter()
        .enumerate()
        .map(|(n, l)| {
            let item = st::uuid_of(l, "item");
            let rec = item.and_then(|i| items.get(&i));
            let name = rec
                .and_then(|r| st::str_of(r, "name"))
                .or_else(|| st::str_of(l, "description"))
                .unwrap_or("");
            let seller = st::uuid_of(l, "seller");
            json!({
                "seq": l.get("seq").cloned().unwrap_or(Value::Null),
                "return_seq": l.get("return_seq"),
                "seller_id": seller.map(|i| i.to_string()),
                "seller_name": seller
                    .and_then(|i| sellers.get(&i))
                    .and_then(|r| st::str_of(r, "name"))
                    .unwrap_or(""),
                "has_photo": l.get("photo").is_some_and(|v| !v.is_null()),
                "item_id": item.map(|i| i.to_string()).unwrap_or_default(),
                "item_name": name,
                "item_code": rec.and_then(|r| st::str_of(r, "code")).unwrap_or(""),
                "unit_label": rec.and_then(|r| st::str_of(r, "unit_label")).unwrap_or(""),
                "unit": ui_unit(rec.and_then(|r| st::str_of(r, "uom"))),
                "qty": dec_str(dec_of(l, "qty")),
                "unit_price": money(&unit, st::minor_of(l, "unit_price_minor")),
                "discount": money(&unit, st::minor_of(l, "discount_minor")),
                "total": money(&unit, st::minor_of(l, "line_total_minor")),
                "description": st::str_of(l, "description").unwrap_or(""),
                "warehouse_id": st::uuid_of(l, "warehouse").or(head_place).map(|i| i.to_string()),
                "warehouse_name": name_of(&places, st::uuid_of(l, "warehouse").or(head_place)),
                "tax": money(&unit, st::minor_of(l, "tax_minor")),
                "tax_rate": has_rate(l).then(|| dec_str(dec_of(l, "tax_rate"))),
                "doc_total": owed_code.as_deref()
                    .map(|c| money(c, st::minor_of(l, "doc_total_minor"))),
                "doc_unit_price": owed_code.as_deref()
                    .map(|c| money(c, st::minor_of(l, "doc_price_minor"))),
                "doc_discount": owed_code.as_deref()
                    .map(|c| money(c, st::minor_of(l, "doc_discount_minor"))),
                // the line as it was typed: what the edit form and a copy start from
                "input": line_input(l, takes.get(n).copied().unwrap_or(0)),
            })
        })
        .collect();
    let pays = st::list_all(
        ctx,
        "money",
        "payment",
        Some(json!({ "invoice": id.to_string(), "state": "posted" })),
        &["date"],
    )
    .await?;
    let box_ids: Vec<Uuid> = pays
        .iter()
        .filter_map(|p| st::uuid_of(p, "cash_account"))
        .collect();
    let boxes = by_id(ctx, "money", "cash_account", &box_ids).await?;
    let mut units = sarbast_money::common::Units::default();
    let mut codes = Vec::new();
    for p in &pays {
        codes.push(match st::uuid_of(p, "unit") {
            Some(u) => units.code(ctx, u).await?,
            None => unit.clone(),
        });
    }
    // the cheques among them, so their fate can be told from the invoice
    let mut cheques = HashMap::new();
    for p in &pays {
        if st::str_of(p, "method") != Some("cheque") {
            continue;
        }
        let Some(pid) = st::id_of(p).ok() else {
            continue;
        };
        let of = json!({ "payment": pid.to_string() });
        if let Some(c) = st::find_one(ctx, "money", "cheque", of).await? {
            cheques.insert(
                pid,
                json!({ "id": st::id_of(&c)?, "status": st::str_of(&c, "status").unwrap_or("on_hand"),
                        "direction": st::str_of(&c, "direction").unwrap_or("received") }),
            );
        }
    }
    let payments: Vec<Value> = pays
        .iter()
        .zip(&codes)
        .map(|(p, code)| {
            // money of another currency than the debt: what it paid off
            let settled = st::minor_of(p, "settled_minor");
            json!({
                "cheque": st::id_of(p).ok().and_then(|i| cheques.get(&i)),
                "settled": (settled > 0).then(|| money(owed_code.as_deref().unwrap_or(&unit), settled)),
                "id": p.get("id").cloned().unwrap_or(Value::Null),
                "number": st::str_of(p, "number").unwrap_or(""),
                "date": date_part(p, "date"),
                "method": st::str_of(p, "method").unwrap_or("cash"),
                "account_name": name_of(&boxes, st::uuid_of(p, "cash_account")),
                "amount": money(code, st::minor_of(p, "amount_minor")),
                "reference": st::str_of(p, "reference").unwrap_or(""),
            })
        })
        .collect();
    let mut out = summary(&inv, &parties, &unit);
    out["lines"] = Value::Array(lines);
    out["subtotal"] = money(&unit, st::minor_of(&inv, "subtotal_minor"));
    out["discount"] = money(&unit, st::minor_of(&inv, "discount_minor"));
    if !takes.is_empty() {
        out["club_discount"] = money(&unit, takes.iter().sum());
    }
    out["tax"] = money(&unit, st::minor_of(&inv, "tax_minor"));
    out["notes"] = json!(st::str_of(&inv, "notes").unwrap_or(""));
    if let Some(du) = st::uuid_of(&inv, "doc_unit") {
        let du_rec = st::get(ctx, "ledger", "unit", du).await?;
        let code = st::str_of(&du_rec, "code").unwrap_or("").to_string();
        out["doc_unit"] = json!(code);
        out["rate"] = json!(st::str_of(&inv, "rate"));
        out["rate_source"] = json!(st::str_of(&inv, "rate_source"));
        out["rate_at"] = inv.get("rate_at").cloned().unwrap_or(Value::Null);
        out["doc_total"] = money(&code, st::minor_of(&inv, "doc_total_minor"));
        if owed_code.is_some() {
            out["owed_unit"] = json!(code);
            for (k, f) in [
                ("doc_subtotal", "doc_subtotal_minor"),
                ("doc_discount", "doc_discount_minor"),
                ("doc_tax", "doc_tax_minor"),
                ("paid_doc", "paid_doc_minor"),
            ] {
                out[k] = money(&code, st::minor_of(&inv, f));
            }
        }
    }
    out["warehouse_id"] = json!(head_place.map(|w| w.to_string()));
    out["warehouse_name"] = json!(name_of(&places, head_place));
    out["spread_minor"] = json!(st::minor_of(&inv, "spread_minor").to_string());
    out["extra"] = crate::extra::Extra::out(&inv);
    out["replaces"] = json!(st::uuid_of(&inv, "replaces").map(|w| w.to_string()));
    out["replaced_by"] = json!(st::uuid_of(&inv, "replaced_by").map(|w| w.to_string()));
    out["payments"] = Value::Array(payments);
    let moved = moves::moves_of(ctx, SOURCE, id).await?;
    let item_ids: Vec<Uuid> = moved
        .iter()
        .filter_map(|m| st::uuid_of(m, "item"))
        .collect();
    let items = by_id(ctx, "stock", "item", &item_ids).await?;
    let wh_ids: Vec<Uuid> = moved
        .iter()
        .filter_map(|m| st::uuid_of(m, "warehouse"))
        .collect();
    let whs = by_id(ctx, "stock", "warehouse", &wh_ids).await?;
    let text_of = |map: &HashMap<Uuid, Record>, id: Option<Uuid>| {
        id.and_then(|i| map.get(&i))
            .and_then(|r| st::str_of(r, "name"))
            .unwrap_or("")
            .to_string()
    };
    out["moves"] = moved
        .iter()
        .map(|m| {
            json!({
                "id": m.get("id"),
                "number": st::str_of(m, "doc_no").unwrap_or(""),
                "date": date_part(m, "date"),
                "item_name": text_of(&items, st::uuid_of(m, "item")),
                "warehouse_name": text_of(&whs, st::uuid_of(m, "warehouse")),
                "direction": st::str_of(m, "direction").unwrap_or("out"),
                "qty": dec_str(dec_of(m, "qty")),
            })
        })
        .collect();
    // what the printed paper says about the buyer, in the money the debt is owed in
    let buyer = st::uuid_of(&inv, "party").and_then(|p| parties.get(&p).map(|r| (p, r)));
    out["buyer"] = match buyer {
        Some((p, r)) => {
            let code = owed_code.as_deref().unwrap_or(&unit);
            let paid_by: Vec<String> = pays
                .iter()
                .filter_map(|r| st::id_of(r).ok())
                .map(|i| i.to_string())
                .collect();
            // a draft is not in the books yet; a void document has no balance to tell
            let at = match out["status"].as_str() {
                Some("draft") => Some(None),
                Some("posted") => st::uuid_of(&inv, "journal_entry").map(Some),
                _ => None,
            };
            let previous = match at {
                Some(e) => {
                    let n = sarbast_party::party::balance_before(ctx, p, code, e, &paid_by).await?;
                    Some(money(code, n))
                }
                None => None,
            };
            json!({
                "phone": st::str_of(r, "phone").unwrap_or(""),
                "address": st::str_of(r, "address").unwrap_or(""),
                "city": st::str_of(r, "city").unwrap_or(""),
                "previous": previous,
            })
        }
        None => Value::Null,
    };
    out["return_of"] = match st::uuid_of(&inv, "return_of") {
        Some(o) => {
            let original = st::get(ctx, APP, "invoice", o).await?;
            json!({ "id": o.to_string(), "number": st::str_of(&original, "number").unwrap_or("") })
        }
        None => Value::Null,
    };
    let kind = st::str_of(&inv, "kind").unwrap_or("");
    let (mut returns, mut left) = (Vec::new(), Vec::new());
    if !is_return(kind) && st::str_of(&inv, "state") == Some("posted") {
        returns = returns_of(ctx, id)
            .await?
            .iter()
            .map(|r| summary(r, &parties, &unit))
            .collect();
        left = returnable(ctx, id, None)
            .await?
            .into_iter()
            .filter(|(_, q)| *q > Decimal::ZERO)
            .map(|(k, q)| match k.strip_prefix("text:") {
                Some(w) => json!({ "item_id": "", "description": w, "qty": dec_str(q) }),
                None => json!({ "item_id": k, "qty": dec_str(q) }),
            })
            .collect();
    }
    if !left.is_empty()
        // every edition: what is left is counted line by line, whatever prices the return
        && let Some(origin) = returns::Origin::load(ctx, id, None, true).await?
        && let Some(lines) = out["lines"].as_array_mut()
    {
        for (line, qty) in lines.iter_mut().zip(origin.left()) {
            line["returnable_qty"] = json!(dec_str(qty));
        }
    }
    // only for those who may see cost: the figure is not sent to anyone else
    if let Some(p) = crate::invoice_profit::of(ctx, &inv, &rows, &items).await? {
        out["profit"] = money(&unit, p);
    }
    out["returns"] = Value::Array(returns);
    out["returnable"] = Value::Array(left);
    Ok(out)
}

/// The line `seq` of the invoice `id`.
async fn line_at(ctx: &Ctx, input: &Value) -> Result<Uuid> {
    let (id, _) = load(ctx, input).await?;
    let seq = input.get("seq").and_then(Value::as_i64).unwrap_or(0);
    for l in lines_of(ctx, id).await? {
        if l.get("seq").and_then(Value::as_i64) == Some(seq) {
            return st::id_of(&l);
        }
    }
    Err(field_err(
        Code::NotFound,
        "seq",
        "not_found",
        "the invoice has no such line",
    ))
}

/// `sb_trade.invoice.line_photo` (`core.invoice.line_photo`): `{id, seq}` -> `{data_url}`.
pub async fn line_photo(ctx: &Ctx, input: Value) -> Result<Value> {
    let line = line_at(ctx, &input).await?;
    sarbast_party::util::photo(ctx, APP, "invoice_line", line).await
}

/// `sb_trade.invoice.set_line_photo`: `{id, seq, photo}`; no photo removes it.
pub async fn set_line_photo(ctx: &Ctx, input: Value) -> Result<Value> {
    let line = line_at(ctx, &input).await?;
    sarbast_party::util::set_photo(ctx, APP, "invoice_line", line, &input).await
}

/// An invoice of another program, already worked out there (see [`take_over`]). Amounts are minor
/// units of the base currency; `doc` holds the same amounts in the currency the party owes.
pub struct Ready {
    pub kind: &'static str,
    pub number: String,
    pub party: Uuid,
    pub date: String,
    pub due_date: Option<String>,
    pub notes: Option<String>,
    /// `draft`, `posted` or `void`.
    pub state: &'static str,
    pub warehouse: Option<Uuid>,
    pub lines: Vec<ReadyLine>,
    /// The unit, the frozen rate and the discount and tax of the whole document in that unit.
    pub doc: Option<(Uuid, sarbast_posting::DocRate, i128, i128)>,
}

/// One line of a [`Ready`] invoice; `total` is after the discount and before the tax.
pub struct ReadyLine {
    pub item: Option<Uuid>,
    pub name: String,
    /// The goods really moved.
    pub moved: bool,
    pub qty: Decimal,
    pub price: i128,
    pub discount: i128,
    pub total: i128,
    pub tax: i128,
    pub tax_rate: Decimal,
    pub warehouse: Option<Uuid>,
    /// Price, discount and total in the document currency.
    pub doc: Option<(i128, i128, i128)>,
}

/// Book an invoice of another program as it stands: its own number, date and amounts, without
/// today's limits. For an import inside its own unit of work; the caller answers for the figures.
pub async fn take_over(ctx: &Ctx, r: Ready) -> Result<Uuid> {
    let number = manual_number(ctx, r.kind, &r.number).await?;
    let sum = |f: fn(&ReadyLine) -> i128| r.lines.iter().map(f).sum::<i128>();
    let (net, discount, tax) = (sum(|l| l.total), sum(|l| l.discount), sum(|l| l.tax));
    let doc = r.doc.map(|(unit, rate, discount, tax)| {
        let net: i128 = r.lines.iter().filter_map(|l| l.doc.map(|d| d.2)).sum();
        DocCur {
            unit,
            rate,
            total_minor: net + tax,
            owed: Some(Owed {
                subtotal: net + discount,
                discount,
                tax,
            }),
        }
    });
    let lines = r.lines.into_iter().map(|l| Line {
        item: l.item,
        name: l.name,
        told: None,
        tracked: l.moved,
        qty: l.qty,
        price: l.price,
        discount: l.discount,
        total: l.total,
        tax: l.tax,
        settle: None,
        seller: None,
        warehouse: l.warehouse,
        tax_rate: l.tax_rate,
        spread: 0,
        pack: None,
        return_seq: None,
        doc: l.doc.map(|(price, discount, total)| DocLine {
            price,
            discount,
            total,
        }),
    });
    let d = Draft {
        kind: r.kind.into(),
        party: r.party,
        date: r.date,
        due_date: r.due_date,
        notes: r.notes,
        manual_number: None,
        post: r.state == "posted",
        delivery_pending: false,
        return_of: None,
        replaces: None,
        lines: lines.collect(),
        subtotal: net + discount,
        discount,
        tax,
        total: net + tax,
        spread: 0,
        warehouse: r.warehouse,
        club_redeem: 0,
        club_takes: vec![],
        doc,
        extra: None,
        taken_over: true,
    };
    let id = store(ctx, &d, &number, None).await?;
    match r.state {
        "posted" => post_invoice(ctx, id, &number, &d).await?,
        "void" => {
            let void = |_: &Record| st::rec(json!({ "state": "void" }));
            records::modify(ctx, &INVOICE, id, void).await?;
        }
        _ => {}
    }
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minor_inputs() {
        assert_eq!(line_minor(&json!({"a": "12"}), "a"), Ok(Some(12)));
        assert_eq!(line_minor(&json!({"a": 7}), "a"), Ok(Some(7)));
        assert_eq!(line_minor(&json!({"a": " "}), "a"), Ok(None));
        assert_eq!(line_minor(&json!({}), "a"), Ok(None));
        assert_eq!(line_minor(&json!({"a": "-1"}), "a"), Err(()));
        assert_eq!(line_minor(&json!({"a": "1.5"}), "a"), Err(()));
        assert_eq!(line_minor(&json!({"a": true}), "a"), Err(()));
    }

    #[test]
    fn pay_states() {
        assert_eq!(pay_status(100, 0), "unpaid");
        assert_eq!(pay_status(100, 40), "partial");
        assert_eq!(pay_status(100, 100), "paid");
        assert_eq!(pay_status(0, 0), "unpaid");
    }

    #[test]
    fn signed_lines() {
        let mut v = Vec::new();
        add(&mut v, "IQD", keys::AR, 50, None);
        add(&mut v, "IQD", keys::SALES, -50, None);
        add(&mut v, "IQD", keys::COGS, 0, None);
        assert_eq!(v.len(), 2);
        assert_eq!(v[0].debit_minor, 50);
        assert_eq!(v[1].credit_minor, 50);
    }

    #[test]
    fn a_whole_discount_is_cut_without_losing_a_unit() {
        assert_eq!(spread_over(100, &[1, 1, 1]), vec![33, 33, 34]);
        assert_eq!(spread_over(7, &[0, 50, 50]), vec![0, 3, 4]);
        assert_eq!(spread_over(0, &[5]), vec![0]);
        assert_eq!(spread_over(5, &[]), Vec::<i128>::new());
    }

    #[test]
    fn stock_direction() {
        assert!(issues_stock("sale"));
        assert!(issues_stock("purchase_return"));
        assert!(!issues_stock("purchase"));
        assert!(!issues_stock("sale_return"));
    }
}
