//! Iran e-invoices (Moadian), Iran country profile only: the settings, the unique tax id of every
//! sale, the submission queue with its status, and the payload of one invoice.
//!
//! Nothing is signed or sent: the user sends the payload through their own trusted company or the
//! tax portal and records the answer here.

use std::collections::HashMap;

use sarbast_party::util::{
    base_unit_code, date_input, date_part, dec_of, dec_str, field_err, text,
};
use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, Result};
use time::macros::format_description;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::invoice::APP;

const PROFILE: &str = "iran";
const OPEN: [&str; 3] = ["queued", "sent", "accepted"];

const D: [[u8; 10]; 10] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
    [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
    [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
    [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
    [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
    [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P: [[u8; 10]; 8] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
    [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
    [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
    [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
    [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const INV: [u8; 10] = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

/// The Verhoeff check digit of a string of ASCII digits.
fn verhoeff(digits: &str) -> u8 {
    let mut c = 0usize;
    for (i, b) in digits.bytes().rev().enumerate() {
        c = usize::from(D[c][usize::from(P[(i + 1) % 8][usize::from(b - b'0')])]);
    }
    INV[c]
}

/// The 22-character unique tax id: fiscal memory id, days since 1970 (5 hex), serial (10 hex) and
/// a Verhoeff digit over the same values in decimal (letters of the memory id as ASCII codes).
pub fn tax_id(memory_id: &str, days: i64, serial: i64) -> String {
    let numeric: String = memory_id
        .bytes()
        .map(|b| {
            if b.is_ascii_digit() {
                char::from(b).to_string()
            } else {
                b.to_string()
            }
        })
        .collect();
    let check = verhoeff(&format!("{numeric}{days:06}{serial:012}"));
    format!("{memory_id}{days:05X}{serial:010X}{check}")
}

pub fn parse_date(s: &str) -> Result<Date> {
    Date::parse(s, format_description!("[year]-[month]-[day]")).map_err(|_| Error::internal())
}

pub fn unix_ms(date: Date) -> i64 {
    date.midnight().assume_utc().unix_timestamp() * 1000
}

pub async fn first(ctx: &Ctx, app: &str, model: &str) -> Result<Option<Record>> {
    Ok(st::list(ctx, app, model, None, &[], 1)
        .await?
        .into_iter()
        .next())
}

pub async fn iran(ctx: &Ctx) -> Result<bool> {
    Ok(first(ctx, "setup", "company")
        .await?
        .is_some_and(|c| st::str_of(&c, "country_profile") == Some(PROFILE)))
}

pub fn field(r: Option<&Record>, k: &str) -> String {
    r.and_then(|r| st::str_of(r, k)).unwrap_or("").to_string()
}

/// `sb_trade.einvoice.settings` `{}` -> `{available, memory_id, economic_code}`.
pub async fn settings(ctx: &Ctx, _input: Value) -> Result<Value> {
    let saved = first(ctx, APP, "einvoice_setting").await?;
    Ok(json!({
        "available": iran(ctx).await?,
        "memory_id": field(saved.as_ref(), "memory_id"),
        "economic_code": field(saved.as_ref(), "economic_code"),
        "test_mode": saved
            .as_ref()
            .is_none_or(|r| r.get("test_mode").and_then(Value::as_bool).unwrap_or(true)),
        "private_key_ref": field(saved.as_ref(), "private_key_ref"),
        "certificate_ref": field(saved.as_ref(), "certificate_ref"),
    }))
}

/// `sb_trade.einvoice.set_settings` `{memory_id, economic_code}`.
pub async fn set_settings(ctx: &Ctx, input: Value) -> Result<Value> {
    let memory_id = text(&input, "memory_id")
        .unwrap_or_default()
        .trim()
        .to_ascii_uppercase();
    let economic_code = text(&input, "economic_code")
        .unwrap_or_default()
        .trim()
        .to_string();
    if memory_id.len() != 6 || !memory_id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(field_err(
            "memory_id",
            "einvoice.memory_id",
            "six letters or digits",
        ));
    }
    if !(10..=14).contains(&economic_code.len())
        || !economic_code.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(field_err(
            "economic_code",
            "einvoice.economic_code",
            "10 to 14 digits",
        ));
    }
    let mut patch = json!({ "memory_id": memory_id, "economic_code": economic_code });
    if let Some(on) = input.get("test_mode").and_then(Value::as_bool) {
        patch["test_mode"] = json!(on);
    }
    // only the NAMES of the secrets that hold the key and certificate are stored, never the keys
    for key in ["private_key_ref", "certificate_ref"] {
        if let Some(v) = text(&input, key) {
            patch[key] = json!(v.trim());
        }
    }
    let patch = st::rec(patch);
    match first(ctx, APP, "einvoice_setting").await? {
        Some(r) => {
            st::update(
                ctx,
                APP,
                "einvoice_setting",
                st::id_of(&r)?,
                st::version_of(&r),
                &patch,
                &[],
            )
            .await?;
        }
        None => {
            st::create(ctx, APP, "einvoice_setting", &patch, &[]).await?;
        }
    }
    Ok(json!({ "ok": true }))
}

pub async fn submissions(ctx: &Ctx, filter: Option<Value>) -> Result<Vec<Record>> {
    st::list_all(ctx, APP, "einvoice", filter, &["-serial"]).await
}

fn to_ui(r: &Record, invoices: &HashMap<Uuid, Record>) -> Value {
    let s = |k: &str| st::str_of(r, k).unwrap_or("").to_string();
    let invoice = Uuid::parse_str(&s("invoice")).ok();
    json!({
        "id": st::id_of(r).map(|u| u.to_string()).unwrap_or_default(),
        "invoice_id": s("invoice"),
        "invoice_number": invoice
            .and_then(|i| invoices.get(&i))
            .and_then(|i| st::str_of(i, "number"))
            .unwrap_or(""),
        "kind": s("kind"),
        "tax_id": s("tax_id"),
        "status": s("status"),
        "created_on": date_part(r, "created_at"),
        "reference": s("reference"),
        "message": s("message"),
        "ref_tax_id": s("ref_tax_id"),
    })
}

/// The kind the next submission of this invoice must have, or `None` when there is nothing to send.
pub fn next_kind(state: &str, sent: &[&Record]) -> Option<&'static str> {
    let live = |kind: &str| {
        sent.iter().find(|r| {
            st::str_of(r, "kind") == Some(kind)
                && OPEN.contains(&st::str_of(r, "status").unwrap_or(""))
        })
    };
    match (state, live("original"), live("cancellation")) {
        ("posted", None, _) => Some("original"),
        // a void invoice the portal may already know about is cancelled there too
        ("void", Some(o), None) if st::str_of(o, "status") != Some("queued") => {
            Some("cancellation")
        }
        _ => None,
    }
}

/// `sb_trade.einvoice.list` `{}` -> `{rows, waiting}`: the submissions, newest first, and the
/// sales that still need one.
pub async fn list(ctx: &Ctx, _input: Value) -> Result<Value> {
    let sales = st::list_all(
        ctx,
        APP,
        "invoice",
        Some(json!({ "kind": "sale" })),
        &["-date", "-number"],
    )
    .await?;
    let invoices: HashMap<Uuid, Record> = sales
        .iter()
        .filter_map(|r| Some((st::id_of(r).ok()?, r.clone())))
        .collect();
    let rows: Vec<Record> = submissions(ctx, None)
        .await?
        .into_iter()
        .filter(|r| st::str_of(r, "source_kind").is_none_or(|k| k == "invoice"))
        .collect();
    let mut by_invoice: HashMap<String, Vec<&Record>> = HashMap::new();
    for r in &rows {
        by_invoice
            .entry(field(Some(r), "invoice"))
            .or_default()
            .push(r);
    }
    let unit = base_unit_code(ctx).await?;
    let mut waiting = Vec::new();
    for inv in &sales {
        let id = st::id_of(inv)?.to_string();
        let sent = by_invoice.get(&id).map(Vec::as_slice).unwrap_or(&[]);
        let Some(kind) = next_kind(st::str_of(inv, "state").unwrap_or(""), sent) else {
            continue;
        };
        waiting.push(json!({
            "invoice_id": id,
            "invoice_number": field(Some(inv), "number"),
            "date": date_part(inv, "date"),
            "total": sarbast_party::util::money(&unit, st::minor_of(inv, "total_minor")),
            "kind": kind,
        }));
    }
    Ok(json!({
        "rows": rows.iter().map(|r| to_ui(r, &invoices)).collect::<Vec<_>>(),
        "waiting": waiting,
    }))
}

pub fn id_in(input: &Value, key: &str) -> Result<Uuid> {
    text(input, key)
        .and_then(|v| Uuid::parse_str(&v).ok())
        .ok_or_else(|| field_err(key, "validation", "a record id is needed"))
}

/// `sb_trade.einvoice.queue` `{invoice_id}`: give a sale its tax id and put it in the queue; a
/// void sale that was already sent queues its cancellation.
pub async fn queue(ctx: &Ctx, input: Value) -> Result<Value> {
    let invoice_id = id_in(&input, "invoice_id")?;
    let memory_id = ready(ctx, "invoice_id").await?;
    let invoice = st::get(ctx, APP, "invoice", invoice_id).await?;
    let sent = submissions(ctx, Some(json!({ "invoice": invoice_id.to_string() }))).await?;
    let sent: Vec<&Record> = sent.iter().collect();
    let kind = (st::str_of(&invoice, "kind") == Some("sale"))
        .then(|| next_kind(st::str_of(&invoice, "state").unwrap_or(""), &sent))
        .flatten()
        .ok_or_else(|| {
            field_err(
                "invoice_id",
                "einvoice.not_waiting",
                "there is nothing to send for this invoice",
            )
        })?;
    let saved = make(
        ctx,
        &memory_id,
        &date_part(&invoice, "date"),
        json!({ "invoice": invoice_id.to_string(), "kind": kind }),
    )
    .await?;
    Ok(to_ui(&saved, &HashMap::from([(invoice_id, invoice)])))
}

/// Rials in one unit of the books: the tax office takes rials, and a shop may count in Toman.
fn rials_per_unit(base: &str) -> Option<i128> {
    match base {
        "IRR" => Some(1),
        "IRT" => Some(10),
        _ => None,
    }
}

/// Checks that e-invoices can be sent here and returns the fiscal memory id.
pub(crate) async fn ready(ctx: &Ctx, path: &str) -> Result<String> {
    if !iran(ctx).await? {
        return Err(field_err(
            path,
            "einvoice.profile",
            "e-invoices need the Iran country profile",
        ));
    }
    let base = base_unit_code(ctx).await?;
    let shop = sarbast_posting::shop_roles::shop_edition(ctx).await?;
    // Toman books send e-invoices in Sales & Inventory only
    if rials_per_unit(&base).is_none() || (!shop && base != "IRR") {
        return Err(field_err(
            path,
            "einvoice.currency",
            if shop {
                "e-invoices are sent from rial or Toman books only"
            } else {
                "e-invoices are sent in rial books only"
            },
        ));
    }
    let setting = first(ctx, APP, "einvoice_setting").await?;
    let memory_id = field(setting.as_ref(), "memory_id");
    if memory_id.is_empty() {
        return Err(field_err(
            "memory_id",
            "einvoice.settings",
            "enter the fiscal memory id first",
        ));
    }
    Ok(memory_id)
}

/// Gives the next serial and tax id and stores the submission; `extra` holds the document it is for.
pub(crate) async fn make(ctx: &Ctx, memory_id: &str, date: &str, extra: Value) -> Result<Record> {
    // the serial is unique: a parallel queue fails on the unique index instead of reusing an id
    let serial = submissions(ctx, None)
        .await?
        .first()
        .and_then(|r| st::int_of(r, "serial"))
        .unwrap_or(0)
        + 1;
    let days = unix_ms(parse_date(date)?) / 86_400_000;
    let mut record = extra;
    record["serial"] = json!(serial);
    record["tax_id"] = json!(tax_id(memory_id, days, serial));
    record["status"] = json!("queued");
    let saved = st::create(ctx, APP, "einvoice", &st::rec(record), &[]).await?;
    crate::moadian::append(ctx, st::id_of(&saved)?, "queued", "", &[]).await?;
    Ok(saved)
}

/// Queues a document of another area (the gold plugin): `source_kind` is `tag`, `melted` or
/// `coin`, `kind` `original` or `cancellation`. The caller decides whether one is due.
pub async fn queue_doc(
    ctx: &Ctx,
    source_kind: &str,
    source: Uuid,
    doc_number: &str,
    date: &str,
    kind: &str,
) -> Result<Record> {
    let memory_id = ready(ctx, "id").await?;
    make(
        ctx,
        &memory_id,
        date,
        json!({
            "kind": kind,
            "source_kind": source_kind,
            "source": source.to_string(),
            "doc_number": doc_number,
        }),
    )
    .await
}

/// Which status may follow which.
fn follows(from: &str, to: &str) -> bool {
    match from {
        "queued" => ["sent", "cancelled"].contains(&to),
        "sent" => ["accepted", "rejected"].contains(&to),
        _ => false,
    }
}

/// `sb_trade.einvoice.set_status` `{id, status, reference?, message?}`: record what happened to a
/// submission (sent, accepted, rejected; a queued one can be dropped).
pub async fn set_status(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_in(&input, "id")?;
    let status = text(&input, "status").unwrap_or_default();
    let current = st::get(ctx, APP, "einvoice", id).await?;
    if !follows(st::str_of(&current, "status").unwrap_or(""), &status) {
        return Err(field_err(
            "status",
            "einvoice.status",
            "this status cannot follow the current one",
        ));
    }
    let mut patch = json!({ "status": status });
    for key in ["reference", "message"] {
        if let Some(v) = text(&input, key) {
            patch[key] = json!(v.trim());
        }
    }
    if status == "sent" {
        patch["sent_on"] = json!(date_input(ctx, &json!({})).await?);
    }
    let reference = text(&input, "reference").unwrap_or_default();
    let event = if status == "sent" {
        "sent"
    } else {
        status.as_str()
    };
    crate::moadian::append(ctx, id, event, reference.trim(), &[]).await?;
    st::update(
        ctx,
        APP,
        "einvoice",
        id,
        st::version_of(&current),
        &st::rec(patch),
        &[],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

fn int(n: i128) -> Value {
    json!(i64::try_from(n).unwrap_or(i64::MAX))
}

/// `sb_trade.einvoice.payload` `{id}` -> `{file_name, data}`: header and body of one submission
/// with the portal's field names, amounts in rial.
pub async fn payload(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_in(&input, "id")?;
    let sub = st::get(ctx, APP, "einvoice", id).await?;
    let invoice_id = st::uuid_of(&sub, "invoice").ok_or_else(|| {
        field_err(
            "id",
            "einvoice.source",
            "this submission is not for a sales invoice",
        )
    })?;
    let inv = st::get(ctx, APP, "invoice", invoice_id).await?;
    let setting = first(ctx, APP, "einvoice_setting").await?;
    let kind = field(Some(&sub), "kind");
    let tax_id_text = field(Some(&sub), "tax_id");
    // the original a cancellation refers to
    let original = submissions(ctx, Some(json!({ "invoice": invoice_id.to_string() })))
        .await?
        .iter()
        .find(|r| {
            st::str_of(r, "kind") == Some("original")
                && ["sent", "accepted"].contains(&st::str_of(r, "status").unwrap_or(""))
        })
        .map(|r| field(Some(r), "tax_id"));
    let buyer = match st::uuid_of(&inv, "party") {
        Some(p) => st::get(ctx, "party", "party", p).await.ok(),
        None => None,
    };
    let lines = st::list_all(
        ctx,
        APP,
        "invoice_line",
        Some(json!({ "invoice": invoice_id.to_string() })),
        &["seq"],
    )
    .await?;
    let date = parse_date(&date_part(&inv, "date"))?;
    let rials = rials_per_unit(&base_unit_code(ctx).await?).unwrap_or(1);
    let int = |minor: i128| int(minor * rials);
    let subtotal = st::minor_of(&inv, "subtotal_minor");
    let discount = st::minor_of(&inv, "discount_minor");
    let tax = st::minor_of(&inv, "tax_minor");
    let total = st::minor_of(&inv, "total_minor");
    let mut body = Vec::new();
    for l in &lines {
        let gross = st::minor_of(l, "line_total_minor") + st::minor_of(l, "discount_minor")
            - st::minor_of(l, "tax_minor");
        let item = match st::uuid_of(l, "item") {
            Some(i) => st::get(ctx, "stock", "item", i).await.ok(),
            None => None,
        };
        let name = item
            .as_ref()
            .and_then(|i| st::str_of(i, "name"))
            .or_else(|| st::str_of(l, "description"))
            .unwrap_or("");
        let off = st::minor_of(l, "discount_minor");
        body.push(json!({
            "sstt": name,
            "am": dec_str(dec_of(l, "qty")),
            "fee": int(st::minor_of(l, "unit_price_minor")),
            "prdis": int(gross),
            "dis": int(off),
            "adis": int(gross - off),
            "vam": int(st::minor_of(l, "tax_minor")),
            "tsstam": int(st::minor_of(l, "line_total_minor")),
        }));
    }
    let now = i64::try_from(OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
        .unwrap_or_default();
    let economic_no = field(buyer.as_ref(), "economic_no");
    let bid = if economic_no.is_empty() {
        field(buyer.as_ref(), "national_id")
    } else {
        economic_no
    };
    let header = json!({
        "taxid": tax_id_text,
        "indatim": unix_ms(date),
        "indati2m": now,
        "inty": 1,
        "inno": format!("{:010X}", st::int_of(&sub, "serial").unwrap_or(0)),
        "irtaxid": if field(Some(&sub), "ref_tax_id").is_empty() {
            if kind == "cancellation" { original } else { None }
        } else {
            Some(field(Some(&sub), "ref_tax_id"))
        },
        "inp": 1,
        "ins": crate::moadian::ins_of(&kind),
        "tins": field(setting.as_ref(), "economic_code"),
        "bnm": field(buyer.as_ref(), "name"),
        // buyer type, buyer id, settlement type
        "tob": crate::moadian::buyer_type(&field(buyer.as_ref(), "economic_no")),
        "bid": bid,
        "setm": crate::moadian::settlement(st::minor_of(&inv, "paid_minor"), total),
        "tprdis": int(subtotal),
        "tdis": int(discount),
        "tadis": int(subtotal - discount),
        "tvam": int(tax),
        "tbill": int(total),
    });
    Ok(json!({
        "file_name": format!("moadian-{tax_id_text}.json"),
        "data": { "header": header, "body": body, "payments": [] },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verhoeff_matches_the_published_example() {
        assert_eq!(verhoeff("236"), 3);
        assert_eq!(verhoeff("12345"), 1);
    }

    #[test]
    fn toman_books_are_sent_in_rials() {
        assert_eq!(rials_per_unit("IRR"), Some(1));
        assert_eq!(rials_per_unit("IRT"), Some(10));
        assert_eq!(rials_per_unit("IQD"), None);
    }

    #[test]
    fn tax_id_is_22_characters_with_the_date_and_serial_in_hex() {
        let id = tax_id("A1B2C3", 20_513, 255);
        assert_eq!(id.len(), 22);
        assert_eq!(&id[..6], "A1B2C3");
        assert_eq!(&id[6..11], "05021");
        assert_eq!(&id[11..21], "00000000FF");
        assert_eq!(
            id[21..],
            verhoeff("651662673020513000000000255").to_string()
        );
    }
}
