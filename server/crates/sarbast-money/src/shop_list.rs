//! `sb_money.payment.page`: receipts, payments and transfers of a period, found, paged and summed
//! by the database, each with the invoice it settles and the state of its cheque.

use std::collections::{HashMap, HashSet};

use sarbast_posting::{Code, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use sqlx::Row;
use uuid::Uuid;

use crate::common::*;
use crate::payments::{account_names, owed_fields, owed_unit, payment_row, transfer_row};

/// Letters people type in more than one way, and the one they are compared as.
const FROM: &str = "يىئكةۀأإآؤ۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩";
const TO: &str = "یییکههاااو01234567890123456789";

/// Typed words as a `like` pattern, in one form of each Persian or Arabic letter and digit.
pub(crate) fn pattern(text: &str) -> String {
    let plain: String = text
        .to_lowercase()
        .chars()
        .filter(|c| *c != '\u{200c}')
        .map(|c| {
            FROM.chars()
                .position(|f| f == c)
                .and_then(|i| TO.chars().nth(i))
                .unwrap_or(c)
        })
        .collect();
    let plain = plain
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{plain}%")
}

/// The same folding done by the database on a column.
pub(crate) fn folded(column: &str) -> String {
    format!("replace(translate(lower(coalesce({column}, '')), '{FROM}', '{TO}'), '\u{200c}', '')")
}

/// A transfer reference as it is compared: its letters and digits only.
fn plain_reference(text: &str) -> String {
    pattern(text)
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect()
}

/// `sb_money.payment.by_reference` `{reference}` -> `[{number, reference}]`, newest first: the
/// documents that carry a transfer reference, however it was punctuated (the double check of a
/// slip). A restricted shop role is told about money taken from customers only.
pub async fn by_reference(ctx: &Ctx, input: &Value) -> Result<Value> {
    let key = plain_reference(in_str(input, "reference").unwrap_or(""));
    if key.len() < 4 {
        return Ok(json!([]));
    }
    let payments = sql::table(ctx, APP, "payment")?;
    let parties = sql::table(ctx, "party", "party")?;
    let invoices = sql::table(ctx, "trade", "invoice")?;
    let q = format!(
        "select p.number, p.reference from {payments} p \
         left join {parties} pa on pa.id = p.party left join {invoices} i on i.id = p.invoice \
         where p.archived_at is null and regexp_replace({kept}, '[^a-z0-9]', '', 'g') = $1 \
           and (not $2 or (p.kind::text = 'receipt' and coalesce(pa.kind::text, '') <> 'supplier' \
             and coalesce(i.kind::text, '') <> 'purchase_return')) \
         order by p.created_at desc limit 5",
        kept = folded("p.reference"),
    );
    let mut tx = sql::read_tx(ctx).await?;
    let found: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(key)
        .bind(sarbast_posting::shop_roles::restricted(ctx))
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(found
        .into_iter()
        .map(|(number, reference)| json!({ "number": number, "reference": reference }))
        .collect())
}

/// A checked date input, empty when not given.
pub(crate) fn date_of(input: &Value, k: &str) -> Result<String> {
    match in_str(input, k) {
        Some(d) => sarbast_posting::posting::check_date(d)
            .map_err(|_| field_err(Code::Validation, k, "validation", "bad date")),
        None => Ok(String::new()),
    }
}

/// `limit` and `offset` of a page.
pub(crate) fn window(input: &Value) -> (i64, i64) {
    let int = |k: &str, or: i64, max: i64| {
        input
            .get(k)
            .and_then(Value::as_i64)
            .unwrap_or(or)
            .clamp(0, max)
    };
    (int("limit", 50, 200), int("offset", 0, i64::MAX))
}

/// A sum read as text, in minor units.
pub(crate) fn whole(s: &str) -> i128 {
    s.split('.')
        .next()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

/// `{from?, to?, kind?, method?, account_id?, party_id?, search?, no_void?, no_transfers?, limit?,
/// offset?}` -> `{rows, count, totals: {received, paid}}`.
pub async fn page(ctx: &Ctx, input: &Value) -> Result<Value> {
    let text = |k: &str| in_str(input, k).unwrap_or("").to_string();
    let binds = [
        date_of(input, "from")?,
        date_of(input, "to")?,
        text("kind"),
        text("method"),
        text("account_id"),
        text("party_id"),
        in_str(input, "search").map(pattern).unwrap_or_default(),
    ];
    let payments = sql::table(ctx, APP, "payment")?;
    let transfers = sql::table(ctx, APP, "transfer")?;
    let parties = sql::table(ctx, "party", "party")?;
    let invoices = sql::table(ctx, "trade", "invoice")?;
    // a restricted shop role sees money taken from customers, not what was paid for goods
    let (mine, moved) = if sarbast_posting::shop_roles::restricted(ctx) {
        (
            "and p.kind = 'receipt' and coalesce(pa.kind::text, '') <> 'supplier' \
             and coalesce(i.kind::text, '') <> 'purchase_return'",
            "and false",
        )
    } else {
        ("", "")
    };
    let on = |k: &str| input.get(k).and_then(Value::as_bool) == Some(true);
    let mut left_out = String::new();
    if on("no_void") {
        left_out.push_str(" and state <> 'void'");
    }
    if on("no_transfers") {
        left_out.push_str(" and not moved");
    }
    let found = format!(
        "with x as ( \
           select p.id, false as moved, p.\"date\" as d, p.number as n, p.created_at as c, \
                  p.kind::text as kind, p.method::text as method, p.state::text as state, \
                  p.cash_account::text as a1, '' as a2, coalesce(p.party::text, '') as party, \
                  coalesce(nullif(p.base_minor, 0), p.amount_minor) as worth, \
                  coalesce(i.number, '') as invoice_no, coalesce(i.kind::text, '') as invoice_kind, \
                  concat_ws(' ', p.number, pa.name, p.reference, p.memo, i.number) as words \
           from {payments} p left join {parties} pa on pa.id = p.party \
                left join {invoices} i on i.id = p.invoice \
           where p.archived_at is null {mine} \
           union all \
           select t.id, true, t.\"date\", t.number, t.created_at, 'transfer', 'transfer', \
                  t.state::text, t.from_account::text, t.to_account::text, '', t.amount_minor, '', '', \
                  concat_ws(' ', t.number, t.memo) \
           from {transfers} t where t.archived_at is null {moved} \
         ), f as ( \
           select * from x \
           where ($1 = '' or d >= nullif($1, '')::date) and ($2 = '' or d <= nullif($2, '')::date) \
             and ($3 = '' or kind = $3) and ($4 = '' or method = $4) \
             and ($5 = '' or a1 = $5 or a2 = $5) and ($6 = '' or party = $6) \
             and ($7 = '' or {words} like $7){left_out} \
         )",
        words = folded("words"),
    );
    let (limit, offset) = window(input);
    let sums = format!(
        "{found} select count(*) as n, \
           coalesce(sum(worth) filter (where kind = 'receipt' and state = 'posted'), 0)::text as got, \
           coalesce(sum(worth) filter (where kind = 'payment' and state = 'posted'), 0)::text as gave \
         from f"
    );
    let ids = format!(
        "{found} select id, moved, invoice_no, invoice_kind from f order by d desc, c desc \
         limit {limit} offset {offset}"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let mut q = sqlx::query(sqlx::AssertSqlSafe(sums));
    for b in &binds {
        q = q.bind(b);
    }
    let sums = q.fetch_one(tx.conn()).await?;
    let mut q = sqlx::query(sqlx::AssertSqlSafe(ids));
    for b in &binds {
        q = q.bind(b);
    }
    let found: Vec<(Uuid, bool, String, String)> = q
        .fetch_all(tx.conn())
        .await?
        .iter()
        .map(|r| {
            (
                r.get("id"),
                r.get("moved"),
                r.get("invoice_no"),
                r.get("invoice_kind"),
            )
        })
        .collect();
    tx.commit().await?;

    let ids_of = |moved: bool| -> Vec<String> {
        found
            .iter()
            .filter(|f| f.1 == moved)
            .map(|f| f.0.to_string())
            .collect()
    };
    let mut records = HashMap::new();
    for (model, ids) in [("payment", ids_of(false)), ("transfer", ids_of(true))] {
        for r in st::list_in(ctx, APP, model, "id", ids).await? {
            records.insert(st::id_of(&r)?, r);
        }
    }
    let accs = account_names(ctx).await?;
    let parties: Vec<Uuid> = records
        .values()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let names = party_names(ctx, &parties).await?;

    // a cheque split over several invoices is filed with the first part
    let owner = |id: &Uuid| {
        records
            .get(id)
            .and_then(|r| st::uuid_of(r, "batch"))
            .unwrap_or(*id)
    };
    let owners: Vec<String> = found.iter().map(|f| owner(&f.0).to_string()).collect();
    let mut cheques = HashMap::new();
    for field in ["payment", "endorse_payment"] {
        for c in st::list_in(ctx, APP, "cheque", field, owners.clone()).await? {
            for k in ["payment", "endorse_payment"] {
                if let Some(p) = st::uuid_of(&c, k) {
                    cheques.insert(p, c.clone());
                }
            }
        }
    }

    // an amount split over several invoices is corrected as a whole: tell its total
    let batches: Vec<String> = records
        .values()
        .filter_map(|r| st::str_of(r, "batch").filter(|b| !b.is_empty()))
        .map(str::to_string)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let live = |r: &Record| matches!(st::str_of(r, "state"), Some("posted" | "pending"));
    let mut split: HashMap<String, Vec<Record>> = HashMap::new();
    for r in st::list_in(ctx, APP, "payment", "batch", batches).await? {
        if live(&r) {
            let batch = st::str_of(&r, "batch").unwrap_or("").to_string();
            split.entry(batch).or_default().push(r);
        }
    }
    // the invoices a document settles, so that its correction can list them again
    let wanted: Vec<String> = records
        .values()
        .chain(split.values().flatten())
        .filter_map(|r| st::uuid_of(r, "invoice"))
        .map(|i| i.to_string())
        .collect();
    let mut billed = HashMap::new();
    for i in st::list_in(ctx, "trade", "invoice", "id", wanted).await? {
        billed.insert(st::id_of(&i)?, i);
    }

    let base_id = base_unit(ctx).await?;
    let mut units = Units::default();
    let mut rows = Vec::with_capacity(found.len());
    for (id, moved, invoice_no, invoice_kind) in &found {
        let Some(r) = records.get(id) else { continue };
        let mut row = if *moved {
            transfer_row(ctx, r, &accs, &mut units).await?.2
        } else {
            payment_row(ctx, r, &names, &accs, &mut units).await?.2
        };
        if !*moved && live(r) {
            let parts = st::str_of(r, "batch").and_then(|b| split.get(b));
            if let Some(parts) = parts {
                let unit = row["amount"]["unit"].as_str().unwrap_or("").to_string();
                let total = parts.iter().map(|p| st::minor_of(p, "amount_minor")).sum();
                row["batch_amount"] = money(&unit, total);
            }
            let mut settles = Vec::new();
            for p in parts.map_or(std::slice::from_ref(r), Vec::as_slice) {
                let Some(inv) = st::uuid_of(p, "invoice").and_then(|i| billed.get(&i)) else {
                    continue;
                };
                let Some(owed) = owed_unit(inv, base_id) else {
                    continue;
                };
                // what is open on it once this document is taken back
                let (total, paid) = owed_fields(inv);
                let settled = Some(st::minor_of(p, "settled_minor"))
                    .filter(|s| *s > 0)
                    .unwrap_or_else(|| st::minor_of(p, "amount_minor"));
                let open = st::minor_of(inv, total) - st::minor_of(inv, paid) + settled;
                settles.push(json!({
                    "id": st::id_of(inv)?,
                    "number": st::str_of(inv, "number").unwrap_or(""),
                    "date": st::str_of(inv, "date").unwrap_or(""),
                    "open": money(&units.code(ctx, owed).await?, open),
                }));
            }
            row["settles"] = json!(settles);
        }
        if !invoice_no.is_empty() {
            row["invoice_number"] = json!(invoice_no);
            row["invoice_kind"] = json!(invoice_kind);
        }
        if let Some(c) = cheques.get(&owner(id)) {
            row["cheque_status"] = json!(st::str_of(c, "status").unwrap_or(""));
            row["cheque_due"] = json!(st::str_of(c, "due_date").unwrap_or(""));
            row["cheque_bank"] = json!(st::str_of(c, "bank").unwrap_or(""));
            row["cheque_written"] = json!(st::str_of(c, "written_date").unwrap_or(""));
            row["cheque_note"] = json!(st::str_of(c, "note").unwrap_or(""));
        }
        rows.push(row);
    }
    let base = match base_id {
        Some(u) => units.code(ctx, u).await?,
        None => String::new(),
    };
    Ok(json!({
        "rows": rows,
        "count": sums.get::<i64, _>("n"),
        "totals": {
            "received": money(&base, whole(&sums.get::<String, _>("got"))),
            "paid": money(&base, whole(&sums.get::<String, _>("gave"))),
        },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_words_are_folded_and_escaped() {
        assert_eq!(pattern("علي ۱۲ %"), "%علی 12 \\%%");
    }
}
