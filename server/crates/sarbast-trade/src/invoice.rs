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
use sarbast_stock::item::{on_hand, tracked, ui_unit};
use sarbast_stock::moves::{self, Move};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, FieldError, Result};
use uuid::Uuid;

/// The YAML app that holds the invoice models.
pub const APP: &str = "trade";
/// `source_kind` of the stock moves and the journal entry of a posted invoice.
pub const SOURCE: &str = "trade.invoice";
/// `source_kind` of the stock moves that undo a voided (or failed) invoice.
pub const VOID_SOURCE: &str = "trade.invoice.void";
/// The invoice kinds.
pub const KINDS: [&str; 4] = ["sale", "purchase", "sale_return", "purchase_return"];
/// Upper bound of a unit price or discount in minor units.
const MAX_MINOR: i128 = 1_000_000_000_000_000;

/// True for the kinds that take stock out (sale, purchase return).
fn issues_stock(kind: &str) -> bool {
    kind == "sale" || kind == "purchase_return"
}

fn field_err(code: Code, path: &str, issue: &str, msg: &str) -> Error {
    code.error()
        .detail(msg.to_string())
        .with_errors(vec![FieldError::new(path, issue, msg)])
}

fn is_code(e: &Error, c: Code) -> bool {
    e.code.as_str() == c.as_str()
}

fn in_str<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn in_uuid(v: &Value, k: &str) -> Option<Uuid> {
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
async fn base_unit(ctx: &Ctx) -> Result<Option<Uuid>> {
    Ok(st::list(ctx, "setup", "company", None, &[], 1)
        .await?
        .first()
        .and_then(|c| st::uuid_of(c, "base_unit")))
}

/// Names (and `uom` for items) of records by id, read once per call.
async fn by_id(ctx: &Ctx, app: &str, model: &str, ids: &[Uuid]) -> Result<HashMap<Uuid, Record>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let list: Vec<String> = ids.iter().map(Uuid::to_string).collect();
    let rows = st::list_all(ctx, app, model, Some(json!({ "id": { "in": list } })), &[]).await?;
    Ok(rows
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
struct Line {
    item: Uuid,
    name: String,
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
}

/// A checked `InvoiceDraft`.
struct Draft {
    kind: String,
    party: Uuid,
    date: String,
    due_date: Option<String>,
    notes: Option<String>,
    /// A document number typed by the user instead of the series (TP-260).
    manual_number: Option<String>,
    post: bool,
    /// Money side agreed, goods not handed over yet (TP-040).
    delivery_pending: bool,
    /// The invoice a return takes back, when it names one.
    return_of: Option<Uuid>,
    lines: Vec<Line>,
    subtotal: i128,
    discount: i128,
    tax: i128,
    /// What the party owes: lines less discounts, plus tax.
    total: i128,
    /// Club points spent as a discount on this sale (already spread over the line discounts).
    club_redeem: i128,
    /// The share of that club discount taken from each line, in line order.
    club_takes: Vec<i128>,
    /// The document currency and frozen rate, when the invoice is told in a foreign currency.
    doc: Option<DocCur>,
}

/// The currency a document is told in when it is not the base one: the rate is frozen on the
/// invoice head and the journal entry; every amount of the books stays in the base unit.
struct DocCur {
    unit: Uuid,
    rate: sarbast_posting::DocRate,
    /// The invoice total in minor units of the document currency.
    total_minor: i128,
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
    }))
}

/// True for the two return kinds.
fn is_return(kind: &str) -> bool {
    kind == "sale_return" || kind == "purchase_return"
}

async fn lines_of(ctx: &Ctx, invoice: Uuid) -> Result<Vec<Record>> {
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
async fn returns_of(ctx: &Ctx, original: Uuid) -> Result<Vec<Record>> {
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
) -> Result<Vec<(Uuid, Decimal)>> {
    let mut left: Vec<(Uuid, Decimal)> = Vec::new();
    for l in lines_of(ctx, original).await? {
        let Some(item) = st::uuid_of(&l, "item") else {
            continue;
        };
        match left.iter_mut().find(|(i, _)| *i == item) {
            Some(n) => n.1 += dec_of(&l, "qty"),
            None => left.push((item, dec_of(&l, "qty"))),
        }
    }
    for r in returns_of(ctx, original).await? {
        let id = st::id_of(&r)?;
        if Some(id) == exclude {
            continue;
        }
        for l in lines_of(ctx, id).await? {
            let item = st::uuid_of(&l, "item");
            if let Some(n) = left.iter_mut().find(|(i, _)| Some(*i) == item) {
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
    lines: &[(usize, Uuid, Decimal)],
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
    for (i, item, qty) in lines {
        match left.iter_mut().find(|(it, _)| it == item) {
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
        None => None,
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
    let mut lines = Vec::new();
    let mut asked: Vec<(usize, Uuid, Decimal)> = Vec::new();
    // the shop may require a seller on every sale line (TP-072)
    let need_seller = kind == "sale"
        && st::list(ctx, "setup", "company", None, &[], 1)
            .await?
            .first()
            .is_some_and(|c| st::bool_of(c, "seller_required"));
    for (i, l) in raw.iter().enumerate() {
        let item = in_uuid(l, "item_id").and_then(|id| items.get(&id).map(|r| (id, r)));
        if item.is_none() {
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
        let (Some((item_id, rec)), Some(qty)) = (item, qty) else {
            continue;
        };
        // an item priced in another currency has no base-currency default: the line must carry a price
        let own_unit = if kind == "sale" || kind == "sale_return" {
            "price_unit"
        } else {
            "cost_unit"
        };
        if price.is_none() && st::str_of(rec, own_unit).is_some_and(|u| !u.is_empty()) {
            errs.push(FieldError::new(
                format!("lines.{i}.unit_price_minor"),
                "required",
                "this item is priced in another currency: enter the line price",
            ));
            continue;
        }
        // no price given: the item's sale price for sales, its current cost for purchases
        let price = price.unwrap_or_else(|| {
            if kind == "sale" || kind == "sale_return" {
                st::minor_of(rec, "sale_price_minor")
            } else {
                st::minor_of(rec, "cost_minor")
            }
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
        asked.push((i, item_id, qty));
        lines.push(Line {
            item: item_id,
            name: st::str_of(rec, "name").unwrap_or("").to_string(),
            tracked: tracked(rec),
            qty,
            price,
            discount,
            total: gross - discount,
            tax: 0,
            settle,
            seller,
        });
    }
    let return_of = match in_str(input, "return_of") {
        Some(s) => {
            let id = Uuid::parse_str(s).unwrap_or_else(|_| Uuid::nil());
            errs.extend(check_return(ctx, &kind, party, id, &asked, None).await?);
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
    let mut club_redeem: i128 = 0;
    let mut club_takes: Vec<i128> = Vec::new();
    if let Some(pts) = club_points_input(input) {
        match party {
            Some(p) if kind == "sale" && post => {
                let value = sarbast_party::club::redeem_value(ctx, p, pts).await?;
                let cap: i128 = lines.iter().map(|l| l.total).sum();
                if value > cap {
                    errs.push(FieldError::new(
                        "club_redeem_points",
                        "validation",
                        "the points are worth more than the invoice",
                    ));
                } else {
                    let mut left = value;
                    for l in &mut lines {
                        let take = left.min(l.total);
                        l.discount += take;
                        l.total -= take;
                        left -= take;
                        club_takes.push(take);
                    }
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
    let subtotal: i128 = lines.iter().map(|l| l.total + l.discount).sum();
    let discount: i128 = lines.iter().map(|l| l.discount).sum();
    let exempt = input.get("tax_exempt").and_then(Value::as_bool) == Some(true);
    let rate = if exempt {
        Decimal::ZERO
    } else {
        tax_rate(ctx).await?
    };
    for l in &mut lines {
        l.tax = line_tax_checked(l.total, rate)?;
    }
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
        lines,
        subtotal,
        discount,
        tax,
        total,
        club_redeem,
        club_takes,
        doc: None,
    })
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
    let mut need: Vec<(Uuid, usize, Decimal)> = Vec::new();
    for (i, l) in d.lines.iter().enumerate().filter(|(_, l)| l.tracked) {
        match need.iter_mut().find(|(item, _, _)| *item == l.item) {
            Some(n) => n.2 += l.qty,
            None => need.push((l.item, i, l.qty)),
        }
    }
    for (item, first, qty) in need {
        let have = on_hand(ctx, item).await?;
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
    d.doc = doc_currency(ctx, &input, &d.date, d.total).await?;
    sarbast_posting::limits::check_amount(ctx, d.total).await?;
    sarbast_posting::limits::check_discount(ctx, d.subtotal, d.discount).await?;
    sarbast_posting::limits::check_lines(ctx, d.lines.len()).await?;
    for l in &d.lines {
        sarbast_posting::limits::check_line_discount(ctx, l.total + l.discount, l.discount).await?;
    }
    if d.post {
        check_stock(ctx, &d).await?;
        let over_ok = input.get("over_limit_ok").and_then(Value::as_bool) == Some(true);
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
    }
    sarbast_posting::limits::check_doc_number(ctx, d.manual_number.is_some()).await?;
    let number = match &d.manual_number {
        Some(n) => manual_number(ctx, &d.kind, n).await?,
        None => number_for(ctx, &d.kind).await?,
    };
    let warehouse = moves::main_warehouse(ctx).await?;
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
    });
    if let Some(u) = base_unit(ctx).await? {
        head["unit"] = json!(u.to_string());
    }
    if let Some(c) = &d.doc {
        head["doc_unit"] = json!(c.unit.to_string());
        head["rate"] = json!(c.rate.rate);
        head["rate_source"] = json!(c.rate.source);
        head["doc_total_minor"] = json!(c.total_minor.to_string());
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
        let desc: String = l.name.chars().take(300).collect();
        let line = json!({
            "invoice": id.to_string(),
            "seq": i + 1,
            "item": l.item.to_string(),
            "description": desc,
            "qty": l.qty.to_string(),
            "unit_price_minor": l.price.to_string(),
            "discount_minor": l.discount.to_string(),
            "tax_minor": l.tax.to_string(),
            "line_total_minor": l.total.to_string(),
        });
        let mut line = line;
        if let Some(d) = &l.settle {
            line["settle_date"] = json!(d);
        }
        if let Some(s) = l.seller {
            line["seller"] = json!(s.to_string());
        }
        if let Err(e) = records::create(ctx, &INVOICE_LINE, st::rec(line)).await {
            discard(ctx, id).await;
            return Err(e);
        }
    }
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
    Ok(json!({ "id": id.to_string(), "number": number }))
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

/// Move the stock, post the journal entry and mark the invoice posted.
async fn post_invoice(ctx: &Ctx, id: Uuid, number: &str, d: &Draft) -> Result<()> {
    let unit = base_unit_code(ctx).await?;
    let mut done: Vec<Record> = Vec::new();
    let mut value: i128 = 0;
    let sold = match d.return_of {
        Some(original) if d.kind == "sale_return" => moves::moves_of(ctx, SOURCE, original).await?,
        _ => Vec::new(),
    };
    for (i, l) in d.lines.iter().enumerate().filter(|(_, l)| l.tracked) {
        let source_id = format!("{id}:{}", i + 1);
        let unit_cost = match d.kind.as_str() {
            // a purchase is stocked at its net line price per unit
            "purchase" => sarbast_posting::num::div_round_decimal(
                Decimal::from_i128_with_scale(l.total, 0),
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
            "sale_return" => match sold_cost(&sold, l.item) {
                Some(c) => c,
                None => st::minor_of(&st::get(ctx, "stock", "item", l.item).await?, "cost_minor"),
            },
            _ => 0,
        };
        let m = Move {
            date: &d.date,
            item: l.item,
            qty: l.qty,
            unit_cost_minor: unit_cost,
            source_kind: SOURCE,
            source_id: &source_id,
            doc_no: number,
            warehouse: None,
        };
        let res = if issues_stock(&d.kind) {
            moves::issue(ctx, &m).await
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
            add(&mut v, &unit, keys::ROUNDING, tracked_total - value, None);
            add(&mut v, &unit, keys::TAX_RECEIVABLE, d.tax, None);
            add_party(&mut v, &unit, keys::AP, d, -1);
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

/// The invoice of an `{id}` input; a missing one is `not_found` with `invoice.not_found` on `id`.
async fn load(ctx: &Ctx, input: &Value) -> Result<(Uuid, Record)> {
    let missing = || field_err(Code::NotFound, "id", "invoice.not_found", "no such invoice");
    let id = in_uuid(input, "id").ok_or_else(missing)?;
    match st::get(ctx, APP, "invoice", id).await {
        Ok(r) => Ok((id, r)),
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

/// `sb_trade.invoice.void` (`core.invoice.void`): `{id, date?}` -> `{id, number}`.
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

async fn void_in_unit(ctx: &Ctx, input: Value) -> Result<Value> {
    sarbast_posting::limits::check_void(ctx).await?;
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
            if st::minor_of(&inv, "paid_minor") > 0 {
                return Err(bad(": void its payments first"));
            }
            if !returns_of(ctx, id).await?.is_empty() {
                return Err(bad(": void its returns first"));
            }
            let mvs = moves::moves_of(ctx, SOURCE, id).await?;
            // taking back received stock needs it still on hand
            let mut need: Vec<(Uuid, Decimal)> = Vec::new();
            for mv in mvs
                .iter()
                .filter(|m| st::str_of(m, "direction") == Some("in"))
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
                moves::reverse_move(ctx, mv, VOID_SOURCE, &date).await?;
            }
        }
        _ => return Err(bad("")),
    }
    records::modify(ctx, &INVOICE, id, |_| st::rec(json!({ "state": "void" }))).await?;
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
    Ok(json!({ "id": id.to_string(), "number": number }))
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
                json!({
                    "item_id": st::uuid_of(l, "item").map(|i| i.to_string()),
                    "qty": dec_str(dec_of(l, "qty")),
                    "unit_price_minor": st::minor_of(l, "unit_price_minor").to_string(),
                    "discount_minor": (st::minor_of(l, "discount_minor") - back).max(0).to_string(),
                    "settle_date": st::str_of(l, "settle_date"),
                    "seller_id": st::uuid_of(l, "seller").map(|i| i.to_string()),
                })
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
        });
        if !due.is_empty() {
            draft["due_date"] = json!(due);
        }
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
    let ids: Vec<Uuid> = rows.iter().filter_map(|r| st::uuid_of(r, "item")).collect();
    let items = by_id(ctx, "stock", "item", &ids).await?;
    let mut lines = Vec::new();
    for l in &rows {
        let found = st::uuid_of(l, "item").and_then(|i| items.get(&i).map(|r| (i, r)));
        let Some((item, rec)) = found else {
            return Err(field_err(
                Code::Validation,
                "lines",
                "invoice.line.item_required",
                "an item of this draft no longer exists",
            ));
        };
        lines.push(Line {
            item,
            name: st::str_of(rec, "name").unwrap_or("").to_string(),
            tracked: tracked(rec),
            qty: dec_of(l, "qty"),
            price: st::minor_of(l, "unit_price_minor"),
            discount: st::minor_of(l, "discount_minor"),
            total: st::minor_of(l, "line_total_minor"),
            tax: st::minor_of(l, "tax_minor"),
            settle: st::str_of(l, "settle_date").map(str::to_string),
            seller: st::uuid_of(l, "seller"),
        });
    }
    let d = Draft {
        kind,
        party: party.unwrap_or_default(),
        date,
        due_date: (!due.is_empty()).then(|| due.clone()),
        notes: None,
        manual_number: None,
        post: true,
        delivery_pending: inv.get("delivery_pending").and_then(Value::as_bool) == Some(true),
        return_of,
        subtotal: st::minor_of(&inv, "subtotal_minor"),
        discount: st::minor_of(&inv, "discount_minor"),
        tax: st::minor_of(&inv, "tax_minor"),
        total: st::minor_of(&inv, "total_minor"),
        lines,
        club_redeem: 0,
        club_takes: Vec::new(),
        doc: None,
    };
    if d.total <= 0 {
        return Err(field_err(
            Code::Validation,
            "lines",
            "validation",
            "a posted invoice needs a total above zero",
        ));
    }
    if let Some(original) = d.return_of {
        let asked: Vec<(usize, Uuid, Decimal)> = d
            .lines
            .iter()
            .enumerate()
            .map(|(i, l)| (i, l.item, l.qty))
            .collect();
        let errs = check_return(ctx, &d.kind, party, original, &asked, Some(id)).await?;
        if let Some(first) = errs.first() {
            let mut e = Code::Validation.with(first.message.clone(), &[]);
            e.errors = errs;
            return Err(e);
        }
    }
    check_stock(ctx, &d).await?;
    let over_ok = input.get("over_limit_ok").and_then(Value::as_bool) == Some(true);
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
    Ok(json!({ "id": id.to_string(), "number": number }))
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

fn summary(r: &Record, parties: &HashMap<Uuid, Record>, unit: &str) -> Value {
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
    let rows = st::list_all(ctx, APP, "invoice", filter, &["-date", "-number"]).await?;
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
    let lines: Vec<Value> = rows
        .iter()
        .map(|l| {
            let item = st::uuid_of(l, "item");
            let rec = item.and_then(|i| items.get(&i));
            let name = rec
                .and_then(|r| st::str_of(r, "name"))
                .or_else(|| st::str_of(l, "description"))
                .unwrap_or("");
            let seller = st::uuid_of(l, "seller");
            json!({
                "seq": l.get("seq").cloned().unwrap_or(Value::Null),
                "seller_id": seller.map(|i| i.to_string()),
                "seller_name": seller
                    .and_then(|i| sellers.get(&i))
                    .and_then(|r| st::str_of(r, "name"))
                    .unwrap_or(""),
                "has_photo": l.get("photo").is_some_and(|v| !v.is_null()),
                "item_id": item.map(|i| i.to_string()).unwrap_or_default(),
                "item_name": name,
                "unit": ui_unit(rec.and_then(|r| st::str_of(r, "uom"))),
                "qty": dec_str(dec_of(l, "qty")),
                "unit_price": money(&unit, st::minor_of(l, "unit_price_minor")),
                "discount": money(&unit, st::minor_of(l, "discount_minor")),
                "total": money(&unit, st::minor_of(l, "line_total_minor")),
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
    let payments: Vec<Value> = pays
        .iter()
        .map(|p| {
            json!({
                "id": p.get("id").cloned().unwrap_or(Value::Null),
                "number": st::str_of(p, "number").unwrap_or(""),
                "date": date_part(p, "date"),
                "method": st::str_of(p, "method").unwrap_or("cash"),
                "amount": money(&unit, st::minor_of(p, "amount_minor")),
            })
        })
        .collect();
    let mut out = summary(&inv, &parties, &unit);
    out["lines"] = Value::Array(lines);
    out["subtotal"] = money(&unit, st::minor_of(&inv, "subtotal_minor"));
    out["discount"] = money(&unit, st::minor_of(&inv, "discount_minor"));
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
    }
    out["payments"] = Value::Array(payments);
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
            .map(|(i, q)| json!({ "item_id": i.to_string(), "qty": dec_str(q) }))
            .collect();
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
    fn stock_direction() {
        assert!(issues_stock("sale"));
        assert!(issues_stock("purchase_return"));
        assert!(!issues_stock("purchase"));
        assert!(!issues_stock("sale_return"));
    }
}
