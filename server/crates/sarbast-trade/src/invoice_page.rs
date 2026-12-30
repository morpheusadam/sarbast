//! `sb_trade.invoice.page`: one page of invoices with search and filters, for shops with tens of
//! thousands of them. The database finds the rows; only the page itself is read.

use sarbast_party::util::{base_unit_code, money};
use sarbast_posting::{Code, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use uuid::Uuid;

use crate::invoice::{APP, KINDS, by_id, field_err, in_str, in_uuid, summary};

/// Letters people type in more than one way, and the one they are compared as.
const FROM: &str = "يىئكةۀأإآؤ۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩";
const TO: &str = "یییکههاااو01234567890123456789";

/// `text` as it is compared: lower case, one form of each Persian or Arabic letter and digit.
fn plain(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .filter(|c| *c != '\u{200c}')
        .map(|c| {
            FROM.chars()
                .position(|f| f == c)
                .and_then(|i| TO.chars().nth(i))
                .unwrap_or(c)
        })
        .collect()
}

/// The same folding done by the database on a column.
fn folded(column: &str) -> String {
    format!("replace(translate(lower(coalesce({column}, '')), '{FROM}', '{TO}'), '\u{200c}', '')")
}

/// `{kind?, party_id?, status?, pay?, search?, from?, to?, no_returns?, limit?, offset?}` ->
/// `{rows, count, totals}`. `pay` is `unpaid`, `partial`, `paid`, `open` or `overdue`.
pub async fn page(ctx: &Ctx, input: Value) -> Result<Value> {
    let bad = |path: &str| {
        Err(field_err(
            Code::Validation,
            path,
            "validation",
            "unknown value",
        ))
    };
    let kind = in_str(&input, "kind").unwrap_or("");
    if !kind.is_empty() && !KINDS.contains(&kind) {
        return bad("kind");
    }
    let status = in_str(&input, "status").unwrap_or("");
    if !matches!(status, "" | "draft" | "pending" | "posted" | "void") {
        return bad("status");
    }
    let mut dates = Vec::new();
    for k in ["from", "to"] {
        dates.push(match in_str(&input, k) {
            Some(d) => sarbast_posting::posting::check_date(d)
                .map_err(|_| field_err(Code::Validation, k, "validation", "bad date"))?,
            None => String::new(),
        });
    }
    let today = sarbast_posting::clock::today(ctx).await?;
    // only these fixed texts ever reach the query; everything typed is bound
    let pay = match in_str(&input, "pay").unwrap_or("") {
        "" => "",
        "paid" => " and i.state = 'posted' and i.paid_minor >= i.total_minor",
        "unpaid" => " and i.state = 'posted' and i.paid_minor = 0",
        "partial" => {
            " and i.state = 'posted' and i.paid_minor > 0 and i.paid_minor < i.total_minor"
        }
        "open" => " and i.state = 'posted' and i.paid_minor < i.total_minor",
        "overdue" => {
            " and i.state = 'posted' and i.paid_minor < i.total_minor \
             and i.due_date is not null and i.due_date < $7::date"
        }
        _ => return bad("pay"),
    };
    // fixed text: a restricted shop role sees the sales side only
    let side = if sarbast_posting::shop_roles::restricted(ctx) {
        " and i.kind in ('sale', 'sale_return')"
    } else {
        ""
    };
    let own = if input.get("no_returns").and_then(Value::as_bool) == Some(true) {
        " and i.kind in ('sale', 'purchase')"
    } else {
        ""
    };
    let inv = sql::table(ctx, APP, "invoice")?;
    let parties = sql::table(ctx, "party", "party")?;
    let party = in_uuid(&input, "party_id")
        .map(|p| p.to_string())
        .unwrap_or_default();
    // said as a condition of its own only when asked for, so the party index serves it
    let one = if party.is_empty() {
        "and $2 = ''"
    } else {
        "and i.party = $2::uuid"
    };
    let from = format!(
        "from {inv} i left join {parties} p on p.id = i.party \
         where i.archived_at is null and i.replaced_by is null \
           and ($1 = '' or i.kind = $1) \
           {one} \
           and ($3 = '' and i.state <> 'void' or i.state = $3) \
           and ($4 = '' or i.\"date\" >= nullif($4, '')::date) \
           and ($5 = '' or i.\"date\" <= nullif($5, '')::date) \
           and ($6 = '' or {number} like $6 or {name} like $6 or {notes} like $6) \
           and $7 <> ''{pay}{side}{own}",
        number = folded("i.number"),
        name = folded("p.name"),
        notes = folded("i.notes"),
    );
    let search = in_str(&input, "search")
        .map(|s| {
            let s = plain(s)
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_");
            format!("%{s}%")
        })
        .unwrap_or_default();
    let int = |k: &str, or: i64, max: i64| {
        input
            .get(k)
            .and_then(Value::as_i64)
            .unwrap_or(or)
            .clamp(0, max)
    };
    let (limit, offset) = (int("limit", 50, 200), int("offset", 0, i64::MAX));

    let mut tx = sql::read_tx(ctx).await?;
    let sums = format!(
        "select count(*) as n, coalesce(sum(i.total_minor), 0)::text as total, \
                coalesce(sum(i.paid_minor), 0)::text as paid {from}"
    );
    let ids = format!(
        "select i.id as id {from} order by i.\"date\" desc, i.created_at desc \
         limit {limit} offset {offset}"
    );
    let binds = [kind, &party, status, &dates[0], &dates[1], &search, &today];
    let mut q = sqlx::query(sqlx::AssertSqlSafe(sums));
    for b in binds {
        q = q.bind(b);
    }
    let sums = q.fetch_one(tx.conn()).await?;
    let mut q = sqlx::query(sqlx::AssertSqlSafe(ids));
    for b in binds {
        q = q.bind(b);
    }
    let ids: Vec<Uuid> = q
        .fetch_all(tx.conn())
        .await?
        .iter()
        .map(|r| r.get("id"))
        .collect();
    tx.commit().await?;

    let rows = by_id(ctx, APP, "invoice", &ids).await?;
    let mut who: Vec<Uuid> = rows
        .values()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    who.sort();
    who.dedup();
    let who = by_id(ctx, "party", "party", &who).await?;
    let unit = base_unit_code(ctx).await?;
    let mut codes = sarbast_money::common::Units::default();
    let mut out = Vec::with_capacity(ids.len());
    for r in ids.iter().filter_map(|id| rows.get(id)) {
        let mut row = summary(r, &who, &unit);
        if let Some(u) = st::uuid_of(r, "owed_unit") {
            let code = codes.code(ctx, u).await?;
            row["doc_total"] = money(&code, st::minor_of(r, "doc_total_minor"));
            row["paid_doc"] = money(&code, st::minor_of(r, "paid_doc_minor"));
        }
        out.push(row);
    }
    let sum = |k: &str| -> i128 {
        sums.get::<String, _>(k)
            .split('.')
            .next()
            .and_then(|s| s.parse().ok())
            .unwrap_or(0)
    };
    let (total, paid) = (sum("total"), sum("paid"));
    Ok(json!({
        "rows": out,
        "count": sums.get::<i64, _>("n"),
        "totals": {
            "total": money(&unit, total),
            "paid": money(&unit, paid),
            "open": money(&unit, total - paid),
        },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn letters_and_digits_are_compared_in_one_form() {
        assert_eq!(FROM.chars().count(), TO.chars().count());
        assert_eq!(plain("علي ۱۲٣ ك"), "علی 123 ک");
        assert_eq!(plain("نیم\u{200c}فاصله"), "نیمفاصله");
    }
}
