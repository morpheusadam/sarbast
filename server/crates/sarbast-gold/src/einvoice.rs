//! Iran e-invoices (Moadian) for gold sales (TP-134..136, TP-144): made-goods (tag) sales, melted
//! gold sales and coin sales are queued, exported as a payload file and followed to their answer
//! like trade invoices; the submissions live in the trade `einvoice` model (`source_kind` tells
//! them apart), the status buttons and settings are the trade ones. Nothing is signed or sent.

use std::collections::HashMap;

use sarbast_party::util::{base_unit_code, date_part, money};
use sarbast_posting::st;
use sarbast_trade::einvoice as core;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, Result};
use uuid::Uuid;

use crate::common::{APP, field_err, grams, in_str, in_uuid, metal_value, rec_mg};

const TRADE: &str = "trade";
const KINDS: [&str; 3] = ["tag", "melted", "coin"];

/// One sale that can go to the tax portal.
struct Doc {
    source_kind: &'static str,
    id: Uuid,
    record: Record,
}

impl Doc {
    fn number(&self) -> String {
        core::field(Some(&self.record), "number")
    }
    fn date(&self) -> String {
        date_part(&self.record, "date")
    }
    fn state(&self) -> &str {
        st::str_of(&self.record, "state").unwrap_or("")
    }
    fn weight_mg(&self) -> i128 {
        match self.source_kind {
            "coin" => 0,
            _ => rec_mg(&self.record, "weight_mg"),
        }
    }
}

/// Minor units stored as a string or a number in a snapshot line.
fn minor(v: &Value, k: &str) -> i128 {
    match v.get(k) {
        Some(Value::String(s)) => s.parse().unwrap_or(0),
        Some(n) => n.as_i64().map(i128::from).unwrap_or(0),
        None => 0,
    }
}

fn sale_lines(r: &Record) -> Vec<Value> {
    r.get("lines")
        .and_then(|l| l.get("lines"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

/// A sale with any tagged piece is a made-goods sale; one of loose metal only is a melted sale.
fn sale_kind(r: &Record) -> &'static str {
    if sale_lines(r)
        .iter()
        .any(|l| l.get("tag_id").is_some_and(|t| !t.is_null()))
    {
        "tag"
    } else {
        "melted"
    }
}

async fn docs(ctx: &Ctx) -> Result<Vec<Doc>> {
    let mut out = Vec::new();
    for r in st::list_all(ctx, APP, "sale", None, &["-date", "-number"]).await? {
        out.push(Doc {
            source_kind: sale_kind(&r),
            id: st::id_of(&r)?,
            record: r,
        });
    }
    for r in st::list_all(
        ctx,
        APP,
        "coin_move",
        Some(json!({ "side": "sell" })),
        &["-date", "-number"],
    )
    .await?
    {
        out.push(Doc {
            source_kind: "coin",
            id: st::id_of(&r)?,
            record: r,
        });
    }
    Ok(out)
}

/// Gold submissions by the document they are for.
async fn by_source(ctx: &Ctx) -> Result<HashMap<String, Vec<Record>>> {
    let mut map: HashMap<String, Vec<Record>> = HashMap::new();
    for r in core::submissions(ctx, None).await? {
        if st::str_of(&r, "source_kind").is_some_and(|k| KINDS.contains(&k)) {
            map.entry(core::field(Some(&r), "source"))
                .or_default()
                .push(r);
        }
    }
    Ok(map)
}

fn due(doc: &Doc, subs: &HashMap<String, Vec<Record>>) -> Option<&'static str> {
    let sent: Vec<&Record> = subs
        .get(&doc.id.to_string())
        .map(|v| v.iter().collect())
        .unwrap_or_default();
    core::next_kind(doc.state(), &sent)
}

fn row(r: &Record) -> Value {
    let s = |k: &str| st::str_of(r, k).unwrap_or("").to_string();
    json!({
        "id": st::id_of(r).map(|u| u.to_string()).unwrap_or_default(),
        "source_kind": s("source_kind"),
        "source_id": s("source"),
        "doc_number": s("doc_number"),
        "kind": s("kind"),
        "tax_id": s("tax_id"),
        "status": s("status"),
        "created_on": date_part(r, "created_at"),
        "reference": s("reference"),
        "message": s("message"),
    })
}

/// `sb_gold.einvoice.list` `{}` -> `{rows, waiting}`: the gold submissions, newest first, and the
/// sales that still need one.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let subs = by_source(ctx).await?;
    let unit = base_unit_code(ctx).await?;
    let mut rows: Vec<Record> = subs.values().flatten().cloned().collect();
    rows.sort_by_key(|r| std::cmp::Reverse(st::int_of(r, "serial").unwrap_or(0)));
    let mut waiting = Vec::new();
    for d in docs(ctx).await? {
        let Some(kind) = due(&d, &subs) else { continue };
        waiting.push(json!({
            "id": d.id.to_string(),
            "source_kind": d.source_kind,
            "doc_number": d.number(),
            "date": d.date(),
            "total": money(&unit, st::minor_of(&d.record, "total_minor")),
            "kind": kind,
        }));
    }
    Ok(json!({ "rows": rows.iter().map(row).collect::<Vec<_>>(), "waiting": waiting }))
}

/// `sb_gold.einvoice.queue` `{id}`: give a gold sale its tax id and queue it; a void sale already
/// sent queues its cancellation.
pub async fn queue(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which sale"))?;
    let subs = by_source(ctx).await?;
    let doc = docs(ctx)
        .await?
        .into_iter()
        .find(|d| d.id == id)
        .ok_or_else(|| field_err("id", "einvoice.not_waiting", "there is nothing to send"))?;
    let kind = due(&doc, &subs)
        .ok_or_else(|| field_err("id", "einvoice.not_waiting", "there is nothing to send"))?;
    let saved = core::queue_doc(ctx, doc.source_kind, id, &doc.number(), &doc.date(), kind).await?;
    Ok(row(&saved))
}

/// Divides `tax` over the lines by what each can be taxed on; the last takes the remainder.
fn split_tax(tax: i128, shares: &[i128]) -> Vec<i128> {
    let sum: i128 = shares.iter().sum();
    let mut left = tax;
    let mut out = Vec::new();
    for (i, s) in shares.iter().enumerate() {
        let part = if i + 1 == shares.len() {
            left
        } else if sum > 0 {
            tax * s / sum
        } else {
            0
        };
        left -= part;
        out.push(part);
    }
    out
}

fn int(n: i128) -> Value {
    json!(i64::try_from(n).unwrap_or(i64::MAX))
}

/// The body lines of a sale or coin sale: `(name, amount, fee, gross, discount, tax)`.
async fn body(ctx: &Ctx, doc: &Doc) -> Result<Vec<Value>> {
    if doc.source_kind == "coin" {
        let coin = match st::uuid_of(&doc.record, "coin") {
            Some(c) => st::get(ctx, APP, "coin", c).await.ok(),
            None => None,
        };
        let total = st::minor_of(&doc.record, "total_minor");
        return Ok(vec![json!({
            "sstt": core::field(coin.as_ref(), "name"),
            "am": st::int_of(&doc.record, "qty").unwrap_or(1),
            "fee": int(st::minor_of(&doc.record, "price_minor")),
            "prdis": int(total),
            "dis": 0,
            "adis": int(total),
            "vam": 0,
            "tsstam": int(total),
        })]);
    }
    let lines = sale_lines(&doc.record);
    let parts: Vec<(i128, i128, i128, i128)> = lines
        .iter()
        .map(|l| {
            let mg = crate::common::mg_of(l.get("weight")).unwrap_or(0);
            let metal = metal_value(mg, minor(l, "rate_minor"));
            let extra = minor(l, "wage_minor") + minor(l, "stone_minor");
            (metal, extra, minor(l, "discount_minor"), mg)
        })
        .collect();
    let shares: Vec<i128> = parts.iter().map(|p| (p.1 - p.2).max(0)).collect();
    let tax = split_tax(st::minor_of(&doc.record, "tax_minor"), &shares);
    Ok(lines
        .iter()
        .zip(&parts)
        .zip(&tax)
        .map(|((l, (metal, extra, off, mg)), vam)| {
            let gross = metal + extra;
            json!({
                "sstt": format!("Gold {}K", l.get("karat").and_then(Value::as_i64).unwrap_or(0)),
                "am": grams(*mg),
                "fee": int(minor(l, "rate_minor")),
                "prdis": int(gross),
                "dis": int(*off),
                "adis": int(gross - off),
                "vam": int(*vam),
                "tsstam": int(gross - off + vam),
            })
        })
        .collect())
}

/// `sb_gold.einvoice.payload` `{id}` -> `{file_name, data}`: header and body of one gold
/// submission with the portal's field names, amounts in rial.
pub async fn payload(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which submission"))?;
    let sub = st::get(ctx, TRADE, "einvoice", id).await?;
    let source = st::uuid_of(&sub, "source")
        .filter(|_| st::str_of(&sub, "source_kind").is_some_and(|k| KINDS.contains(&k)))
        .ok_or_else(|| {
            field_err(
                "id",
                "einvoice.source",
                "this submission is not for a gold sale",
            )
        })?;
    let doc = docs(ctx)
        .await?
        .into_iter()
        .find(|d| d.id == source)
        .ok_or_else(Error::internal)?;
    let setting = core::first(ctx, TRADE, "einvoice_setting").await?;
    let kind = core::field(Some(&sub), "kind");
    let tax_id_text = core::field(Some(&sub), "tax_id");
    let original = core::submissions(ctx, None)
        .await?
        .iter()
        .find(|r| {
            core::field(Some(r), "source") == source.to_string()
                && st::str_of(r, "kind") == Some("original")
                && ["sent", "accepted"].contains(&st::str_of(r, "status").unwrap_or(""))
        })
        .map(|r| core::field(Some(r), "tax_id"));
    let buyer = match st::uuid_of(&doc.record, "party") {
        Some(p) => st::get(ctx, "party", "party", p).await.ok(),
        None => None,
    };
    let body = body(ctx, &doc).await?;
    let sum = |k: &str| -> i128 {
        body.iter()
            .map(|b| i128::from(b.get(k).and_then(Value::as_i64).unwrap_or(0)))
            .sum()
    };
    let (gross, off, tax) = (sum("prdis"), sum("dis"), sum("vam"));
    let date = core::parse_date(&doc.date())?;
    let now = i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
        .unwrap_or_default();
    let header = json!({
        "taxid": tax_id_text,
        "indatim": core::unix_ms(date),
        "indati2m": now,
        "inty": 1,
        "inno": format!("{:010X}", st::int_of(&sub, "serial").unwrap_or(0)),
        "irtaxid": if kind == "cancellation" { original } else { None },
        "inp": 1,
        "ins": if kind == "cancellation" { 3 } else { 1 },
        "tins": core::field(setting.as_ref(), "economic_code"),
        "bnm": core::field(buyer.as_ref(), "name"),
        "tprdis": int(gross),
        "tdis": int(off),
        "tadis": int(gross - off),
        "tvam": int(tax),
        "tbill": int(gross - off + tax),
    });
    Ok(json!({
        "file_name": format!("moadian-{tax_id_text}.json"),
        "data": { "header": header, "body": body, "payments": [] },
    }))
}

/// `sb_gold.einvoice.quarterly` `{from, to}` -> `{from, to, rows}`: the figures of the quarterly
/// gold trade forms, one row per kind of sale, with how many reached the portal.
pub async fn quarterly(ctx: &Ctx, input: &Value) -> Result<Value> {
    let (from, to) = (in_str(input, "from"), in_str(input, "to"));
    let (Some(from), Some(to)) = (from, to) else {
        return Err(field_err("from", "required", "the first and last day"));
    };
    let subs = by_source(ctx).await?;
    let unit = base_unit_code(ctx).await?;
    let mut totals: HashMap<&str, [i128; 7]> = HashMap::new();
    for d in docs(ctx).await? {
        let day = d.date();
        if d.state() != "posted" || day.as_str() < from || day.as_str() > to {
            continue;
        }
        let t = totals.entry(d.source_kind).or_default();
        let live = subs
            .get(&d.id.to_string())
            .into_iter()
            .flatten()
            .filter(|r| st::str_of(r, "kind") == Some("original"))
            .filter_map(|r| st::str_of(r, "status"))
            .find(|s| ["accepted", "sent", "queued"].contains(s));
        t[0] += 1;
        t[1] += d.weight_mg();
        t[2] += st::minor_of(&d.record, "total_minor");
        t[3] += st::minor_of(&d.record, "tax_minor");
        match live {
            Some("accepted") => t[6] += 1,
            Some("sent") => t[5] += 1,
            Some(_) => t[4] += 1,
            None => {}
        }
    }
    let rows: Vec<Value> = KINDS
        .iter()
        .map(|k| {
            let t = totals.get(k).copied().unwrap_or_default();
            json!({
                "source_kind": k,
                "count": t[0],
                "weight": grams(t[1]),
                "total": money(&unit, t[2]),
                "tax": money(&unit, t[3]),
                "queued": t[4],
                "sent": t[5],
                "accepted": t[6],
                "unsent": t[0] - t[4] - t[5] - t[6],
            })
        })
        .collect();
    Ok(json!({ "from": from, "to": to, "rows": rows }))
}
