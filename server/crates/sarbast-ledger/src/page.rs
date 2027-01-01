//! `sb_ledger.ledger.page`: one account's ledger for a period, a page at a time, with the opening
//! balance, the running balance and the closing balance worked out by the database.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use uuid::Uuid;

use sarbast_posting::{Code, sql};

use crate::accounts::{invoice_doc_type, payment_doc_type, source_doc_type, sums};
use crate::util;

/// Most rows one page returns (printing and export ask for this many).
pub const MAX_PAGE: i64 = 5000;

fn number(row: &sqlx::postgres::PgRow, col: &str) -> i128 {
    row.get::<Option<String>, _>(col)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

/// `{account_id, from?, to?, search?, offset?, limit?}`. The balance runs in the account's natural
/// sign over the whole period; `search` only hides rows, it never changes a balance.
pub async fn page(ctx: &Ctx, input: &Value) -> Result<Value> {
    let account_id = util::uuid_field(input, "account_id")?;
    let date = |key: &str| -> Result<Option<String>> {
        match input
            .get(key)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            None => Ok(None),
            Some(_) => Ok(Some(util::fmt_date(util::date_field(input, key)?))),
        }
    };
    let (from, to) = (date("from")?, date("to")?);
    let search = input
        .get("search")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let offset = input
        .get("offset")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .max(0);
    // `latest`: `offset` counts back from the newest line, so offset 0 is the page that ends today
    let latest = input.get("latest").and_then(Value::as_bool) == Some(true);
    let way = if latest { "desc" } else { "asc" };
    let limit = input
        .get("limit")
        .and_then(Value::as_i64)
        .unwrap_or(100)
        .clamp(1, MAX_PAGE);
    let unit = util::base_unit(ctx).await?;
    let chart = sums(ctx, None, None).await?;
    let Some(acc) = chart.iter().find(|r| r.id == account_id) else {
        return Err(Code::NotFound.with(
            "account does not exist",
            &[("account_id", account_id.to_string())],
        ));
    };
    // +1 when the account grows with debits
    let sign: i32 = if util::debit_nature(&acc.kind) { 1 } else { -1 };
    let mut ids = vec![account_id];
    let mut i = 0;
    while i < ids.len() && ids.len() <= chart.len() {
        let p = ids[i];
        let children: Vec<Uuid> = chart
            .iter()
            .filter(|r| r.parent == Some(p) && !ids.contains(&r.id))
            .map(|r| r.id)
            .collect();
        ids.extend(children);
        i += 1;
    }

    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let party = sql::table(ctx, "party", "party")?;
    let states = sql::COUNTED_STATES;
    let counted = format!(
        "{l} l join {e} e on e.id = l.entry \
         where l.account = any($1) and e.state in {states} \
           and e.archived_at is null and l.archived_at is null"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let head = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select \
           coalesce(sum(l.base_debit_minor - l.base_credit_minor) \
                    filter (where e.\"date\" < $2::date), 0)::text as opening, \
           coalesce(sum(l.base_debit_minor) filter (where ($2::date is null or e.\"date\" >= $2::date)), 0)::text as dr, \
           coalesce(sum(l.base_credit_minor) filter (where ($2::date is null or e.\"date\" >= $2::date)), 0)::text as cr \
         from {counted} and ($3::date is null or e.\"date\" <= $3::date)"
    )))
    .bind(&ids)
    .bind(&from)
    .bind(&to)
    .fetch_one(tx.conn())
    .await?;
    let sign = i128::from(sign);
    let opening = sign * number(&head, "opening");
    let (dr_total, cr_total) = (number(&head, "dr"), number(&head, "cr"));
    let closing = opening + sign * (dr_total - cr_total);

    // the running balance first, the search and the page after it
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "with r as ( \
           select e.id as entry, e.\"date\"::text as d, coalesce(e.number, '') as number, \
                  coalesce(e.source_kind, '') as source_kind, coalesce(e.purpose, '') as purpose, \
                  e.reverses is not null as is_reversal, coalesce(l.memo, e.memo, '') as memo, \
                  l.base_debit_minor::text as dr, l.base_credit_minor::text as cr, \
                  lu.code as own_unit, (l.debit_minor + l.credit_minor)::text as own, \
                  (sum(l.base_debit_minor - l.base_credit_minor) over ( \
                     order by e.\"date\", e.number nulls first, e.id, l.seq))::text as run, \
                  row_number() over (order by e.\"date\", e.number nulls first, e.id, l.seq) as pos, \
                  i.id as inv_id, i.kind::text as inv_kind, i.number as inv_no, \
                  p.id as pay_id, p.kind::text as pay_kind, p.number as pay_no, \
                  coalesce(pp.name, '') as party \
           from {l} l join {e} e on e.id = l.entry join {u} lu on lu.id = l.unit \
           left join {inv} i on i.journal_entry = e.id and i.archived_at is null \
           left join {pay} p on p.journal_entry = e.id and p.archived_at is null \
           left join {party} pp on pp.id = l.party \
           where l.account = any($1) and e.state in {states} \
             and e.archived_at is null and l.archived_at is null \
             and ($2::date is null or e.\"date\" >= $2::date) \
             and ($3::date is null or e.\"date\" <= $3::date)) \
         select *, count(*) over () as found from r \
         where $4 = '' or strpos(lower(number || ' ' || coalesce(inv_no, '') || ' ' \
               || coalesce(pay_no, '') || ' ' || memo || ' ' || party), lower($4)) > 0 \
         order by pos {way} offset $5 limit $6"
    )))
    .bind(&ids)
    .bind(&from)
    .bind(&to)
    .bind(&search)
    .bind(offset)
    .bind(limit)
    .fetch_all(tx.conn())
    .await?;
    // what the account holds in other currencies at the end of the period
    let holdings = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select u.code as unit, sum(l.debit_minor - l.credit_minor)::text as n \
         from {l} l join {e} e on e.id = l.entry join {u} u on u.id = l.unit \
         where l.account = any($1) and e.state in {states} \
           and e.archived_at is null and l.archived_at is null and u.code <> $2 \
           and ($3::date is null or e.\"date\" <= $3::date) \
         group by u.code having sum(l.debit_minor - l.credit_minor) <> 0 order by u.code"
    )))
    .bind(&ids)
    .bind(&unit)
    .bind(&to)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;

    let total: i64 = rows.first().map_or(0, |r| r.get("found"));
    let mut rows = rows;
    if latest {
        rows.reverse();
    }
    let out: Vec<Value> = rows
        .iter()
        .map(|r| {
            let reversal: bool = r.get("is_reversal");
            let inv_kind: Option<String> = r.get("inv_kind");
            let pay_kind: Option<String> = r.get("pay_kind");
            let entry: Uuid = r.get("entry");
            let (doc_type, doc_no, doc_id): (&str, String, Uuid) = match (inv_kind, pay_kind) {
                (Some(k), _) if !reversal => (
                    invoice_doc_type(&k),
                    r.get::<Option<String>, _>("inv_no").unwrap_or_default(),
                    r.get("inv_id"),
                ),
                (_, Some(k)) if !reversal => (
                    payment_doc_type(&k),
                    r.get::<Option<String>, _>("pay_no").unwrap_or_default(),
                    r.get("pay_id"),
                ),
                _ => (
                    source_doc_type(
                        r.get::<String, _>("source_kind").as_str(),
                        r.get::<String, _>("purpose").as_str(),
                    ),
                    r.get::<String, _>("number"),
                    entry,
                ),
            };
            json!({
                "id": format!("{entry}:{}", r.get::<i64, _>("pos")),
                "date": r.get::<String, _>("d"),
                "doc_no": doc_no,
                "doc_type": doc_type,
                "doc_id": doc_id,
                "party": r.get::<String, _>("party"),
                "memo": r.get::<String, _>("memo"),
                "debit": util::money(&unit, number(r, "dr")),
                "credit": util::money(&unit, number(r, "cr")),
                // the amount as it was entered, for a line in another currency
                "own": (r.get::<String, _>("own_unit") != unit)
                    .then(|| util::money(&r.get::<String, _>("own_unit"), number(r, "own"))),
                "balance": util::money(&unit, opening + sign * number(r, "run")),
            })
        })
        .collect();
    Ok(json!({
        "rows": out,
        "total": total,
        "opening": util::money(&unit, opening),
        "closing": util::money(&unit, closing),
        "debit": util::money(&unit, dr_total),
        "credit": util::money(&unit, cr_total),
        "holdings": holdings
            .iter()
            .map(|r| util::money(&r.get::<String, _>("unit"), sign * number(r, "n")))
            .collect::<Vec<_>>(),
    }))
}
