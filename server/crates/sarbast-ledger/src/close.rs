//! Day and period close (`sb_ledger.close.get`, `sb_ledger.close.day`, `sb_ledger.close.period`).
//!
//! A day close is a `ledger.day_close` row; the business date is the day after the last closed
//! day (never before today). A month close is a `ledger.period` with the code `YYYY-MM` covering
//! the month in state `closed`; `sarbast_posting` refuses to post into it. A locked period also
//! has `locked = true` and cannot be closed again or relaxed from here.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use time::Date;
use uuid::Uuid;

use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post_numbered, sql, st};

use crate::util;

/// Months listed by `close.get` (ending with the business-date month).
pub const PERIOD_MONTHS: i32 = 6;

/// The open business date: the day after the last closed day, never before today.
pub async fn business_date(ctx: &Ctx) -> Result<Date> {
    let last = sarbast_posting::locked_through(ctx).await?;
    let next = last
        .as_deref()
        .and_then(util::parse_date)
        .and_then(Date::next_day);
    let today = util::today(ctx).await?;
    Ok(match next {
        Some(d) if d > today => d,
        _ => today,
    })
}

/// Count of documents and entries still in draft.
async fn draft_count(ctx: &Ctx) -> Result<i64> {
    let mut tx = sql::read_tx(ctx).await?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select (select count(*) from {e} where state = 'draft' and archived_at is null) \
              + (select count(*) from {inv} where state = 'draft' and archived_at is null) \
              + (select count(*) from {pay} where state = 'draft' and archived_at is null) as n"
    )))
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(row.get::<Option<i64>, _>("n").unwrap_or(0))
}

/// Date of the latest counted (posted or reversed) journal entry, None for an empty book. The
/// reports use it so a default period never hides a document dated after the working date (D21).
pub async fn latest_posted_date(ctx: &Ctx) -> Result<Option<String>> {
    let mut tx = sql::read_tx(ctx).await?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select max(e.\"date\")::text as d from {e} e \
         where e.state in {states} and e.archived_at is null",
        states = sql::COUNTED_STATES
    )))
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(row.get::<Option<String>, _>("d"))
}

/// A stored period, reduced to what the month status needs.
#[derive(Debug, Clone)]
pub struct Span {
    pub start: Date,
    pub end: Date,
    pub closed: bool,
    pub locked: bool,
}

/// Status of the month starting at `month`: `locked` when a locked period covers the whole
/// month, else `closed` when a closed one does, else `open`.
pub fn month_status(month: Date, spans: &[Span]) -> &'static str {
    let end = util::month_end(month);
    let covering = spans
        .iter()
        .filter(|s| s.closed && s.start <= month && s.end >= end);
    let mut status = "open";
    for s in covering {
        if s.locked {
            return "locked";
        }
        status = "closed";
    }
    status
}

pub(crate) async fn spans(ctx: &Ctx) -> Result<Vec<Span>> {
    let rows = st::list_all(ctx, "ledger", "period", None, &["start_date"]).await?;
    Ok(rows
        .iter()
        .filter_map(|r| {
            Some(Span {
                start: util::parse_date(st::str_of(r, "start_date")?)?,
                end: util::parse_date(st::str_of(r, "end_date")?)?,
                closed: st::str_of(r, "state") == Some("closed"),
                locked: st::bool_of(r, "locked"),
            })
        })
        .collect())
}

/// `sb_ledger.close.get`: `CloseState`.
pub async fn get(ctx: &Ctx) -> Result<Value> {
    let bd = business_date(ctx).await?;
    let drafts = draft_count(ctx).await?;
    let spans = spans(ctx).await?;
    let first = util::add_months(bd, 1 - PERIOD_MONTHS);
    let periods: Vec<Value> = (0..PERIOD_MONTHS)
        .map(|n| {
            let m = util::add_months(first, n);
            json!({ "month": util::fmt_date(m), "status": month_status(m, &spans) })
        })
        .collect();
    Ok(json!({
        "business_date": util::fmt_date(bd),
        "lock_date": sarbast_posting::locked_through(ctx).await?,
        "latest_posted_date": latest_posted_date(ctx).await?,
        "checks": [{ "code": "drafts", "ok": drafts == 0, "count": drafts }],
        "periods": periods,
    }))
}

/// `sb_ledger.close.day`: close the business date and answer the next one. Closing a day that
/// is already closed (a retry) answers the same. `date` closes an earlier day (late closing);
/// a day after the business date is refused, because its work is not done yet.
pub async fn day(ctx: &Ctx, input: &Value) -> Result<Value> {
    sql::hold_books(ctx, true).await?;
    let bd = match input.get("date").and_then(Value::as_str) {
        None => business_date(ctx).await?,
        Some(s) => {
            let bad = |m: &str| Code::Validation.with(m, &[("field", "date".into())]);
            let d = util::parse_date(s).ok_or_else(|| bad("`date` must be YYYY-MM-DD"))?;
            if d > business_date(ctx).await? {
                return Err(bad("a day after the business date cannot be closed"));
            }
            d
        }
    };
    let date = util::fmt_date(bd);
    match st::create(
        ctx,
        "ledger",
        "day_close",
        &st::rec(json!({ "date": date })),
        &[],
    )
    .await
    {
        Ok(_) => {}
        Err(e) if st::is_duplicate(&e) => {
            // the day was reopened earlier: closing it again locks it again
            if let Some(r) =
                st::find_one(ctx, "ledger", "day_close", json!({ "date": date })).await?
                && st::bool_of(&r, "reopened")
            {
                st::update(
                    ctx,
                    "ledger",
                    "day_close",
                    st::id_of(&r)?,
                    st::version_of(&r),
                    &st::rec(json!({ "reopened": false })),
                    &[],
                )
                .await?;
            }
        }
        Err(e) => return Err(e),
    }
    let next = bd.next_day().unwrap_or(bd);
    Ok(json!({ "ok": true, "next_date": util::fmt_date(next) }))
}

/// `sb_ledger.close.unlock`: the owner reopens the latest locked day (one step back). The
/// change is audited with the model; posted entries are untouched. Answers the new lock.
pub async fn unlock(ctx: &Ctx) -> Result<Value> {
    sql::hold_books(ctx, true).await?;
    if let Some(r) = sarbast_posting::last_locked_day(ctx).await? {
        st::update(
            ctx,
            "ledger",
            "day_close",
            st::id_of(&r)?,
            st::version_of(&r),
            &st::rec(json!({ "reopened": true })),
            &[],
        )
        .await?;
    }
    Ok(json!({ "ok": true, "lock_date": sarbast_posting::locked_through(ctx).await? }))
}

/// `sb_ledger.close.year {date}`: post the closing entry that moves every income and expense
/// balance up to `date` into retained earnings and answer `{id, number}`. History stays.
pub async fn year(ctx: &Ctx, input: &Value) -> Result<Value> {
    // one transaction: the sums, the number and the entry belong together
    sotun_engine::unit(ctx, year_in_unit(ctx, input)).await
}

async fn year_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    sql::hold_books(ctx, true).await?;
    let date = util::fmt_date(util::date_field(input, "date")?);
    let bad = |m: &str| Code::Validation.with(m, &[("field", "date".into())]);
    if covered_by_closing(ctx, &date).await? {
        return Err(bad("a closing entry already covers this date"));
    }
    post_closing(ctx, &date, false)
        .await?
        .ok_or_else(|| bad("there is nothing to close up to this date"))
}

/// The closing entry of the fiscal year ending on `date`, or None when a later one already moved
/// this profit or there is none to move. A year closed before, reopened and added to gets one more
/// entry for the difference: the sums include the earlier closing of the same day.
pub(crate) async fn closing_entry(ctx: &Ctx, date: &str) -> Result<Option<Value>> {
    if closing_dates(ctx).await?.iter().any(|d| d.as_str() > date) {
        return Ok(None);
    }
    post_closing(ctx, date, true).await
}

/// Whether closing the year ending on `date` would still write an entry. `closings` are the
/// [`closing_dates`].
pub(crate) async fn closing_due(ctx: &Ctx, date: &str, closings: &[String]) -> Result<bool> {
    Ok(
        !closings.iter().any(|d| d.as_str() > date)
            && !result_balances(ctx, date).await?.is_empty(),
    )
}

/// A closing entry dated on or after `date` already moved this profit into retained earnings
/// (its sums are cut at its own date); closing an earlier date would count the same profit a
/// second time. Reverse that closing first if the year really must be closed again.
async fn covered_by_closing(ctx: &Ctx, date: &str) -> Result<bool> {
    Ok(closing_dates(ctx).await?.iter().any(|d| d.as_str() >= date))
}

/// Dates of the posted year closing entries.
pub(crate) async fn closing_dates(ctx: &Ctx) -> Result<Vec<String>> {
    let closings = st::list_all(
        ctx,
        "ledger",
        "journal_entry",
        Some(json!({ "purpose": sarbast_posting::CLOSING, "state": "posted" })),
        &[],
    )
    .await?;
    Ok(closings
        .iter()
        .filter_map(|e| st::str_of(e, "date").map(str::to_string))
        .collect())
}

/// Debit minus credit of every income and expense account that still carries a balance on `date`.
async fn result_balances(ctx: &Ctx, date: &str) -> Result<Vec<(Uuid, i128)>> {
    Ok(crate::accounts::sums(ctx, None, Some(date))
        .await?
        .iter()
        .filter(|a| !a.is_group && matches!(a.kind.as_str(), "income" | "expense"))
        .filter(|a| a.debit != a.credit)
        .map(|a| (a.id, a.debit - a.credit))
        .collect())
}

/// `year_end`: the fiscal year close, which a closed (not locked) month lets through.
async fn post_closing(ctx: &Ctx, date: &str, year_end: bool) -> Result<Option<Value>> {
    let unit = util::base_unit(ctx).await?;
    let mut lines = Vec::new();
    // debit minus credit the income and expense accounts still carry
    let mut net = 0i128;
    for (id, balance) in result_balances(ctx, date).await? {
        let account = AccountRef::Id(id);
        lines.push(if balance > 0 {
            LineDraft::cr(account, &unit, balance)
        } else {
            LineDraft::dr(account, &unit, -balance)
        });
        net += balance;
    }
    if lines.is_empty() {
        return Ok(None);
    }
    let earnings = AccountRef::key(keys::RETAINED_EARNINGS);
    if net > 0 {
        lines.push(LineDraft::dr(earnings, &unit, net));
    } else if net < 0 {
        lines.push(LineDraft::cr(earnings, &unit, -net));
    }
    let key = ctx.idempotency_key.clone().unwrap_or_default();
    let (source_kind, source_id) = if key.is_empty() {
        (String::new(), String::new())
    } else {
        ("ledger.closing".to_string(), key)
    };
    let draft = EntryDraft {
        date: date.to_string(),
        memo: "Year closing".into(),
        source_kind,
        source_id,
        purpose: sarbast_posting::CLOSING.into(),
        number: None,
        lines,
        ..Default::default()
    };
    let entry = if year_end {
        sarbast_posting::post_year_end(ctx, draft, "journal").await?
    } else {
        post_numbered(ctx, draft, "journal").await?
    };
    Ok(Some(
        json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }),
    ))
}

/// `sb_ledger.close.period {month, status}`: close (or lock) the month starting at `month`.
pub async fn period(ctx: &Ctx, input: &Value) -> Result<Value> {
    sql::hold_books(ctx, true).await?;
    let month = util::month_start(util::date_field(input, "month")?);
    let status = input.get("status").and_then(Value::as_str).unwrap_or("");
    let lock = match status {
        "closed" => false,
        "locked" => true,
        _ => {
            return Err(Code::Validation.with(
                "`status` must be closed or locked",
                &[("field", "status".into())],
            ));
        }
    };
    // a locked month lets nothing in, the closing entry of a year ending in it included
    if lock && crate::shop::on(ctx).await? && crate::years::month_awaits_close(ctx, month).await? {
        return Err(Code::Validation.with(
            "close the fiscal year that ends in this month before locking it",
            &[("field", "month".into())],
        ));
    }
    let code = format!("{:04}-{:02}", month.year(), u8::from(month.month()));
    let existing = st::find_one(ctx, "ledger", "period", json!({ "code": code })).await?;
    match existing {
        Some(p) => {
            if st::bool_of(&p, "locked") {
                return Err(Code::BadTransition.with(
                    format!("the period {code} is locked"),
                    &[("from", "locked".into()), ("to", status.into())],
                ));
            }
            st::update(
                ctx,
                "ledger",
                "period",
                st::id_of(&p)?,
                st::version_of(&p),
                &st::rec(json!({ "state": "closed", "locked": lock })),
                &[],
            )
            .await?;
        }
        None => {
            st::create(
                ctx,
                "ledger",
                "period",
                &st::rec(json!({
                    "code": code,
                    "start_date": util::fmt_date(month),
                    "end_date": util::fmt_date(util::month_end(month)),
                    "state": "closed",
                    "locked": lock,
                })),
                &[],
            )
            .await?;
        }
    }
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> Date {
        util::parse_date(s).unwrap()
    }

    #[test]
    fn month_status_needs_full_cover() {
        let spans = vec![
            Span {
                start: d("2025-01-01"),
                end: d("2025-12-31"),
                closed: true,
                locked: false,
            },
            Span {
                start: d("2026-03-01"),
                end: d("2026-03-31"),
                closed: true,
                locked: true,
            },
            Span {
                start: d("2026-01-01"),
                end: d("2026-01-15"),
                closed: true,
                locked: false,
            },
        ];
        assert_eq!(month_status(d("2025-06-01"), &spans), "closed");
        assert_eq!(month_status(d("2026-03-01"), &spans), "locked");
        assert_eq!(month_status(d("2026-01-01"), &spans), "open");
        assert_eq!(month_status(d("2026-04-01"), &spans), "open");
    }
}
